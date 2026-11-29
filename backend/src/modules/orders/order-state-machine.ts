import { OrderStatus } from './entities/order.entity';

/**
 * Máquina de estados del pedido: qué transiciones son válidas desde cada
 * estado. Módulo puro — sin I/O, sin decorators de NestJS — para que
 * `OrdersService.transition` (el único código que escribe `orders.status`)
 * pueda consultarla de forma sincrónica dentro de su transacción, y para que
 * se pueda testear unitariamente sin levantar la app ni la base.
 *
 * `pending_payment` sólo lo usa el flujo de Mercado Pago (Task 8/9/11): el
 * webhook lo mueve a `pending_acceptance` al confirmar el pago, y el job de
 * expiración (Task 11) lo mueve a `expired` si nunca se confirma. Un pedido
 * en efectivo arranca directo en `pending_acceptance` y nunca pasa por acá.
 *
 * Los estados terminales (`delivered`, `rejected`, `cancelled`, `expired`)
 * no tienen ninguna transición de salida: una vez ahí, el pedido queda fijo
 * para siempre.
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PENDING_PAYMENT]: [
    OrderStatus.PENDING_ACCEPTANCE,
    OrderStatus.EXPIRED,
  ],
  [OrderStatus.PENDING_ACCEPTANCE]: [
    OrderStatus.ACCEPTED,
    OrderStatus.REJECTED,
  ],
  [OrderStatus.ACCEPTED]: [OrderStatus.READY, OrderStatus.CANCELLED],
  [OrderStatus.READY]: [OrderStatus.ON_THE_WAY, OrderStatus.CANCELLED],
  [OrderStatus.ON_THE_WAY]: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.REJECTED]: [],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.EXPIRED]: [],
};

/** ¿Se puede pasar de `from` a `to`? Nada fuera de la tabla está permitido. */
export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}
