import { crustsForSize, optionsForSize } from '@/lib/catalog/availability';
import { ingredientsForSize } from '@/lib/catalog/validation';
import type { EstimateHalf, EstimateItem } from '@/lib/pricing/item';
import type { ProductCustomizationDto } from '@/types/api';

export type ItemProblemReason =
  | 'producto'
  | 'mitades'
  | 'tamaño'
  | 'masa'
  | 'ingrediente'
  | 'extra'
  | 'opciones';

export interface ItemProblem {
  reason: ItemProblemReason;
  /** Id de lo que falla (producto, tamaño, masa, ingrediente, extra o grupo). */
  id: string;
  /** Qué tiene que hacer el cliente, para mostrar en la personalización. */
  message: string;
}

/**
 * Primer motivo por el que el servidor rechazaría este ítem, o `null` si es
 * válido. Espeja las validaciones de `PricingService.priceItem`
 * (`backend/src/modules/pricing/pricing.service.ts`). La usan la pantalla de
 * personalización, para no dejar agregar algo inválido, y `reconcileCart`,
 * para sacar lo que dejó de ser válido.
 *
 * No evalúa `option_rules` (conflictos y requisitos entre extras): el backend
 * todavía no tiene forma de dar de alta esas reglas. `optionStates` ya las
 * respeta al dibujar las opciones; cuando exista el alta, agregarlas acá.
 */
export function findItemProblem(item: EstimateItem, products: ProductCustomizationDto[]): ItemProblem | null {
  const halves: { half: EstimateHalf; product: ProductCustomizationDto }[] = [];
  for (const half of item.halves) {
    const product = products.find((candidate) => candidate.id === half.productId);
    if (!product) {
      return { reason: 'producto', id: half.productId, message: 'Este producto ya no está disponible.' };
    }
    halves.push({ half, product });
  }

  if (halves.length === 2) {
    const wholeOnly = halves.find(({ product }) => !product.allowsHalves);
    if (wholeOnly) {
      return {
        reason: 'mitades',
        id: wholeOnly.product.id,
        message: `${wholeOnly.product.name} no se puede pedir por mitades.`,
      };
    }
  }

  const withoutSize = halves.find(({ product }) => !product.sizes.some((size) => size.id === item.sizeId));
  if (withoutSize) {
    return {
      reason: 'tamaño',
      id: item.sizeId,
      message: `${withoutSize.product.name} no viene en ese tamaño. Elegí otro.`,
    };
  }

  // El recargo es por masa y tamaño, no por producto: alcanza con encontrarlo
  // en cualquiera de las mitades, igual que `getCrustExtraCents`.
  const hasCrust = halves.some(({ product }) =>
    crustsForSize(product.crusts, item.sizeId).some((crust) => crust.id === item.crustId),
  );
  if (!hasCrust) {
    return { reason: 'masa', id: item.crustId, message: 'No hay masa disponible para este tamaño. Elegí otro tamaño.' };
  }

  for (const { half, product } of halves) {
    const problem = findHalfProblem(half, product, item.sizeId, halves.length === 2);
    if (problem) {
      return problem;
    }
  }
  return null;
}

function findHalfProblem(
  half: EstimateHalf,
  product: ProductCustomizationDto,
  sizeId: string,
  isHalf: boolean,
): ItemProblem | null {
  const removableIds = new Set(
    ingredientsForSize(product, sizeId)
      .filter((ingredient) => ingredient.removable)
      .map((ingredient) => ingredient.id),
  );
  const fixedIngredientId = (half.removedIngredientIds ?? []).find((id) => !removableIds.has(id));
  if (fixedIngredientId) {
    return {
      reason: 'ingrediente',
      id: fixedIngredientId,
      message: 'Uno de los ingredientes que sacaste no se puede quitar en este tamaño.',
    };
  }

  const addedOptionIds = half.addedOptionIds ?? [];
  const availableOptionIds = new Set(
    product.modifierGroups.flatMap((group) => optionsForSize(group, sizeId).map((option) => option.id)),
  );
  const missingOptionId = addedOptionIds.find((id) => !availableOptionIds.has(id));
  if (missingOptionId) {
    return {
      reason: 'extra',
      id: missingOptionId,
      message: 'Uno de los extras que elegiste no está disponible en este tamaño.',
    };
  }

  // Mínimo y máximo se cuentan por mitad y por grupo, no por pizza.
  const where = isHalf ? ` en la mitad de ${product.name}` : '';
  for (const group of product.modifierGroups) {
    const options = optionsForSize(group, sizeId);
    const count = options.filter((option) => addedOptionIds.includes(option.id)).length;
    if (count < group.minSelect) {
      return {
        reason: 'opciones',
        id: group.id,
        message:
          options.length < group.minSelect
            ? `No hay opciones de "${group.name}" para este tamaño${where}. Elegí otro tamaño.`
            : `Elegí al menos ${group.minSelect} de "${group.name}"${where}.`,
      };
    }
    if (count > group.maxSelect) {
      return {
        reason: 'opciones',
        id: group.id,
        message: `Podés elegir hasta ${group.maxSelect} de "${group.name}"${where}.`,
      };
    }
  }
  return null;
}
