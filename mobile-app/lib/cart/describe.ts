import type { CartItem } from '@/store/cart';
import type { ProductCustomizationDto, ProductCustomizationOptionDto } from '@/types/api';

/**
 * Task 15 del plan de `mobile-app-vitrina`: descripción legible de una línea
 * del carrito, para la pantalla de carrito.
 *
 * "Omite los nombres de los selectores que no se dibujaron" es la MISMA
 * regla de Task 13/14 (`needsCustomization` / `SizePicker`/`CrustPicker` en
 * `CustomizeScreen`): un tamaño o una masa sólo se dibujan — y por lo tanto
 * sólo aparecen acá — cuando el producto tiene MÁS de uno. Un producto con
 * un solo tamaño y una sola masa (p. ej. una gaseosa, con su tamaño "Única" y
 * su masa especial "Sin masa") nunca los muestra.
 *
 * El nombre del producto sólo se incluye cuando hace falta para identificar
 * la línea:
 * - Mitad y mitad con productos distintos: los dos nombres, unidos con
 *   " / " (p. ej. "Muzzarella / Napolitana") — si no, no habría forma de
 *   saber qué dos productos son.
 * - Un solo producto (o mitad y mitad del mismo producto en las dos
 *   mitades) sin ningún otro dato para mostrar (sin selectores dibujados, sin
 *   ingredientes quitados, sin extras agregados): el nombre solo, para que
 *   la línea nunca quede vacía (p. ej. una gaseosa).
 * - Un solo producto con algo más para mostrar (tamaño, masa, ingredientes
 *   quitados o extras agregados): el nombre NO se repite acá — la pantalla
 *   de carrito ya lo muestra aparte, en el encabezado de la línea.
 */
export function describeLine(item: CartItem, catalog: ProductCustomizationDto[]): string {
  // Un producto por mitad, en el mismo orden que `item.halves` — preserva la
  // correspondencia índice a índice, necesaria más abajo para resolver
  // ingredientes/opciones de CADA mitad contra SU PROPIO producto.
  const halfProducts = item.halves.map((half) => catalog.find((product) => product.id === half.productId));
  const validProducts = halfProducts.filter(
    (product): product is ProductCustomizationDto => product != null,
  );

  const uniqueNames = Array.from(new Set(validProducts.map((product) => product.name)));
  const combinedName = uniqueNames.join(' / ');

  const parts: string[] = [];

  const showSize = validProducts.some((product) => product.sizes.length > 1);
  if (showSize) {
    const size = validProducts[0]?.sizes.find((s) => s.id === item.sizeId);
    if (size) {
      parts.push(size.name);
    }
  }

  const showCrust = validProducts.some((product) => product.crusts.length > 1);
  if (showCrust) {
    const crustProduct =
      validProducts.find((product) => product.crusts.some((c) => c.id === item.crustId)) ?? validProducts[0];
    const crust = crustProduct?.crusts.find((c) => c.id === item.crustId);
    if (crust) {
      parts.push(crust.name);
    }
  }

  if (uniqueNames.length > 1) {
    parts.push(combinedName);
  }

  item.halves.forEach((half, index) => {
    const product = halfProducts[index];
    if (!product) {
      return;
    }
    for (const ingredientId of half.removedIngredientIds ?? []) {
      const ingredient = product.ingredients.find((i) => i.id === ingredientId);
      if (ingredient) {
        parts.push(`sin ${ingredient.name.toLowerCase()}`);
      }
    }
  });

  item.halves.forEach((half, index) => {
    const product = halfProducts[index];
    if (!product) {
      return;
    }
    for (const optionId of half.addedOptionIds ?? []) {
      const option = findOption(product, optionId);
      if (option) {
        parts.push(`${option.name.toLowerCase()} extra`);
      }
    }
  });

  if (parts.length === 0) {
    return combinedName || validProducts[0]?.name || '';
  }

  return parts.join(' · ');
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
