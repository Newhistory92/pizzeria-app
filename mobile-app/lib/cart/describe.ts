import { crustsForSize, isSelectorDrawn, sharedSizes } from '@/lib/catalog/availability';
import type { CartItem } from '@/store/cart';
import type { ProductCustomizationDto } from '@/types/api';

/**
 * Descripción legible de una línea del carrito: primero qué producto es
 * (en mitad y mitad, los dos nombres unidos con " / "), después tamaño, masa,
 * ingredientes quitados y extras. Por ejemplo, "Muzzarella · Familiar ·
 * Tradicional · sin cebolla · muzzarella extra".
 *
 * El tamaño y la masa se omiten cuando su selector no se dibujó, con la misma
 * regla que los selectores (`lib/catalog/availability.ts`): una gaseosa es
 * "Coca-Cola 500ml", no "Coca-Cola 500ml · Única · Sin masa".
 *
 * En mitad y mitad cada cambio aclara a qué mitad corresponde.
 */
export function describeLine(item: CartItem, catalog: ProductCustomizationDto[]): string {
  const halves = item.halves.flatMap((half) => {
    const product = catalog.find((candidate) => candidate.id === half.productId);
    return product ? [{ half, product }] : [];
  });
  const products = halves.map(({ product }) => product);
  const names = Array.from(new Set(products.map((product) => product.name)));

  const parts: string[] = [names.join(' / ')];

  const sizes = sharedSizes(products);
  const size = sizes.find((candidate) => candidate.id === item.sizeId);
  if (size && isSelectorDrawn(sizes)) {
    parts.push(size.name);
  }

  const crusts = crustsForSize(products[0]?.crusts ?? [], item.sizeId);
  const crust = crusts.find((candidate) => candidate.id === item.crustId);
  if (crust && isSelectorDrawn(crusts)) {
    parts.push(crust.name);
  }

  const halfSuffix = (index: number): string => {
    if (halves.length < 2) {
      return '';
    }
    return names.length > 1 ? ` (${products[index].name})` : ` (mitad ${index + 1})`;
  };

  halves.forEach(({ half, product }, index) => {
    for (const ingredientId of half.removedIngredientIds ?? []) {
      const ingredient = product.ingredients.find((candidate) => candidate.id === ingredientId);
      if (ingredient) {
        parts.push(`sin ${ingredient.name.toLowerCase()}${halfSuffix(index)}`);
      }
    }
  });

  halves.forEach(({ half, product }, index) => {
    const options = product.modifierGroups.flatMap((group) => group.options);
    for (const optionId of half.addedOptionIds ?? []) {
      const option = options.find((candidate) => candidate.id === optionId);
      if (option) {
        parts.push(`${extraLabel(option.name)}${halfSuffix(index)}`);
      }
    }
  });

  return parts.join(' · ');
}

/** "Panceta" → "panceta extra"; "Muzzarella extra" ya lo dice y queda igual. */
function extraLabel(optionName: string): string {
  const name = optionName.trim().toLowerCase();
  return /\bextras?$/.test(name) ? name : `${name} extra`;
}
