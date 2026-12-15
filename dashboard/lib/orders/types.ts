/**
 * Tipos del dominio de pedidos, espejo exacto de lo que expone el backend —
 * ver `backend/src/modules/orders/orders.service.ts` (`OrderDto` y afines),
 * `backend/src/modules/orders/riders.service.ts` (`RiderDto`) y
 * `backend/src/modules/store/store.controller.ts` (`StoreStatusResponse`,
 * acá `StoreStatus`).
 *
 * `OrderStatus` es una unión de literales en snake_case, no un TS `enum`:
 * el valor que viaja por la red (`'pending_acceptance'`, etc., el mismo
 * string que usa el enum `OrderStatus` de Postgres/NestJS del backend) y el
 * tipo de este lado son la misma cosa, sin una capa de mapeo enum↔string
 * que pueda desincronizarse en silencio si el backend agrega un estado.
 */
export type OrderStatus =
  | 'pending_payment'
  | 'pending_acceptance'
  | 'accepted'
  | 'ready'
  | 'on_the_way'
  | 'delivered'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export type PaymentMethod = 'mercadopago' | 'cash';

export type PaymentStatus = 'pending' | 'approved' | 'rejected' | 'refunded';

/** Origen de un descuento aplicado (`order_discounts.origin` en el backend). */
export type DiscountOrigin = 'promotion' | 'coupon' | 'loyalty_reward' | 'quote_honor';

export interface PricedModifier {
  kind: 'add' | 'remove';
  optionId: string | null; // null en un 'remove'
  ingredientId: string | null; // null en un 'add'
  nameSnapshot: string;
  priceCents: number; // 0 en un 'remove'
}

export interface PricedHalf {
  half: 'full' | 'left' | 'right';
  productId: string;
  productNameSnapshot: string;
  priceCents: number;
  modifiers: PricedModifier[];
}

export interface PricedItem {
  sizeId: string;
  sizeNameSnapshot: string;
  crustId: string;
  crustNameSnapshot: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  halves: PricedHalf[];
}

export interface AppliedDiscountDto {
  origin: DiscountOrigin;
  labelSnapshot: string;
  amountCents: number;
}

export interface OrderDto {
  id: string;
  /** Número correlativo legible, p. ej. 1043 para mostrar "#1043". */
  orderNumber: number;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  address: { formattedAddress: string; referenceNote: string | null };
  items: PricedItem[];
  discounts: AppliedDiscountDto[];
  createdAt: string;
  /** Sólo Mercado Pago, y sólo mientras el pedido sigue `pending_payment`. */
  checkoutUrl?: string;
}

/**
 * Filtro de `fetchOrderHistory` — espejo de `OrderHistoryFilter` del backend,
 * pero con `limit`/`offset` también opcionales: acá no hay controller que
 * les ponga un default antes de llegar a este módulo, así que una llamada
 * sin paginar es válida (el backend aplica sus propios defaults si no
 * vienen en el query string). Ausente o vacío en cualquier campo no filtra
 * por ese campo, igual que en `OrdersHistoryController`.
 */
export interface OrderHistoryFilter {
  statuses?: OrderStatus[];
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface OrderHistoryPage {
  orders: OrderDto[];
  total: number;
}

export interface RiderDto {
  userId: string;
  name: string;
  email: string;
  vehicleType: string;
  available: boolean;
}

export interface StoreStatus {
  open: boolean;
  acceptingOrders: boolean;
  minOrderAmountCents: number;
}

export interface KitchenColumn {
  status: OrderStatus;
  label: string;
}

/** Las cuatro columnas del tablero de cocina, en orden, con la etiqueta exacta del mockup. */
export const KITCHEN_COLUMNS: KitchenColumn[] = [
  { status: 'pending_acceptance', label: 'NUEVOS' },
  { status: 'accepted', label: 'EN COCINA' },
  { status: 'ready', label: 'LISTOS' },
  { status: 'on_the_way', label: 'EN CAMINO' },
];
