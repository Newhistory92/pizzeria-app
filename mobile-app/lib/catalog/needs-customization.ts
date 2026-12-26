import { crustsForSize, optionsForSize } from '@/lib/catalog/availability';
import { ingredientsForSize } from '@/lib/catalog/validation';
import type { CartItem } from '@/store/cart';
import type { ProductCustomizationDto } from '@/types/api';

/**
 * `false` cuando el producto se puede agregar "de un toque": un solo tamaño y
 * nada que elegir en ese tamaño. Mira lo disponible PARA ese tamaño
 * (`lib/catalog/availability.ts`), no lo que el producto declara: un grupo
 * global de extras sin precio para "Única" no convierte a una gaseosa en
 * algo personalizable, sólo abriría una pantalla vacía.
 *
 * Todo producto tiene al menos una masa, incluso los que no son pizza: la
 * semilla usa "Sin masa" con el tamaño "Única". Sin ninguna masa disponible
 * el producto no se puede vender así, y la pantalla de detalle es la que lo
 * explica, por eso también devuelve `true`.
 */
export function needsCustomization(product: ProductCustomizationDto): boolean {
  if (product.sizes.length !== 1) {
    return true;
  }
  const sizeId = product.sizes[0].id;

  return (
    crustsForSize(product.crusts, sizeId).length !== 1 ||
    product.modifierGroups.some((group) => group.minSelect > 0 || optionsForSize(group, sizeId).length > 0) ||
    ingredientsForSize(product, sizeId).some((ingredient) => ingredient.removable)
  );
}

/** El ítem de un producto que no necesita personalización: su único tamaño y su única masa. */
export function oneTapItem(product: ProductCustomizationDto): CartItem {
  const sizeId = product.sizes[0].id;
  return {
    sizeId,
    crustId: crustsForSize(product.crusts, sizeId)[0].id,
    quantity: 1,
    halves: [{ productId: product.id, removedIngredientIds: [], addedOptionIds: [] }],
  };
}
