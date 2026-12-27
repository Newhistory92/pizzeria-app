import { estimateLineTotalCents, estimateUnitPriceCents } from '@/lib/pricing/item';
import type { EstimateItem } from '@/lib/pricing/item';
import type { ProductCustomizationDto } from '@/types/api';

const SIZE_INDIVIDUAL = 'size-individual';
const SIZE_FAMILIAR = 'size-familiar';
const CRUST_TRADICIONAL = 'crust-tradicional';
const OPTION_EXTRA_MUZZA = 'option-extra-muzza';
const INGREDIENT_MUZZA = 'ingredient-muzza';

/**
 * Catálogo de prueba con dos productos (para poder armar una mitad y mitad),
 * un tamaño "caro" y uno "barato", una masa con recargo distinto por tamaño,
 * y una opción (extra) con precio distinto por tamaño. Replica la forma de
 * `ProductCustomizationDto` tal como la define `types/api.ts` (Task 7).
 */
function buildCatalog(): ProductCustomizationDto[] {
  const muzzarella: ProductCustomizationDto = {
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
    crusts: [
      {
        id: CRUST_TRADICIONAL,
        name: 'Tradicional',
        prices: [
          { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', extraPriceCents: 10_000 },
          { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', extraPriceCents: 25_000 },
        ],
      },
    ],
    ingredients: [
      {
        id: INGREDIENT_MUZZA,
        name: 'Muzzarella',
        perSize: [
          { sizeId: SIZE_INDIVIDUAL, removable: true },
          { sizeId: SIZE_FAMILIAR, removable: true },
        ],
      },
    ],
    modifierGroups: [
      {
        id: 'group-extras',
        name: 'Extras',
        minSelect: 0,
        maxSelect: 3,
        options: [
          {
            id: OPTION_EXTRA_MUZZA,
            name: 'Muzzarella extra',
            prices: [
              { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 },
              { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 150_000 },
            ],
            rules: [],
          },
        ],
      },
    ],
  };

  // Napolitana: mismo tamaño/masa, pero base más cara en Individual, para
  // probar que la mitad y mitad cobra la mitad más cara (no el promedio).
  const napolitana: ProductCustomizationDto = {
    id: 'product-napolitana',
    name: 'Napolitana',
    description: null,
    imageUrl: null,
    imageThumbUrl: null,
    allowsHalves: true,
    sizes: [
      { id: SIZE_INDIVIDUAL, name: 'Individual', priceCents: 700_000 },
      { id: SIZE_FAMILIAR, name: 'Familiar', priceCents: 1_100_000 },
    ],
    crusts: [
      {
        id: CRUST_TRADICIONAL,
        name: 'Tradicional',
        prices: [
          { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', extraPriceCents: 10_000 },
          { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', extraPriceCents: 25_000 },
        ],
      },
    ],
    ingredients: [],
    modifierGroups: [
      {
        id: 'group-extras',
        name: 'Extras',
        minSelect: 0,
        maxSelect: 3,
        options: [
          {
            id: OPTION_EXTRA_MUZZA,
            name: 'Muzzarella extra',
            prices: [
              { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 },
              { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 150_000 },
            ],
            rules: [],
          },
        ],
      },
    ],
  };

  return [muzzarella, napolitana];
}

describe('estimateUnitPriceCents', () => {
  const catalog = buildCatalog();

  it('pizza entera sin extras: precio base del tamaño + recargo de la masa', () => {
    const item: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }],
    };

    // 500_000 (base muzzarella individual) + 10_000 (masa individual)
    expect(estimateUnitPriceCents(item, catalog)).toBe(510_000);
  });

  it('mitad y mitad cobra el precio de la mitad más cara, no el promedio', () => {
    const item: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        { productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }, // 500_000
        { productId: 'product-napolitana', removedIngredientIds: [], addedOptionIds: [] }, // 700_000
      ],
    };

    // max(500_000, 700_000) + 10_000 de masa = 710_000 (NO el promedio 600_000 + 10_000)
    expect(estimateUnitPriceCents(item, catalog)).toBe(710_000);
  });

  it('los extras de cada mitad se suman por separado (no se promedian)', () => {
    const item: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        { productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] },
        { productId: 'product-napolitana', removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] },
      ],
    };

    // max(500_000, 700_000) + 10_000 masa + 80_000 (mitad 1) + 80_000 (mitad 2)
    expect(estimateUnitPriceCents(item, catalog)).toBe(870_000);
  });

  it('quitar un ingrediente base nunca cambia el precio', () => {
    const withoutRemoval: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }],
    };
    const withRemoval: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [INGREDIENT_MUZZA], addedOptionIds: [] }],
    };

    expect(estimateUnitPriceCents(withRemoval, catalog)).toBe(estimateUnitPriceCents(withoutRemoval, catalog));
  });

  it('el recargo de la masa es el de ese tamaño: la misma masa da totales distintos en Individual y Familiar', () => {
    const individual: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }],
    };
    const familiar: EstimateItem = {
      sizeId: SIZE_FAMILIAR,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }],
    };

    expect(estimateUnitPriceCents(individual, catalog)).toBe(510_000); // 500_000 + 10_000
    expect(estimateUnitPriceCents(familiar, catalog)).toBe(925_000); // 900_000 + 25_000
  });

  it('el precio de un extra es el de ese tamaño', () => {
    const individual: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] }],
    };
    const familiar: EstimateItem = {
      sizeId: SIZE_FAMILIAR,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] }],
    };

    expect(estimateUnitPriceCents(individual, catalog)).toBe(590_000); // 500_000 + 10_000 + 80_000
    expect(estimateUnitPriceCents(familiar, catalog)).toBe(1_075_000); // 900_000 + 25_000 + 150_000
  });
});

describe('estimateUnitPriceCents — casos defensivos (robustez frente al backend)', () => {
  const catalog = buildCatalog();

  it('addedOptionIds undefined en runtime se trata como lista vacía, igual que el backend', () => {
    const withEmptyArray: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }],
    };
    // El tipo exige el array, pero simulamos datos deserializados (p. ej. de
    // un carrito persistido) donde el campo puede faltar en runtime.
    const withUndefined: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        {
          productId: 'product-muzzarella',
          removedIngredientIds: [],
          addedOptionIds: undefined as unknown as string[],
        },
      ],
    };

    expect(() => estimateUnitPriceCents(withUndefined, catalog)).not.toThrow();
    expect(estimateUnitPriceCents(withUndefined, catalog)).toBe(estimateUnitPriceCents(withEmptyArray, catalog));
  });

  it('rechaza un ítem con 3 o más mitades en vez de calcular un precio silencioso', () => {
    const item: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        { productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] },
        { productId: 'product-napolitana', removedIngredientIds: [], addedOptionIds: [] },
        { productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] },
      ],
    };

    expect(() => estimateUnitPriceCents(item, catalog)).toThrow(
      'Cada ítem del pedido debe tener una o dos mitades',
    );
  });
});

describe('estimateLineTotalCents', () => {
  const catalog = buildCatalog();

  it('multiplica el precio unitario por la cantidad', () => {
    const item: EstimateItem = {
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 3,
      halves: [{ productId: 'product-muzzarella', removedIngredientIds: [], addedOptionIds: [] }],
    };

    const unitPriceCents = estimateUnitPriceCents(item, catalog);
    expect(unitPriceCents).toBe(510_000);
    expect(estimateLineTotalCents(item, catalog)).toBe(510_000 * 3);
  });
});
