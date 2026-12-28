import { ingredientsForSize, optionStates } from '@/lib/catalog/validation';
import type { CartHalf } from '@/store/cart';
import type { ProductCustomizationDto, ProductCustomizationModifierGroupDto } from '@/types/api';

const SIZE_INDIVIDUAL = 'size-individual';
const SIZE_FAMILIAR = 'size-familiar';

function buildHalf(overrides: Partial<CartHalf> = {}): CartHalf {
  return {
    productId: 'product-muzzarella',
    removedIngredientIds: [],
    addedOptionIds: [],
    ...overrides,
  };
}

describe('ingredientsForSize', () => {
  const PRODUCT: ProductCustomizationDto = {
    id: 'product-muzzarella',
    name: 'Muzzarella',
    description: null,
    imageUrl: null,
    imageThumbUrl: null,
    allowsHalves: true,
    sizes: [
      { id: SIZE_INDIVIDUAL, name: 'Individual', priceCents: 500_000 },
      { id: SIZE_FAMILIAR, name: 'Familiar', priceCents: 900_000 },
    ],
    crusts: [],
    ingredients: [
      {
        id: 'ingredient-muzza',
        name: 'Muzzarella',
        perSize: [
          { sizeId: SIZE_INDIVIDUAL, removable: true },
          { sizeId: SIZE_FAMILIAR, removable: false },
        ],
      },
      {
        // Sólo existe en Familiar — p. ej. un ingrediente que sólo se agrega
        // en el tamaño grande.
        id: 'ingredient-aceitunas',
        name: 'Aceitunas',
        perSize: [{ sizeId: SIZE_FAMILIAR, removable: true }],
      },
    ],
    modifierGroups: [],
  };

  it('devuelve solo los ingredientes del tamaño elegido, con el removable de ese tamaño', () => {
    expect(ingredientsForSize(PRODUCT, SIZE_INDIVIDUAL)).toEqual([
      { id: 'ingredient-muzza', name: 'Muzzarella', removable: true },
    ]);

    expect(ingredientsForSize(PRODUCT, SIZE_FAMILIAR)).toEqual([
      { id: 'ingredient-muzza', name: 'Muzzarella', removable: false },
      { id: 'ingredient-aceitunas', name: 'Aceitunas', removable: true },
    ]);
  });
});

describe('optionStates', () => {
  function buildGroup(
    overrides: Partial<ProductCustomizationModifierGroupDto> = {},
  ): ProductCustomizationModifierGroupDto {
    return {
      id: 'group-extras',
      name: 'Extras',
      minSelect: 0,
      maxSelect: 2,
      options: [
        {
          id: 'option-muzza',
          name: 'Muzzarella extra',
          prices: [
            { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 },
            { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 150_000 },
          ],
          rules: [],
        },
        {
          id: 'option-jamon',
          name: 'Jamón',
          prices: [
            { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 90_000 },
            { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 160_000 },
          ],
          rules: [],
        },
        {
          id: 'option-rucula',
          name: 'Rúcula',
          prices: [
            { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 70_000 },
            { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 120_000 },
          ],
          rules: [],
        },
      ],
      ...overrides,
    };
  }

  it('maxSelect: 2 permite dos extras en la mitad izquierda y dos más en la derecha; el tercero de la misma mitad queda deshabilitado', () => {
    const group = buildGroup();

    const left = buildHalf({ addedOptionIds: ['option-muzza', 'option-jamon'] });
    const leftStates = optionStates(group, left, SIZE_INDIVIDUAL);
    const leftRucula = leftStates.find((s) => s.optionId === 'option-rucula')!;
    expect(leftRucula.disabled).toBe(true);
    expect(leftRucula.reason).not.toBeNull();

    // La mitad derecha, con sus propios dos extras ya elegidos, no está
    // bloqueada por lo que eligió la izquierda: sigue permitiendo hasta 2
    // propios.
    const right = buildHalf({ addedOptionIds: ['option-rucula'] });
    const rightStates = optionStates(group, right, SIZE_INDIVIDUAL);
    const rightJamon = rightStates.find((s) => s.optionId === 'option-jamon')!;
    expect(rightJamon.disabled).toBe(false);
    expect(rightJamon.reason).toBeNull();

    // Una opción ya elegida nunca queda deshabilitada (siempre se puede
    // destildar), aunque ya se haya llegado al máximo.
    const leftMuzza = leftStates.find((s) => s.optionId === 'option-muzza')!;
    expect(leftMuzza.disabled).toBe(false);
  });

  it('una opción en conflicto con otra ya elegida en la misma mitad queda deshabilitada con motivo; la misma opción en la otra mitad no', () => {
    const group = buildGroup({
      options: [
        {
          id: 'option-muzza',
          name: 'Muzzarella extra',
          prices: [{ sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 }],
          rules: [],
        },
        {
          id: 'option-sin-tacc',
          name: 'Sin TACC',
          prices: [{ sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 50_000 }],
          rules: [{ conflictsWithOptionId: 'option-muzza', requiresOptionId: null }],
        },
      ],
    });

    const halfWithMuzza = buildHalf({ addedOptionIds: ['option-muzza'] });
    const states = optionStates(group, halfWithMuzza, SIZE_INDIVIDUAL);
    const sinTacc = states.find((s) => s.optionId === 'option-sin-tacc')!;
    expect(sinTacc.disabled).toBe(true);
    expect(sinTacc.reason).not.toBeNull();

    // La misma opción "Muzzarella extra" elegida en la OTRA mitad nunca
    // genera el conflicto acá: esta función sólo mira la mitad que recibe.
    const otherHalfWithoutMuzza = buildHalf({ addedOptionIds: [] });
    const otherStates = optionStates(group, otherHalfWithoutMuzza, SIZE_INDIVIDUAL);
    const sinTaccOther = otherStates.find((s) => s.optionId === 'option-sin-tacc')!;
    expect(sinTaccOther.disabled).toBe(false);
    expect(sinTaccOther.reason).toBeNull();
  });

  it('una opción que requiere otra queda deshabilitada mientras falte su requisito', () => {
    const group = buildGroup({
      options: [
        {
          id: 'option-muzza',
          name: 'Muzzarella extra',
          prices: [{ sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 }],
          rules: [],
        },
        {
          id: 'option-oregano',
          name: 'Orégano extra',
          prices: [{ sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 20_000 }],
          rules: [{ conflictsWithOptionId: null, requiresOptionId: 'option-muzza' }],
        },
      ],
    });

    const withoutRequirement = buildHalf({ addedOptionIds: [] });
    const withoutStates = optionStates(group, withoutRequirement, SIZE_INDIVIDUAL);
    const oreganoWithout = withoutStates.find((s) => s.optionId === 'option-oregano')!;
    expect(oreganoWithout.disabled).toBe(true);
    expect(oreganoWithout.reason).not.toBeNull();

    const withRequirement = buildHalf({ addedOptionIds: ['option-muzza'] });
    const withStates = optionStates(group, withRequirement, SIZE_INDIVIDUAL);
    const oreganoWith = withStates.find((s) => s.optionId === 'option-oregano')!;
    expect(oreganoWith.disabled).toBe(false);
    expect(oreganoWith.reason).toBeNull();
  });

  it('una opción sin precio para el tamaño elegido no aparece en el resultado', () => {
    const group = buildGroup({
      options: [
        {
          id: 'option-solo-familiar',
          name: 'Extra sólo en familiar',
          prices: [{ sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 100_000 }],
          rules: [],
        },
      ],
    });

    const states = optionStates(group, buildHalf(), SIZE_INDIVIDUAL);
    expect(states).toEqual([]);
  });
});
