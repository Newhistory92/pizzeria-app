import { KITCHEN_COLUMNS, type OrderDto, type OrderStatus } from './types';

/** Los únicos cuatro estados que siguen vivos en el tablero de cocina. */
const KITCHEN_ACTIVE_STATUSES: ReadonlySet<OrderStatus> = new Set(
  KITCHEN_COLUMNS.map((column) => column.status),
);

/**
 * Reducer puro del tablero de cocina: decide cómo un `OrderDto` entrante
 * (de la carga inicial, de un evento de socket, o de un refetch de
 * reconexión) patchea la lista actual.
 *
 * - Si el pedido ya está en la lista (por `id`) y sigue siendo de cocina,
 *   se reemplaza en el mismo índice — conserva la posición, no reordena.
 * - Si el pedido ya está en la lista y su nuevo estado YA NO es de cocina
 *   (terminal — `delivered`/`rejected`/`cancelled`/`expired` — o
 *   cualquier otro que no sea uno de los cuatro activos, p. ej. volver a
 *   `pending_payment`), se saca de la lista en vez de actualizarse: un
 *   pedido cerrado no debe quedar como "ghost card" en el tablero (Review
 *   Focus 2).
 * - Si el pedido NO está en la lista y es de cocina, se agrega al final
 *   (la carga inicial y los eventos posteriores ya llegan en orden de
 *   `createdAt asc`, así que agregar al final mantiene ese orden).
 * - Si el pedido NO está en la lista y NO es de cocina (un evento tardío
 *   de un pedido que nunca llegó a entrar, o que ya se sacó antes), se
 *   ignora: no hay nada que sacar ni que agregar.
 */
export function applyOrderEvent(queue: OrderDto[], order: OrderDto): OrderDto[] {
  const index = queue.findIndex((existing) => existing.id === order.id);
  const isKitchenActive = KITCHEN_ACTIVE_STATUSES.has(order.status);

  if (index === -1) {
    return isKitchenActive ? [...queue, order] : queue;
  }

  if (!isKitchenActive) {
    return queue.filter((existing) => existing.id !== order.id);
  }

  const next = [...queue];
  next[index] = order;
  return next;
}
