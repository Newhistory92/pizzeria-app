import type { ProductCustomizationDto } from '@/types/api';

/**
 * Task 13 del plan de `mobile-app-vitrina`.
 *
 * `false` cuando el producto se puede agregar "de un toque" desde la
 * tarjeta, sin pasar por la pantalla de detalle/personalización: un solo
 * tamaño, una sola masa, ningún grupo de extras y ningún ingrediente
 * removible en ningún tamaño.
 *
 * Dato clave del catálogo real (seed del backend): TODO producto tiene
 * siempre al menos una masa, incluso los que no son pizza — hay una masa
 * especial "Sin masa" (`extraPriceCents: 0`) con un tamaño único "Única",
 * usada por bebidas y postres. Por eso una gaseosa tiene `sizes.length === 1`
 * Y `crusts.length === 1` (esa única masa "Sin masa"), nunca
 * `crusts.length === 0` — este chequeo nunca trata la ausencia de masa como
 * la señal de "sin personalización", sino la presencia de exactamente una.
 */
export function needsCustomization(product: ProductCustomizationDto): boolean {
  if (product.sizes.length !== 1) {
    return true;
  }
  if (product.crusts.length !== 1) {
    return true;
  }
  if (product.modifierGroups.length !== 0) {
    return true;
  }
  const hasRemovableIngredient = product.ingredients.some((ingredient) =>
    ingredient.perSize.some((perSize) => perSize.removable),
  );
  if (hasRemovableIngredient) {
    return true;
  }
  return false;
}
