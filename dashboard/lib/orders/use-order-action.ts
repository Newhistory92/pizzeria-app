'use client';

import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fetchKitchenQueue } from './api';
import { applyOrderEvent } from './queue';
import { KITCHEN_QUEUE_KEY } from './use-kitchen-queue';
import type { OrderDto } from './types';
import { ApiError } from '../api/errors';

export interface UseOrderActionResult {
  run(fn: () => Promise<OrderDto | void>, orderId: string): Promise<void>;
  /** El id del pedido cuya acción está en vuelo — `null` si ninguna. Sirve para deshabilitar SOLO los botones de esa tarjeta, no los de las demás. */
  pendingOrderId: string | null;
  error: Error | null;
  /** El id del pedido al que pertenece `error` — `null` si no hay error. Con un `useOrderAction` compartido entre varias tarjetas (Task 4), es lo que permite mostrar el banner solo en la tarjeta correcta. */
  errorOrderId: string | null;
  dismissError(): void;
  /**
   * Expone un error SIN tocar el backend ni la caché — el canal para un
   * rechazo que nace del lado del cliente (p. ej. un arrastre hacia una
   * columna inválida, Task 5+). Comparte el mismo `error`/`errorOrderId`
   * que `run()` para que haya un único lugar donde una tarjeta muestra sus
   * errores, sea cual sea su origen.
   */
  showError(orderId: string, message: string): void;
}

/**
 * Ejecuta una acción de pedido (aceptar, rechazar, listo, entregado, cobré
 * el efectivo, cancelar) contra el backend y reconcilia el resultado con la
 * MISMA caché de React Query que usa la cola en vivo
 * (`KITCHEN_QUEUE_KEY` + `applyOrderEvent`, Task 4) — el resultado de una
 * acción y un evento de socket se funden con el mismo reducer, sin un
 * segundo camino para la misma tarjeta.
 *
 * Sin estado optimista (restricción del plan): la caché se toca recién
 * cuando el backend ya respondió.
 * - Si devolvió un `OrderDto`, se lo parchea con `applyOrderEvent` (que
 *   puede sacar la tarjeta del tablero si el nuevo estado ya no es de
 *   cocina).
 * - Si devolvió `void` (p. ej. `markCashCollected`, que no cambia el
 *   estado del pedido), no hay nada puntual que parchear: se refetchea la
 *   cola entera.
 * - Ante un 409 — Review Focus 1, dos personas tocando el mismo pedido a la
 *   vez — el mensaje del backend (ya en español y específico, p. ej.
 *   `No se puede pasar de "ready" a "ready"`) queda expuesto tal cual, Y
 *   ADEMÁS se refetchea la cola: el estado real del servidor gana sobre lo
 *   que este cliente creía, en vez de dejar la tarjeta en un estado
 *   inventado.
 * - Cualquier otro error solo se expone; no hay nada del lado del servidor
 *   que reconciliar.
 *
 * Revisión final (Important, finding 4): además de `KITCHEN_QUEUE_KEY`,
 * tanto el camino de éxito como el 409 invalidan `['order', orderId]` (la
 * consulta propia de `OrderDetail`) y, por prefijo, cualquier
 * `['order-history', ...]` (la de `OrderHistory`) — las tres vistas posibles
 * de un mismo pedido se enteran del mismo cambio, sin que este hook necesite
 * saber qué pantalla lo llamó.
 */
export function useOrderAction(token: string): UseOrderActionResult {
  const queryClient = useQueryClient();
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [errorOrderId, setErrorOrderId] = useState<string | null>(null);

  const refetchQueue = useCallback(async () => {
    const orders = await fetchKitchenQueue(token);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, orders);
  }, [queryClient, token]);

  const run = useCallback(
    async (fn: () => Promise<OrderDto | void>, orderId: string) => {
      setPendingOrderId(orderId);
      setError(null);
      setErrorOrderId(null);
      try {
        const result = await fn();
        if (result) {
          queryClient.setQueryData<OrderDto[]>(KITCHEN_QUEUE_KEY, (prev) =>
            applyOrderEvent(prev ?? [], result),
          );
        } else {
          await refetchQueue();
        }
        // Revisión final (Important, finding 4): esta función solo
        // reconciliaba `KITCHEN_QUEUE_KEY` — ni la propia consulta
        // `['order', orderId]` de `OrderDetail` ni las de `['order-history']`
        // se enteraban de que el backend acababa de cambiar. El resultado:
        // tras un "Aceptar" exitoso desde el detalle, sus propios
        // botones/chip de estado quedaban obsoletos (parecía que la acción
        // había fallado en silencio, y un segundo toque sí daba un 409
        // real), y la fila del historial tampoco se actualizaba. Invalidar
        // acá, una sola vez, mantiene a `useOrderAction` como el único
        // lugar que sabe "el estado del backend para este pedido acaba de
        // cambiar, y cualquier vista de él tiene que refrescarse" — el
        // mismo rol que ya cumple para `KITCHEN_QUEUE_KEY`.
        void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
        // Prefijo a propósito: la clave real de `OrderHistory` es
        // `['order-history', token, filter]`, y el matching por prefijo de
        // TanStack Query invalida cualquier variante (cualquier token,
        // cualquier filtro vigente) sin que este hook necesite conocerla.
        void queryClient.invalidateQueries({ queryKey: ['order-history'] });
      } catch (caught) {
        setError(caught instanceof Error ? caught : new Error(String(caught)));
        setErrorOrderId(orderId);
        if (caught instanceof ApiError && caught.status === 409) {
          try {
            await refetchQueue();
          } catch {
            // El mensaje del 409 ya quedó expuesto; si el refetch posterior
            // también falla, no lo tapamos con un segundo error distinto.
          }
          // Mismo motivo que en el camino de éxito: el 409 significa que el
          // backend YA tiene un estado distinto para este pedido (otra
          // persona lo tocó primero) — el detalle y el historial tienen que
          // refrescarse para mostrar ESE estado real, no el que este
          // cliente creía antes de mandar la acción.
          void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
          void queryClient.invalidateQueries({ queryKey: ['order-history'] });
        }
      } finally {
        setPendingOrderId(null);
      }
    },
    [queryClient, refetchQueue],
  );

  const dismissError = useCallback(() => {
    setError(null);
    setErrorOrderId(null);
  }, []);

  const showError = useCallback((orderId: string, message: string) => {
    setError(new Error(message));
    setErrorOrderId(orderId);
  }, []);

  return { run, pendingOrderId, error, errorOrderId, dismissError, showError };
}
