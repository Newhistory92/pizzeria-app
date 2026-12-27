import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '@/lib/api/endpoints';
import { attemptFingerprint, type CheckoutAttemptInput } from '@/lib/checkout/attempt';
import { quotedDeliveryFeeCents } from '@/lib/checkout/delivery-fee';
import type { OrderQuoteDto, QuoteOrderBody } from '@/types/api';

/**
 * Margen antes de que la cotización vigente venza en el que se pide una
 * nueva sola, sin que el cliente toque nada (Produces de Task 11, citando
 * §8 del spec). 90s le deja margen real al cliente para terminar de elegir
 * método de pago y confirmar sin que la cotización expire a mitad de
 * camino — una cotización típica de este checkout vive unos minutos, así
 * que 90s es chico en comparación y no dispara recotizaciones de más
 * mientras la vigente todavía sirve.
 */
export const QUOTE_EXPIRING_SOON_MS = 90_000;

/** Cada cuánto se revisa si la cotización vigente ya entró en ese margen. */
const EXPIRY_CHECK_INTERVAL_MS = 5_000;

export interface UseQuoteResult {
  quote: OrderQuoteDto | null;
  isLoading: boolean;
  error: string | null;
  /** Dispara una recotización manual (p. ej. el botón "cotizar de nuevo" si algo falló). */
  requote: () => void;
}

/**
 * Cotiza el intento de checkout vigente contra el backend (`POST
 * /orders/quote`) — Task 11, §7.12 del spec.
 *
 * El "visto" del tope de absorción (Task 9) se resuelve ACÁ, buscando
 * `input.addressId` en `api.addresses()` y leyendo su `deliveryFeeCents`:
 * es el envío que el cliente vio en la pantalla de dirección (Task 8), y se
 * ancla siempre a ese valor — nunca al de una cotización previa — porque es
 * más protector para el cliente a lo largo de todo el checkout y más simple
 * que ir corriendo la base en cada recotización.
 *
 * El "real" (`realZoneFeeCents`) lo resuelve quien llama (la pantalla, con
 * `api.resolveZone`, que sí tiene lat/lng a mano) y se lo pasa ya resuelto —
 * este hook no sabe de GPS ni de zonas.
 */
export function useQuote(input: CheckoutAttemptInput, realZoneFeeCents: number): UseQuoteResult {
  const [quote, setQuote] = useState<OrderQuoteDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const fingerprint = attemptFingerprint(input);

  // Espejo de `isLoading` legible desde el `setInterval` de abajo sin que
  // ese efecto dependa de `isLoading` (si dependiera, un cambio de
  // `isLoading` reprogramaría el intervalo entero en cada fetch, perdiendo
  // el conteo desde que arrancó la cotización vigente). Se sincroniza en
  // cada render, antes de que corran los efectos.
  const isLoadingRef = useRef(isLoading);
  isLoadingRef.current = isLoading;

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    (async () => {
      try {
        const addresses = await api.addresses();
        const address = addresses.find((candidate) => candidate.id === input.addressId);
        if (!address) {
          // La dirección debería estar siempre acá (es la misma que el
          // cliente ya eligió en el paso anterior) — pero si desaparece
          // (p. ej. una carrera de borrado entre la lectura de la pantalla
          // y esta), NO hay "visto" confiable para anclar el tope de
          // absorción (Task 9). Sustituirlo en silencio por el real
          // licuaría el tope (`quotedDeliveryFeeCents(real, real) =
          // real`, cero absorción) — se trata como error, igual que ya
          // hace `CheckoutScreen` cuando no encuentra la dirección.
          if (!cancelled) {
            setError('No pudimos verificar el envío de tu dirección. Volvé a intentarlo.');
          }
          return;
        }

        const body: QuoteOrderBody = {
          addressId: input.addressId,
          items: input.cart.items,
          comboIds: input.cart.comboIds,
          quotedDeliveryFeeCents: quotedDeliveryFeeCents(address.deliveryFeeCents, realZoneFeeCents),
          ...(input.couponCode ? { couponCode: input.couponCode } : {}),
          ...(input.loyaltyRewardId ? { loyaltyRewardId: input.loyaltyRewardId } : {}),
        };

        const result = await api.quoteOrder(body);
        if (!cancelled) {
          setQuote(result);
        }
      } catch {
        if (!cancelled) {
          setError('No se pudo cotizar tu pedido.');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fingerprint` representa a `input` entero (mismo patrón que `useCheckoutAttempt`); `realZoneFeeCents` y `reloadToken` sí son dependencias propias.
  }, [fingerprint, realZoneFeeCents, reloadToken]);

  // Recotiza sola cuando la cotización vigente está por vencer, sin que el
  // cliente haga nada (Produces de Task 11).
  useEffect(() => {
    if (!quote) {
      return;
    }

    const checkExpiry = () => {
      if (isLoadingRef.current) {
        // Ya hay una recotización en vuelo (la inicial, una manual, u otra
        // disparada por este mismo chequeo). Reprogramar acá bumpearía
        // `reloadToken` de nuevo, y el efecto de arriba cancela (vía su
        // flag `cancelled`) cualquier fetch en vuelo del run anterior en
        // cuanto vuelve a correr — en una red lenta (más de
        // `EXPIRY_CHECK_INTERVAL_MS` por viaje) cada tick cancelaría el
        // fetch recién empezado y arrancaría otro, sin que ninguno llegue
        // a terminar nunca (livelock). Esperar a que `isLoading` baje antes
        // de volver a intentar deja que cada fetch corra hasta el final.
        return;
      }
      const msLeft = new Date(quote.quoteExpiresAt).getTime() - Date.now();
      if (msLeft <= QUOTE_EXPIRING_SOON_MS) {
        setReloadToken((token) => token + 1);
      }
    };

    const interval = setInterval(checkExpiry, EXPIRY_CHECK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [quote]);

  const requote = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  return { quote, isLoading, error, requote };
}
