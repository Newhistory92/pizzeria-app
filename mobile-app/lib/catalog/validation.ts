import { optionsForSize } from '@/lib/catalog/availability';
import type {
  ProductCustomizationDto,
  ProductCustomizationModifierGroupDto,
} from '@/types/api';
import type { CartHalf } from '@/store/cart';

/**
 * Task 14 del plan de `mobile-app-vitrina`: reglas de validación de la
 * pantalla de personalización — qué extras están habilitados y qué
 * ingredientes se pueden mostrar/quitar para un tamaño dado.
 */
export interface OptionState {
  optionId: string;
  disabled: boolean;
  reason: string | null;
}

/**
 * Estado (habilitado/deshabilitado + motivo) de cada opción de un grupo de
 * extras, para UNA mitad y UN tamaño.
 *
 * - Una opción sin precio para `sizeId` no existe para ese tamaño — ni
 *   siquiera se incluye en el resultado (igual que `ingredientsForSize` con
 *   los ingredientes: lo que no tiene entrada para el tamaño, no está).
 * - `maxSelect` es por mitad (no combinado entre las dos mitades del ítem):
 *   la cuenta de "cuántas ya elegidas de este grupo" se hace sólo contra
 *   `half.addedOptionIds`, la mitad que se pasa acá — nunca contra la otra
 *   mitad del ítem, que ni siquiera es visible desde esta función.
 * - Las reglas (`conflictsWithOptionId`/`requiresOptionId`) se evalúan
 *   siempre dentro de la misma mitad: la misma opción elegida en la OTRA
 *   mitad nunca genera conflicto ni satisface un requisito, porque esta
 *   función sólo mira `half.addedOptionIds` de la mitad recibida.
 * - Una opción ya elegida nunca queda deshabilitada — siempre se puede
 *   destildar.
 */
export function optionStates(
  group: ProductCustomizationModifierGroupDto,
  half: CartHalf,
  sizeId: string,
): OptionState[] {
  const addedOptionIds = half.addedOptionIds ?? [];
  const availableOptions = optionsForSize(group, sizeId);
  const selectedCountInGroup = availableOptions.filter((option) =>
    addedOptionIds.includes(option.id),
  ).length;

  return availableOptions.map((option): OptionState => {
    const isSelected = addedOptionIds.includes(option.id);
    if (isSelected) {
      return { optionId: option.id, disabled: false, reason: null };
    }

    for (const rule of option.rules) {
      if (rule.requiresOptionId && !addedOptionIds.includes(rule.requiresOptionId)) {
        return {
          optionId: option.id,
          disabled: true,
          reason: 'Requiere elegir otro extra primero.',
        };
      }
    }

    for (const rule of option.rules) {
      if (rule.conflictsWithOptionId && addedOptionIds.includes(rule.conflictsWithOptionId)) {
        return {
          optionId: option.id,
          disabled: true,
          reason: 'Está en conflicto con otro extra ya elegido en esta mitad.',
        };
      }
    }

    if (selectedCountInGroup >= group.maxSelect) {
      return {
        optionId: option.id,
        disabled: true,
        reason: `Ya elegiste el máximo de "${group.name}" (${group.maxSelect}) en esta mitad.`,
      };
    }

    return { optionId: option.id, disabled: false, reason: null };
  });
}

/**
 * La misma mitad, sin lo que no existe en `sizeId`: ingredientes quitados que
 * ahí no están o no se pueden quitar, y extras sin precio para ese tamaño. Se
 * aplica al cambiar de tamaño, para que nada quede cobrado sin poder verse.
 */
export function halfForSize(half: CartHalf, product: ProductCustomizationDto, sizeId: string): CartHalf {
  const removableIds = new Set(
    ingredientsForSize(product, sizeId)
      .filter((ingredient) => ingredient.removable)
      .map((ingredient) => ingredient.id),
  );
  const optionIds = new Set(
    product.modifierGroups.flatMap((group) => optionsForSize(group, sizeId).map((option) => option.id)),
  );
  return {
    ...half,
    removedIngredientIds: half.removedIngredientIds.filter((id) => removableIds.has(id)),
    addedOptionIds: half.addedOptionIds.filter((id) => optionIds.has(id)),
  };
}

/**
 * Ingredientes del producto para UN tamaño, con el `removable` de
 * ese tamaño — no el del producto en general. Un ingrediente que no tiene
 * entrada en `perSize` para este tamaño queda afuera: no existe para ese
 * tamaño (Review Focus 2 de este plan).
 */
export function ingredientsForSize(
  product: ProductCustomizationDto,
  sizeId: string,
): Array<{ id: string; name: string; removable: boolean }> {
  const result: Array<{ id: string; name: string; removable: boolean }> = [];
  for (const ingredient of product.ingredients) {
    const perSize = ingredient.perSize.find((entry) => entry.sizeId === sizeId);
    if (perSize) {
      result.push({ id: ingredient.id, name: ingredient.name, removable: perSize.removable });
    }
  }
  return result;
}
