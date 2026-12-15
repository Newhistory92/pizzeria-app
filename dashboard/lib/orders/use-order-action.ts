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
  dismissError(): void;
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
 */
export function useOrderAction(token: string): UseOrderActionResult {
  const queryClient = useQueryClient();
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);

  const refetchQueue = useCallback(async () => {
    const orders = await fetchKitchenQueue(token);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, orders);
  }, [queryClient, token]);

  const run = useCallback(
    async (fn: () => Promise<OrderDto | void>, orderId: string) => {
      setPendingOrderId(orderId);
      setError(null);
      try {
        const result = await fn();
        if (result) {
          queryClient.setQueryData<OrderDto[]>(KITCHEN_QUEUE_KEY, (prev) =>
            applyOrderEvent(prev ?? [], result),
          );
        } else {
          await refetchQueue();
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught : new Error(String(caught)));
        if (caught instanceof ApiError && caught.status === 409) {
          try {
            await refetchQueue();
          } catch {
            // El mensaje del 409 ya quedó expuesto; si el refetch posterior
            // también falla, no lo tapamos con un segundo error distinto.
          }
        }
      } finally {
        setPendingOrderId(null);
      }
    },
    [queryClient, refetchQueue],
  );

  const dismissError = useCallback(() => setError(null), []);

  return { run, pendingOrderId, error, dismissError };
}
