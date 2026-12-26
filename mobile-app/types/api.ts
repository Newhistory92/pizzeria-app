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
