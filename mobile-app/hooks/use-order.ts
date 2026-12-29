import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { NetworkError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { isLiveOrder } from '@/lib/orders/timeline';
import { subscribeToOrder } from '@/lib/realtime/order-socket';
import { useSession } from '@/store/session';
import type { OrderDto } from '@/types/api';

/**
 * Task 6 de la rebanada 3 (seguimiento), §7.4/§8 del spec: mientras el
 * pedido está "vivo" (`isLiveOrder`, Task 4 — entre `pending_acceptance` y
 * `on_the_way`), se mantiene fresco con tres mecanismos además del canal:
 * una recarga periódica, una recarga al volver la app al frente y una al
 * reconectar el canal (Task 5). `pending_payment` queda afuera a propósito
 * (ver el comentario de `useOrder` más abajo): ese estado ya tiene su propio
 * lazo de verificación de pago, con su propia cadencia.
 */
export const LIVE_ORDER_RELOAD_INTERVAL_MS = 20_000;

/**
 * Umbral para marcar el pedido como "viejo" (`isStale`) cuando pasó un rato
 * sin poder actualizarlo. Queda a criterio (§8 del spec) — elegido bastante
 * por debajo de la recarga periódica para que un par de intentos fallidos
 * seguidos (no uno solo, que podría ser una falla de red de un instante)
 * ya lo prendan, dándole tiempo a Task 7 de avisarle al cliente.
 */
export const ORDER_STALE_THRESHOLD_MS = 45_000;

/**
 * Important 3 de la revisión final: antes, `isStale` sólo se prendía dentro
 * del `catch` de la recarga en vivo — pero un pedido colgado (túnel medio
 * muerto, sin timeout en `apiFetch` hasta este mismo fix) nunca cae ahí: la
 * promesa de `api.order` no se resuelve ni rechaza nunca, así que ese
 * `catch` tampoco corre jamás, y la pantalla seguía "viva" sin estarlo. Este
 * chequeo corre aparte, sobre `lastUpdatedAtRef` directo, sin importar si el
 * `reload` en vuelo terminó o no — bastante más seguido que el umbral de 45s
 * para que la demora en avisar sea chica.
 */
export const STALE_CHECK_INTERVAL_MS = 5_000;

/** `HH:MM` en hora local a partir de un instante absoluto en ms (mismo formato que `lib/orders/timeline.ts`). */
function formatLocalTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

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
  /** Hora `HH:MM` del último dato bueno, o null si todavía no hubo ninguno. */
  lastUpdatedLabel: string | null;
  /** `true` cuando hace rato que no se puede actualizar (Task 7 lo muestra). */
  isStale: boolean;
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
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [isStale, setIsStale] = useState(false);
  const { isHydrated, user } = useSession();

  // Ref espejo de `lastUpdatedAt`: el chequeo de frescura de la recarga en
  // vivo (más abajo) corre dentro de un intervalo creado una sola vez por
  // "racha" de pedido vivo — necesita el valor de ESTE instante, no el que
  // tenía la clausura cuando se creó el intervalo (Review Focus: closure
  // stale si se leyera el estado directo).
  const lastUpdatedAtRef = useRef<number | null>(null);

  const markFresh = useCallback(() => {
    lastUpdatedAtRef.current = Date.now();
    setLastUpdatedAt(lastUpdatedAtRef.current);
    setIsStale(false);
  }, []);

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
        markFresh();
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
        markFresh();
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
  }, [id, reloadToken, markFresh]);

  // "Pedido en vivo" (Task 6, §7.4/§8 del spec): el canal en tiempo real
  // (Task 5), la recarga periódica/de red y la frescura. Convive con el
  // efecto de arriba sin tocarlo — éste sólo se activa cuando `order` ya se
  // cargó y su `status` es uno de los de `isLiveOrder` (nunca
  // `pending_payment`, que tiene su propio lazo arriba, ni un estado
  // terminal). Depende del booleano `isLive`, no de `order` entero: así no
  // se reabre el socket ni se reinicia el intervalo en cada actualización
  // dentro de la misma racha de pedido vivo (p. ej. `accepted` → `ready`).
  const isLive = order !== null && isLiveOrder(order.status);

  useEffect(() => {
    if (!id || !isLive) {
      return;
    }
    if (!isHydrated || !user) {
      // Sesión todavía no hidratada, o sin usuario: el handshake del socket
      // (Task 5) manda el token de `getAuthToken()` — conectar antes de que
      // haya uno de verdad arriesga que el gateway lo rechace y cierre el
      // socket sin reintentar (ver brief de esta tarea).
      return;
    }

    let cancelled = false;

    const reload = async () => {
      try {
        const result = await api.order(id);
        if (cancelled) {
          return;
        }
        setOrder(result);
        markFresh();
      } catch {
        if (cancelled) {
          return;
        }
        const last = lastUpdatedAtRef.current;
        if (last !== null && Date.now() - last > ORDER_STALE_THRESHOLD_MS) {
          setIsStale(true);
        }
      }
    };

    const intervalId = setInterval(reload, LIVE_ORDER_RELOAD_INTERVAL_MS);

    // Important 3 de la revisión final: chequeo de frescura independiente
    // del `reload` de arriba — ver el comentario de `STALE_CHECK_INTERVAL_MS`.
    const staleCheckIntervalId = setInterval(() => {
      const last = lastUpdatedAtRef.current;
      if (last !== null && Date.now() - last > ORDER_STALE_THRESHOLD_MS) {
        setIsStale(true);
      }
    }, STALE_CHECK_INTERVAL_MS);

    const unsubscribe = subscribeToOrder(id, {
      onOrder: (incoming) => {
        if (cancelled || incoming.id !== id) {
          // Un `order:status` de otro pedido (sala equivocada, id viejo de
          // una pantalla anterior) se descarta — nunca pisa el pedido actual.
          return;
        }
        setOrder(incoming);
        markFresh();
      },
      onConnectionChange: (connected) => {
        if (connected) {
          // Reconectar (o conectar por primera vez) es señal de que puede
          // haber pasado algo mientras no había canal — misma razón que la
          // recarga al volver al frente.
          void reload();
        }
      },
    });

    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void reload();
      }
    });

    return () => {
      cancelled = true;
      clearInterval(intervalId);
      clearInterval(staleCheckIntervalId);
      unsubscribe();
      appStateSubscription.remove();
    };
  }, [id, isLive, isHydrated, user, markFresh]);

  const recheck = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const lastUpdatedLabel = lastUpdatedAt === null ? null : formatLocalTime(lastUpdatedAt);

  return { order, isLoading, error, isVerifying, recheck, lastUpdatedLabel, isStale };
}
