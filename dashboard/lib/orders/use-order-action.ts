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
  /** ¿Hay una acción de ESTE pedido puntual en vuelo? Independiente por pedido — ver la nota de diseño más abajo sobre por qué dejó de ser un `pendingOrderId: string | null` escalar. */
  isPending(orderId: string): boolean;
  /** El error (si hay) asociado a ESTE pedido puntual — `null` si no tiene. Independiente por pedido, mismo motivo que `isPending`. */
  errorFor(orderId: string): Error | null;
  /** Descarta el error de ESTE pedido puntual, sin tocar el de cualquier otro pedido que también tenga uno. */
  dismissError(orderId: string): void;
  /**
   * Expone un error SIN tocar el backend ni la caché, asociado a ESTE
   * pedido puntual — el canal para un rechazo que nace del lado del
   * cliente (p. ej. un arrastre hacia una columna inválida, ver
   * `resolveDrop`/`useOrderDrag`). Comparte el mismo almacén que `run()`
   * para que haya un único lugar donde una tarjeta muestra sus errores,
   * sea cual sea su origen.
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
 *
 * Revisión de la Task 4 (Important): desde que este hook pasó a compartirse
 * entre TODAS las tarjetas de un tablero vía `OrderActionProvider`, un
 * `pendingOrderId`/`error` escalares eran incorrectos — `run()` los pisaba
 * sin mirar a qué pedido pertenecía el estado anterior. Dos síntomas
 * concretos: (1) tocar un botón del pedido B borraba el error a la vista del
 * pedido A sin que nadie hubiera tocado A; (2) mientras A seguía en vuelo,
 * arrancar la acción de B (o que la de B terminara primero) reactivaba los
 * botones de A antes de que su propia request hubiera resuelto, habilitando
 * un doble submit. Por eso el estado interno pasó a ser un `Set`
 * (`pendingOrderIds`) y un `Map` (`errorsByOrderId`) indexados por pedido, y
 * la superficie pública pasó de campos escalares (`pendingOrderId`, `error`,
 * `errorOrderId`, `dismissError()`) a consultas/mutaciones por pedido
 * (`isPending(orderId)`, `errorFor(orderId)`, `dismissError(orderId)`) — así
 * dos pedidos distintos pueden tener acciones en vuelo genuinamente en
 * simultáneo, cada uno con su propio pendiente y su propio error, sin
 * pisarse entre sí. Ningún click queda silenciado: cada pedido sigue
 * deshabilitando SOLO sus propios botones mientras SU PROPIA acción está en
 * vuelo, sea cual sea el estado de cualquier otro pedido en ese momento.
 */
export function useOrderAction(token: string): UseOrderActionResult {
  const queryClient = useQueryClient();
  const [pendingOrderIds, setPendingOrderIds] = useState<ReadonlySet<string>>(() => new Set());
  const [errorsByOrderId, setErrorsByOrderId] = useState<ReadonlyMap<string, Error>>(
    () => new Map(),
  );

  const refetchQueue = useCallback(async () => {
    const orders = await fetchKitchenQueue(token);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, orders);
  }, [queryClient, token]);

  const run = useCallback(
    async (fn: () => Promise<OrderDto | void>, orderId: string) => {
      setPendingOrderIds((prev) => {
        const next = new Set(prev);
        next.add(orderId);
        return next;
      });
      // Solo limpia el error PROPIO de este pedido — el de cualquier otro
      // pedido (en vuelo o no) queda intacto.
      setErrorsByOrderId((prev) => {
        if (!prev.has(orderId)) {
          return prev;
        }
        const next = new Map(prev);
        next.delete(orderId);
        return next;
      });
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
        const error = caught instanceof Error ? caught : new Error(String(caught));
        setErrorsByOrderId((prev) => {
          const next = new Map(prev);
          next.set(orderId, error);
          return next;
        });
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
        // Solo saca a ESTE pedido de "en vuelo" — el de cualquier otro
        // pedido cuya request siga en curso queda intacto.
        setPendingOrderIds((prev) => {
          if (!prev.has(orderId)) {
            return prev;
          }
          const next = new Set(prev);
          next.delete(orderId);
          return next;
        });
      }
    },
    [queryClient, refetchQueue],
  );

  const isPending = useCallback((orderId: string) => pendingOrderIds.has(orderId), [pendingOrderIds]);

  const errorFor = useCallback(
    (orderId: string) => errorsByOrderId.get(orderId) ?? null,
    [errorsByOrderId],
  );

  const dismissError = useCallback((orderId: string) => {
    setErrorsByOrderId((prev) => {
      if (!prev.has(orderId)) {
        return prev;
      }
      const next = new Map(prev);
      next.delete(orderId);
      return next;
    });
  }, []);

  const showError = useCallback((orderId: string, message: string) => {
    setErrorsByOrderId((prev) => {
      const next = new Map(prev);
      next.set(orderId, new Error(message));
      return next;
    });
  }, []);

  return { run, isPending, errorFor, dismissError, showError };
}
