/**
 * Tipos del dominio de marketing del dashboard, espejo de lo que expone el
 * backend — ver `backend/src/modules/promotions/promotions-admin.controller.ts`
 * (promos, cupones, premios), `backend/src/modules/catalog/catalog-admin.controller.ts`
 * (combos y masas con precios), `backend/src/modules/promotions/marketing-summary.service.ts`
 * y `backend/src/modules/promotions/entities/promotion.entity.ts` (`DiscountType`).
 *
 * Puro: sin imports del backend ni de React. Los campos de dinero terminan en
 * `Cents` y son siempre enteros.
 */

/** Espejo de `DiscountType` del backend (`percent` | `fixed` | `free_delivery`). */
export type DiscountType = 'percent' | 'fixed' | 'free_delivery';

// --- Respuestas del ABM de promociones / cupones / premios -----------------

/** Fila de `GET /promotions-admin/promotions` y `GET /promotions-admin/promotions/:id`. */
export interface AdminPromotionDto {
  id: string;
  name: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  active: boolean;
  /** Foto del banner en la vitrina de la app móvil. `null` sin foto. */
  imageUrl: string | null;
  imageThumbUrl: string | null;
  /** Producto al que lleva el banner. `null` = lleva al menú general. */
  productId: string | null;
}

/** Fila de `GET /promotions-admin/coupons` y `GET /promotions-admin/coupons/:id`. */
export interface AdminCouponDto {
  id: string;
  code: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  maxDiscountAmountCents: number | null;
  minOrderAmountCents: number;
  usageLimitPerUser: number | null;
  usageLimitTotal: number | null;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

/** Fila de `GET /promotions-admin/rewards` y `GET /promotions-admin/rewards/:id`. */
export interface AdminLoyaltyRewardDto {
  id: string;
  name: string;
  stampsRequired: number;
  description: string;
  productId: string | null;
  sizeId: string | null;
  crustId: string | null;
  active: boolean;
}

// --- Combos y masas --------------------------------------------------------

export interface AdminComboItemDto {
  productId: string;
  sizeId: string;
  crustId: string;
  quantity: number;
}

/** Fila de `GET /admin/combos`. */
export interface AdminComboDto {
  id: string;
  name: string;
  priceCents: number;
  active: boolean;
  items: AdminComboItemDto[];
}

/** Fila de `GET /admin/crusts`: cada masa con su recargo por tamaño. */
export interface AdminCrustWithPricesDto {
  id: string;
  name: string;
  prices: Array<{ sizeId: string; extraPriceCents: number }>;
}

// --- Cuerpos de alta / edición --------------------------------------------
// Forma estricta que el dashboard realmente manda. Los `Update*` son parciales.

export interface CreatePromotionInput {
  name: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  active: boolean;
  /** Producto al que lleva el banner. `null`/`undefined` = menú general. */
  productId?: string | null;
}

export type UpdatePromotionInput = Partial<CreatePromotionInput> & {
  /**
   * Sólo se manda en `null` — "quitar la foto" (ver `promotion-editor.tsx`).
   * Poner una foto nueva siempre pasa por `uploadPromotionImage`, nunca por
   * acá; el backend rechaza cualquier otro valor con 400.
   */
  imageUrl?: null;
  imageThumbUrl?: null;
};

export interface CreateCouponInput {
  code: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  maxDiscountAmountCents: number | null;
  minOrderAmountCents: number;
  usageLimitPerUser: number | null;
  usageLimitTotal: number | null;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

export type UpdateCouponInput = Partial<CreateCouponInput>;

export interface CreateRewardInput {
  name: string;
  stampsRequired: number;
  description: string;
  productId: string | null;
  sizeId: string | null;
  crustId: string | null;
  active: boolean;
}

export type UpdateRewardInput = Partial<CreateRewardInput>;

export interface CreateComboInput {
  name: string;
  priceCents: number;
  items: AdminComboItemDto[];
}

/** `UpdateComboRequest` del backend acepta `active`; `CreateComboRequest` no. */
export type UpdateComboInput = Partial<CreateComboInput> & { active?: boolean };

// --- Resumen de marketing (Task 4) ----------------------------------------

/** Periodo del resumen, espejo de `ReportPeriod` del backend (no importable desde el dashboard). */
export type ReportPeriod = 'daily' | 'weekly' | 'monthly';

/** Selector de periodo de la UI del dashboard (sólo UI, no existe en el backend). */
export type PeriodChoice = 'ayer' | 'semana' | 'mes';

export interface MarketingSummaryRow {
  kind: 'promotion' | 'coupon' | 'loyalty_reward' | 'quote_honor';
  /** `null` sólo para `quote_honor`. */
  sourceId: string | null;
  /** Nombre o código ACTUAL de la entidad. */
  name: string;
  /** `null` para `quote_honor`. */
  active: boolean | null;
  resignedCents: number;
  orderCount: number;
  /** Sólo cupones. */
  lifetimeUsed: number | null;
  /** Sólo cupones; `null` = sin límite. */
  usageLimitTotal: number | null;
}

export interface MarketingSummaryComboRow {
  comboId: string;
  name: string;
  active: boolean;
  unitsSold: number;
  revenueCents: number;
}

export interface MarketingSummary {
  period: { kind: ReportPeriod; from: string; to: string };
  currentBusinessDate: string;
  rows: MarketingSummaryRow[];
  /** `null` = no hay dato de combos para el periodo. */
  combos: MarketingSummaryComboRow[] | null;
  totalResignedCents: number;
}
