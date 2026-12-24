/**
 * Estados cuyo pedido CUENTA como venta (regla 1 del brief): el estado
 * ACTUAL de `orders.status`, nunca el histórico de `order_status_history` —
 * un pedido cancelado después de haber estado `accepted` nunca es una venta,
 * aunque su costo de consumo sí haya quedado escrito (ver `costoLine`).
 * Literal en el SQL (no parametrizado): es un conjunto fijo del enum de la
 * aplicación, no un valor que vaya a venir de afuera.
 */
export const SALE_STATUSES_SQL = `('accepted', 'ready', 'on_the_way', 'delivered')`;
