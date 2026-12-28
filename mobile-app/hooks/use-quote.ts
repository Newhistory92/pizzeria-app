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
  /**
   * `true` sólo cuando `quote` corresponde al intento ACTUAL (se pidió con
   * la huella vigente), no hay una recotización en curso y no hay error —
   * hallazgo I5 de la revisión final: antes de esto, "Confirmar" sólo exigía
   * `!quote`, así que una cotización vieja (de antes de cambiar cupón/premio/
   * método, o que quedó pegada porque la recotización siguiente falló) se
   * podía confirmar igual, con un total que ya no es el elegido.
   */
  isQuoteCurrent: boolean;
}

/**
 * Cotiza el intento de checkout vigente contra el backend (`POST
 * /orders/quote`) — Task 11, §7.12 del spec.
 *
 * El "visto" del tope de absorción (Task 9, corregido como hallazgo I1 de la
 * revisión final) se resuelve ACÁ, buscando `input.cart.zoneId` en
 * `api.zones()`: es el envío de la zona que el cliente vio EN EL CARRITO
 * (§7.12 del spec, literal), no el de la dirección.
 *
 * Antes de este fix se usaba `AddressDto.deliveryFeeCents` (vía
 * `api.addresses()`) como "visto" — un comentario de esta misma función lo
 * llamaba "la foto vieja", pero no lo es: el backend
 * (`AddressesController.toAddressDto`) lo calcula EN VIVO contra la zona
 * actual de la dirección, igual que `api.resolveZone` — así que, salvo que
 * las zonas cambien entre que el cliente mira el carrito y confirma la
 * dirección, "visto" y "real" terminaban siendo el mismo número y el tope de
 * absorción nunca tenía nada que absorber.
 *
 * Si `cart.zoneId` es `null` o ya no corresponde a ninguna zona vigente, no
 * hay "visto" confiable al que anclar el tope — se usa `realZoneFeeCents`
 * como visto (cero absorción, el cliente paga el envío real tal cual),
 * nunca `0`: un "visto" de `0` licuaría el tope en sentido contrario
 * (`quotedDeliveryFeeCents(0, real) = max(0, real - tope)`, envío gratis
 * cuando el tope alcanza) — exactamente lo que la nota del brief pide evitar.
 *
 * El "real" (`realZoneFeeCents`) lo resuelve quien llama (la pantalla, con
 * `api.resolveZone`, que sí tiene lat/lng a mano) y se lo pasa ya resuelto —
 * este hook no sabe de GPS ni de zonas resueltas por coordenada.
 */
export function useQuote(input: CheckoutAttemptInput, realZoneFeeCents: number): UseQuoteResult {
  const [quote, setQuote] = useState<OrderQuoteDto | null>(null);
  const [quotedFingerprint, setQuotedFingerprint] = useState<string | null>(null);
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
        const zones = await api.zones();
        const seenZone = input.cart.zoneId
          ? zones.find((candidate) => candidate.id === input.cart.zoneId)
          : undefined;
        // Ver el comentario de la función: sin una zona de carrito válida no
        // hay "visto" confiable, así que se ancla al real (cero absorción),
        // nunca a `0`.
        const seenByCustomerCents = seenZone ? seenZone.deliveryFeeCents : realZoneFeeCents;

        const body: QuoteOrderBody = {
          addressId: input.addressId,
          items: input.cart.items,
          comboIds: input.cart.comboIds,
          quotedDeliveryFeeCents: quotedDeliveryFeeCents(seenByCustomerCents, realZoneFeeCents),
          ...(input.couponCode ? { couponCode: input.couponCode } : {}),
          ...(input.loyaltyRewardId ? { loyaltyRewardId: input.loyaltyRewardId } : {}),
        };

        const result = await api.quoteOrder(body);
        if (!cancelled) {
          setQuote(result);
          setQuotedFingerprint(fingerprint);
        }
      } catch {
        if (!cancelled) {
          // Hallazgo nit de la revisión del PR #27: dejar `quote` con su
          // último valor exitoso hacía que `checkout.tsx` siguiera mostrando
          // el total viejo (posiblemente sin un cupón recién aplicado) justo
          // al lado del cartel de error — visualmente parecía el total
          // vigente aunque no lo fuera. `isQuoteCurrent` ya protegía contra
          // confirmar con ese total, pero no contra mostrarlo.
          setQuote(null);
          setQuotedFingerprint(null);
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

  const isQuoteCurrent = quote !== null && quotedFingerprint === fingerprint && !isLoading && !error;

  return { quote, isLoading, error, requote, isQuoteCurrent };
}
