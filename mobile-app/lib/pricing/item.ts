import type { ProductCustomizationDto, ProductCustomizationOptionDto } from '@/types/api';

/**
 * Motor de precio estimado del lado del cliente — Task 8 del plan de
 * `mobile-app-vitrina`.
 *
 * Replica, sobre el catálogo que el cliente ya tiene en memoria, la misma
 * fórmula que `backend/src/modules/pricing/pricing.service.ts` usa contra la
 * base de datos (ver el comentario de `PricingService.priceItem` ahí):
 *
 *   unitPriceCents = max(precio base del tamaño de cada mitad)
 *                  + recargo de la masa para ese tamaño
 *                  + Σ (todas las mitades) Σ (extras agregados → precio de ese tamaño)
 *   lineTotalCents = unitPriceCents × quantity
 *
 * No es una aproximación: para el mismo catálogo y la misma composición de
 * carrito tiene que dar el mismo resultado que el backend. Por eso, igual que
 * el backend, nunca usa `removedIngredientIds` para restar nada del precio
 * (quitar un ingrediente base nunca cambia el precio) y suma los extras de
 * cada mitad por separado, nunca promediados.
 */
export interface EstimateHalf {
  productId: string;
  removedIngredientIds: string[];
  addedOptionIds: string[];
}

export interface EstimateItem {
  sizeId: string;
  crustId: string;
  quantity: number;
  halves: EstimateHalf[];
}

function findProduct(catalog: ProductCustomizationDto[], productId: string): ProductCustomizationDto {
  const product = catalog.find((p) => p.id === productId);
  if (!product) {
    throw new Error(`Producto no encontrado en el catálogo: ${productId}`);
  }
  return product;
}

function findOption(
  product: ProductCustomizationDto,
  optionId: string,
): ProductCustomizationOptionDto | undefined {
  for (const group of product.modifierGroups) {
    const option = group.options.find((o) => o.id === optionId);
    if (option) {
      return option;
    }
  }
  return undefined;
}

/** Precio base del tamaño elegido, para el producto de esta mitad. */
function getHalfBasePriceCents(catalog: ProductCustomizationDto[], half: EstimateHalf, sizeId: string): number {
  const product = findProduct(catalog, half.productId);
  const size = product.sizes.find((s) => s.id === sizeId);
  if (!size) {
    throw new Error(`No hay precio para el tamaño ${sizeId} en el producto ${half.productId}`);
  }
  return size.priceCents;
}

/**
 * Recargo de la masa para el tamaño del ítem. El recargo es por masa+tamaño,
 * no por producto, así que alcanza con encontrarlo en el producto de
 * cualquiera de las mitades (todas deberían exponer el mismo precio para la
 * misma masa+tamaño).
 */
function getCrustExtraCents(
  catalog: ProductCustomizationDto[],
  halves: EstimateHalf[],
  crustId: string,
  sizeId: string,
): number {
  for (const half of halves) {
    const product = findProduct(catalog, half.productId);
    const crust = product.crusts.find((c) => c.id === crustId);
    const price = crust?.prices.find((p) => p.sizeId === sizeId);
    if (price) {
      return price.extraPriceCents;
    }
  }
  throw new Error(`No hay precio de la masa ${crustId} para el tamaño ${sizeId}`);
}

/** Suma de los extras agregados en esta mitad, al precio de ese tamaño. */
function getHalfAddedOptionsTotalCents(
  catalog: ProductCustomizationDto[],
  half: EstimateHalf,
  sizeId: string,
): number {
  const product = findProduct(catalog, half.productId);
  let total = 0;
  // Igual que `pricing.service.ts` (`half.addedOptionIds ?? []`): el tipo
  // exige el array, pero no confiamos en que todo caller lo garantice en
  // runtime (p. ej. datos deserializados del carrito persistido).
  for (const optionId of half.addedOptionIds ?? []) {
    const option = findOption(product, optionId);
    if (!option) {
      throw new Error(`Opción no encontrada en el producto ${half.productId}: ${optionId}`);
    }
    const price = option.prices.find((p) => p.sizeId === sizeId);
    if (!price) {
      throw new Error(`No hay precio para la opción ${optionId} en el tamaño ${sizeId}`);
    }
    total += price.priceCents;
  }
  return total;
}

export function estimateUnitPriceCents(item: EstimateItem, catalog: ProductCustomizationDto[]): number {
  // Igual que `HALF_LABELS` en pricing.service.ts: un ítem tiene una mitad
  // (pizza entera) o dos (mitad y mitad) — nunca cero ni tres o más.
  if (item.halves.length !== 1 && item.halves.length !== 2) {
    throw new Error('Cada ítem del pedido debe tener una o dos mitades');
  }

  const maxBasePriceCents = Math.max(
    ...item.halves.map((half) => getHalfBasePriceCents(catalog, half, item.sizeId)),
  );
  const crustExtraCents = getCrustExtraCents(catalog, item.halves, item.crustId, item.sizeId);
  const addedOptionsTotalCents = item.halves.reduce(
    (sum, half) => sum + getHalfAddedOptionsTotalCents(catalog, half, item.sizeId),
    0,
  );

  return maxBasePriceCents + crustExtraCents + addedOptionsTotalCents;
}

export function estimateLineTotalCents(item: EstimateItem, catalog: ProductCustomizationDto[]): number {
  return estimateUnitPriceCents(item, catalog) * item.quantity;
}
