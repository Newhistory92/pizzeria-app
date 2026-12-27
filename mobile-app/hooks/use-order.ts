import { useCallback, useEffect, useState } from 'react';

import { NetworkError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { OrderDto } from '@/types/api';

/**
 * Pedido recibido y verificación del pago — Task 15, §7.8 y §8 del spec (la
 * escala de espera y el tope de reintentos del "verificando pago" quedan a
 * criterio de quien construye; mismo patrón que `QUOTE_EXPIRING_SOON_MS` de
 * Task 11 para el umbral de "cotización por vencer").
 *
 * Escala elegida: se duplica en cada reintento (2s, 4s, 8s, 16s, 30s), con un
 * techo (`PAYMENT_SYNC_MAX_DELAY_MS`) para no terminar esperando varios
 * minutos entre un intento y el siguiente si el tope de reintentos fuera más
 * alto. Tope elegido: `PAYMENT_SYNC_MAX_RETRIES` reintentos además del
 * intento inicial — sumando la escala de arriba son ~60s de reintento
 * automático, tiempo de sobra para que llegue la confirmación de Mercado
 * Pago sin dejar al cliente mirando la pantalla minutos enteros antes de
 * ofrecerle "volver a chequear".
 */
export const PAYMENT_SYNC_INITIAL_DELAY_MS = 2_000;
export const PAYMENT_SYNC_MAX_DELAY_MS = 30_000;
export const PAYMENT_SYNC_MAX_RETRIES = 5;

export interface UseOrderResult {
  order: OrderDto | null;
  isLoading: boolean;
  error: string | null;
  /** `true` mientras se sigue reintentando el sync de pago (nunca para un pedido en efectivo). */
  isVerifying: boolean;
  /** Dispara una verificación manual: vuelve a pedir el pedido entero (`api.order`) y, si sigue pendiente, lo resincroniza — no sólo el `syncPayment` — para cuando ya se llegó al tope. */
  recheck: () => void;
}

export const PAYMENT_REJECTED_MESSAGE = 'El pago fue rechazado. Probá con otro método.';

/**
 * Un pago rechazado de verdad por Mercado Pago (fix round 1, hallazgo de
 * revisión confirmado contra el backend: `order-state-machine.ts`,
 * `payments.service.ts`, `order-expiry.service.ts`). `confirmFromProvider`
 * (lo que llama `syncPayment`) sólo avanza `order.status` cuando el pago
 * queda `APPROVED` — si Mercado Pago lo rechaza, `status` se queda en
 * `'pending_payment'` y NO hay transición a `'rejected'` desde ahí; lo único
 * que lo mueve es el cron de expiración, hasta 30 minutos después. Mientras
 * tanto, `paymentStatus` (que viene de la fila de `payments`, no del
 * `status` del pedido) sí refleja el rechazo de inmediato — por eso hay que
 * mirarlo además de `status` para no dejar al cliente "verificando" (y
 * reintentando solo) un pago que el servidor ya rechazó.
 */
export function isPaymentRejected(order: OrderDto): boolean {
  return order.status === 'pending_payment' && order.paymentStatus === 'rejected';
}

/**
 * Carga un pedido (`GET /orders/:id`) y, sólo si su `status` es
 * `'pending_payment'`, lo verifica contra el servidor (`POST
 * /orders/:id/payment/sync`) con espera creciente y un tope de reintentos.
 *
 * Por qué por `status` y no por `paymentMethod` (hallazgo del brief): un
 * pedido en efectivo nace directo en `'pending_acceptance'` — nunca pasa por
 * `'pending_payment'`, no hay nada que cobrar online — así que este hook
 * jamás llama a `syncPayment` para uno. Sólo Mercado Pago nace en
 * `'pending_payment'`. En cuanto el servidor devuelve cualquier otro status
 * (aprobado y avanzó, o rechazado/vencido), se deja de reintentar: ya dijo lo
 * que pasó. Un pago rechazado también corta el reintento de inmediato, aunque
 * `status` no haya cambiado todavía (`isPaymentRejected`, ver arriba).
 */
export function useOrder(id: string): UseOrderResult {
  const [order, setOrder] = useState<OrderDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    if (!id) {
      // `useLocalSearchParams` puede todavía no haber resuelto `id` en el
      // primer render — no hay nada que pedir todavía (Minor de la revisión).
      setIsLoading(false);
      return;
    }

    const syncPayment = async () => {
      try {
        const result = await api.syncPayment(id);
        if (cancelled) {
          return;
        }
        setOrder(result);
        if (result.status !== 'pending_payment') {
          // El servidor ya dijo lo que pasó (aprobado y avanzó, rechazado o
          // vencido) — no hay nada más que verificar.
          setError(null);
          setIsVerifying(false);
          return;
        }
        if (isPaymentRejected(result)) {
          // Rechazo real de Mercado Pago, aunque `status` siga en
          // `'pending_payment'` (ver `isPaymentRejected`) — dejar de
          // reintentar ya, no esperar a que el cron de expiración lo mueva.
          setError(PAYMENT_REJECTED_MESSAGE);
          setIsVerifying(false);
          return;
        }
        setError(null);
      } catch (cause) {
        if (cancelled) {
          return;
        }
        // Sin conexión: no implica que el pago haya fallado, sólo que no se
        // pudo chequear (Review Focus 4) — nunca un texto que sugiera rechazo.
        setError(
          cause instanceof NetworkError
            ? 'No pudimos verificar el pago. Revisá tu conexión.'
            : 'No pudimos verificar el pago.',
        );
      }

      if (attempt >= PAYMENT_SYNC_MAX_RETRIES) {
        if (!cancelled) {
          setIsVerifying(false);
        }
        return;
      }
      const delay = Math.min(PAYMENT_SYNC_INITIAL_DELAY_MS * 2 ** attempt, PAYMENT_SYNC_MAX_DELAY_MS);
      attempt += 1;
      retryTimeout = setTimeout(syncPayment, delay);
    };

    (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await api.order(id);
        if (cancelled) {
          return;
        }
        setOrder(result);
        if (result.status === 'pending_payment') {
          if (isPaymentRejected(result)) {
            setError(PAYMENT_REJECTED_MESSAGE);
          } else {
            setIsVerifying(true);
            await syncPayment();
          }
        }
      } catch {
        if (!cancelled) {
          setError('No pudimos cargar tu pedido.');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (retryTimeout) {
        clearTimeout(retryTimeout);
      }
    };
  }, [id, reloadToken]);

  const recheck = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  return { order, isLoading, error, isVerifying, recheck };
}
