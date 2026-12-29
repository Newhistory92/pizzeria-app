/**
 * Tipos espejo de los DTO públicos del backend (`backend/src/modules/**`).
 * No son los tipos canónicos — viven en el backend — así que si un DTO
 * cambia ahí, hay que actualizar esto a mano. Cada bloque cita el archivo
 * fuente de donde se copió la forma.
 */

// ---------------------------------------------------------------------------
// backend/src/modules/delivery/zones.controller.ts
// ---------------------------------------------------------------------------

export interface PublicZoneDto {
  id: string;
  name: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

export interface ResolveZoneResponse {
  zoneId: string;
  name: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

// ---------------------------------------------------------------------------
// backend/src/modules/store/store.controller.ts
// ---------------------------------------------------------------------------

export interface StoreStatusResponse {
  open: boolean;
  acceptingOrders: boolean;
  minOrderAmountCents: number;
  /** `'HH:MM'` local de cierre de la franja vigente; `null` si está cerrado. */
  closesAt: string | null;
  /** `'HH:MM'` local de la próxima apertura; `null` si está abierto. */
  opensAt: string | null;
}

// ---------------------------------------------------------------------------
// backend/src/modules/promotions/discount-evaluator.service.ts
// backend/src/modules/promotions/entities/promotion.entity.ts
// ---------------------------------------------------------------------------

export type DiscountType = 'percent' | 'fixed' | 'free_delivery';

export interface ActivePromotionDto {
  id: string;
  name: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  maxDiscountAmountCents: number | null;
  /** Foto del banner, cargada desde el admin. `null` sin foto cargada. */
  imageUrl: string | null;
  imageThumbUrl: string | null;
  /** Producto al que lleva el banner. `null` = lleva al menú general. */
  productId: string | null;
}

// ---------------------------------------------------------------------------
// backend/src/modules/catalog/catalog.service.ts
// ---------------------------------------------------------------------------

export interface PublicCatalogProductDto {
  id: string;
  name: string;
  description: string | null;
  imageThumbUrl: string | null;
  allowsHalves: boolean;
  fromPriceCents: number;
}

export interface PublicCatalogCategoryDto {
  id: string;
  name: string;
  products: PublicCatalogProductDto[];
}

export interface PublicComboItemDto {
  productName: string;
  sizeName: string;
  crustName: string;
  quantity: number;
}

export interface PublicComboDto {
  id: string;
  name: string;
  priceCents: number;
  items: PublicComboItemDto[];
}

export interface PublicCatalogDto {
  categories: PublicCatalogCategoryDto[];
  combos: PublicComboDto[];
}

export interface ProductCustomizationSizeDto {
  id: string;
  name: string;
  priceCents: number;
}

export interface SizePriceDto {
  sizeId: string;
  sizeName: string;
  priceCents: number;
}

export interface ProductCustomizationCrustDto {
  id: string;
  name: string;
  prices: Array<{ sizeId: string; sizeName: string; extraPriceCents: number }>;
}

/**
 * Task 4 de este plan: `perSize` reemplazó a un `sizeId` + `removable` a
 * nivel raíz — cada ingrediente ahora lleva su disponibilidad de "removible"
 * por tamaño, no una sola vez para el producto entero.
 */
export interface ProductCustomizationIngredientDto {
  id: string;
  name: string;
  perSize: Array<{ sizeId: string; removable: boolean }>;
}

export interface ProductCustomizationOptionRuleDto {
  conflictsWithOptionId: string | null;
  requiresOptionId: string | null;
}

export interface ProductCustomizationOptionDto {
  id: string;
  name: string;
  prices: SizePriceDto[];
  rules: ProductCustomizationOptionRuleDto[];
}

export interface ProductCustomizationModifierGroupDto {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: ProductCustomizationOptionDto[];
}

export interface ProductCustomizationDto {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  imageThumbUrl: string | null;
  allowsHalves: boolean;
  sizes: ProductCustomizationSizeDto[];
  crusts: ProductCustomizationCrustDto[];
  ingredients: ProductCustomizationIngredientDto[];
  modifierGroups: ProductCustomizationModifierGroupDto[];
}

// ---------------------------------------------------------------------------
// backend/src/modules/auth/auth.controller.ts
// backend/src/modules/auth/auth.service.ts (LoginResult/UserDto)
// ---------------------------------------------------------------------------

export interface AuthResponse {
  accessToken: string;
  user: { id: string; email: string; name: string | null; role: string };
}

// ---------------------------------------------------------------------------
// backend/src/modules/delivery/addresses.controller.ts
// ---------------------------------------------------------------------------

/**
 * No trae el nombre de la zona (`deliveryZoneId` solo) — para mostrarlo hay
 * que cruzarla contra `useZones()` (rebanada 1), que sí devuelve `name`.
 */
export interface AddressDto {
  id: string;
  label: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  referenceNote: string | null;
  deliveryZoneId: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

// ---------------------------------------------------------------------------
// backend/src/modules/promotions/discount-evaluator.service.ts
// backend/src/modules/orders/orders.service.ts (AppliedDiscountDto/OrderQuoteDto)
// ---------------------------------------------------------------------------

export type CouponRejectionReason =
  | 'not_found'
  | 'inactive'
  | 'not_yet_valid'
  | 'expired'
  | 'min_order_not_met'
  | 'usage_limit_total_reached'
  | 'usage_limit_per_user_reached'
  | 'no_discount';

export interface AppliedDiscountDto {
  origin: string;
  labelSnapshot: string;
  amountCents: number;
}

export interface OrderQuoteDto {
  subtotalCents: number;
  deliveryFeeCents: number;
  discounts: AppliedDiscountDto[];
  discountTotalCents: number;
  totalCents: number;
  couponRejectionReason: CouponRejectionReason | null;
  quoteToken: string;
  quoteExpiresAt: string; // ISO
}

// ---------------------------------------------------------------------------
// backend/src/modules/orders/entities/order.entity.ts (OrderStatus/PaymentMethod)
// backend/src/modules/orders/orders.service.ts (OrderDto)
// backend/src/modules/pricing/pricing.service.ts (forma de los ítems del body)
// ---------------------------------------------------------------------------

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

export interface OrderDto {
  id: string;
  /** Número correlativo legible, p. ej. para mostrar "#1043". */
  orderNumber: number;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: string;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  address: { formattedAddress: string; referenceNote: string | null };
  discounts: AppliedDiscountDto[];
  createdAt: string;
  checkoutUrl?: string; // sólo Mercado Pago
  /** Código de 4 caracteres que el cliente le dicta al repartidor en la puerta. */
  deliveryCode: string;
  /** Historial de transiciones de estado, del más viejo al más nuevo. */
  statusHistory: Array<{ status: OrderStatus; at: string }>;
  /** Calificación del pedido, `null` si todavía no se calificó. */
  rating: { stars: number; comment: string | null; createdAt: string } | null;
}

/**
 * Forma de un ítem del carrito tal cual la exige el backend al cotizar o
 * pedir (`PriceItemInput`/`PriceHalfInput` en `pricing.service.ts`). Según
 * §7.2 del spec de esta rebanada, `CartItem`/`CartHalf`
 * (`lib/pricing/item.ts`, alias de `EstimateItem`/`EstimateHalf`) no
 * necesitan traducción: son esta misma forma, así que el carrito se manda
 * tal cual en `items`.
 */
interface OrderItemBody {
  sizeId: string;
  crustId: string;
  quantity: number;
  halves: Array<{
    productId: string;
    removedIngredientIds: string[];
    addedOptionIds: string[];
  }>;
}

/** Body de `POST /orders/quote`. */
export interface QuoteOrderBody {
  addressId: string;
  items: OrderItemBody[];
  comboIds?: string[];
  couponCode?: string;
  loyaltyRewardId?: string;
  /** Lo que el cliente vio en un paso previo del checkout. */
  quotedDeliveryFeeCents?: number;
}

/** Body de `POST /orders`. */
export interface CreateOrderBody {
  idempotencyKey: string;
  addressId: string;
  paymentMethod: PaymentMethod;
  /** Sólo aplica con `paymentMethod = 'cash'`. */
  cashChangeForCents?: number;
  quotedDeliveryFeeCents?: number;
  items: OrderItemBody[];
  comboIds?: string[];
  couponCode?: string;
  loyaltyRewardId?: string;
  quoteToken?: string;
}

// ---------------------------------------------------------------------------
// backend/src/modules/promotions/loyalty.service.ts
// ---------------------------------------------------------------------------

export interface LoyaltyBalanceDto {
  stamps: number;
  rewards: Array<{
    id: string;
    name: string;
    description: string;
    stampsRequired: number;
    affordable: boolean;
  }>;
}
