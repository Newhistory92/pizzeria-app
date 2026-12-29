import { estimateOrder } from '@/lib/pricing/order';
import type { EstimateInput } from '@/lib/pricing/order';
import type { EstimateItem } from '@/lib/pricing/item';
import type { ActivePromotionDto, ProductCustomizationDto, PublicComboDto } from '@/types/api';

const SIZE_INDIVIDUAL = 'size-individual';
const CRUST_TRADICIONAL = 'crust-tradicional';
const PRODUCT_MUZZARELLA = 'product-muzzarella';

/**
 * Catálogo mínimo: un producto, un tamaño, una masa sin recargo. Alcanza
 * para fijar el subtotal de los ítems sin que la aritmética de Task 8 (ya
 * cubierta en pricing-item.test.ts) interfiera en los números de este test.
 */
function buildCatalog(): ProductCustomizationDto[] {
  return [
    {
      id: PRODUCT_MUZZARELLA,
      name: 'Muzzarella',
      description: null,
      imageUrl: null,
      imageThumbUrl: null,
      allowsHalves: true,
      sizes: [{ id: SIZE_INDIVIDUAL, name: 'Individual', priceCents: 1_000_00 }],
      crusts: [
        {
          id: CRUST_TRADICIONAL,
          name: 'Tradicional',
          prices: [{ sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', extraPriceCents: 0 }],
        },
      ],
      ingredients: [],
      modifierGroups: [],
    },
  ];
}

function buildItem(): EstimateItem {
  return {
    sizeId: SIZE_INDIVIDUAL,
    crustId: CRUST_TRADICIONAL,
    quantity: 1,
    halves: [{ productId: PRODUCT_MUZZARELLA, removedIngredientIds: [], addedOptionIds: [] }],
  };
}

function buildCombo(priceCents: number): PublicComboDto {
  return {
    id: 'combo-1',
    name: 'Combo Familiar',
    priceCents,
    items: [],
  };
}

function buildPromotion(overrides: Partial<ActivePromotionDto> & { id: string; name: string }): ActivePromotionDto {
  return {
    discountPercent: null,
    discountAmountCents: null,
    maxDiscountAmountCents: null,
    discountType: 'fixed',
    imageUrl: null,
    imageThumbUrl: null,
    productId: null,
    ...overrides,
  };
}

describe('estimateOrder', () => {
  it('sin promociones: total = subtotal + envío', () => {
    const input: EstimateInput = {
      items: [buildItem()],
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 50_00,
      promotions: [],
    };

    const estimate = estimateOrder(input);

    expect(estimate.subtotalCents).toBe(1_000_00);
    expect(estimate.deliveryFeeCents).toBe(50_00);
    expect(estimate.discountCents).toBe(0);
    expect(estimate.discountLabel).toBeNull();
    expect(estimate.totalCents).toBe(1_000_00 + 50_00);
  });

  it('free_delivery vigente: el envío del estimado queda en 0 y gana su label', () => {
    const input: EstimateInput = {
      items: [buildItem()],
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 50_00,
      promotions: [
        buildPromotion({ id: 'promo-1', name: 'Envío gratis', discountType: 'free_delivery' }),
      ],
    };

    const estimate = estimateOrder(input);

    expect(estimate.deliveryFeeCents).toBe(0);
    expect(estimate.discountCents).toBe(50_00);
    expect(estimate.discountLabel).toBe('Envío gratis');
    expect(estimate.totalCents).toBe(1_000_00);
  });

  it('free_delivery no tiene mínimo: aplica aunque el subtotal sea bajo', () => {
    const input: EstimateInput = {
      items: [],
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 30_00,
      promotions: [
        buildPromotion({ id: 'promo-1', name: 'Envío gratis', discountType: 'free_delivery' }),
      ],
    };

    const estimate = estimateOrder(input);

    expect(estimate.subtotalCents).toBe(0);
    expect(estimate.deliveryFeeCents).toBe(0);
    expect(estimate.discountCents).toBe(30_00);
    expect(estimate.totalCents).toBe(0);
  });

  it('percent del 20% sobre un subtotal con un combo: el combo no entra en la base', () => {
    const input: EstimateInput = {
      items: [buildItem()], // subtotal sin combos: 1_000_00
      comboIds: ['combo-1'],
      catalog: buildCatalog(),
      combos: [buildCombo(500_00)],
      deliveryFeeCents: 0,
      promotions: [
        buildPromotion({
          id: 'promo-1',
          name: '20% off',
          discountType: 'percent',
          discountPercent: 20,
        }),
      ],
    };

    const estimate = estimateOrder(input);

    // subtotal completo = 1_000_00 (item) + 500_00 (combo) = 1_500_00
    expect(estimate.subtotalCents).toBe(1_500_00);
    // base del percent es SOLO el subtotal sin combos: floor(1_000_00 * 20 / 100) = 200_00
    expect(estimate.discountCents).toBe(200_00);
    expect(estimate.discountLabel).toBe('20% off');
    expect(estimate.totalCents).toBe(1_500_00 - 200_00);
  });

  it('percent con tope: el descuento se corta en maxDiscountAmountCents', () => {
    const input: EstimateInput = {
      items: [buildItem()], // subtotal sin combos: 1_000_00
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 0,
      promotions: [
        buildPromotion({
          id: 'promo-1',
          name: '50% off con tope',
          discountType: 'percent',
          discountPercent: 50,
          maxDiscountAmountCents: 100_00,
        }),
      ],
    };

    const estimate = estimateOrder(input);

    // floor(1_000_00 * 50 / 100) = 500_00, pero el tope lo corta en 100_00
    expect(estimate.discountCents).toBe(100_00);
    expect(estimate.totalCents).toBe(1_000_00 - 100_00);
  });

  it('fixed mayor que el subtotal sin combos: se topea ahí, el total nunca queda negativo', () => {
    const input: EstimateInput = {
      items: [buildItem()], // subtotal sin combos: 1_000_00
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 20_00,
      promotions: [
        buildPromotion({
          id: 'promo-1',
          name: 'Descuento fijo grande',
          discountType: 'fixed',
          discountAmountCents: 5_000_00,
        }),
      ],
    };

    const estimate = estimateOrder(input);

    expect(estimate.discountCents).toBe(1_000_00);
    expect(estimate.totalCents).toBe(20_00);
    expect(estimate.totalCents).toBeGreaterThanOrEqual(0);
  });

  it('dos promociones vigentes: gana la de monto más alto y su label', () => {
    const input: EstimateInput = {
      items: [buildItem()], // subtotal sin combos: 1_000_00
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 0,
      promotions: [
        buildPromotion({
          id: 'promo-1',
          name: '10% off',
          discountType: 'percent',
          discountPercent: 10, // 100_00
        }),
        buildPromotion({
          id: 'promo-2',
          name: 'Fijo 300',
          discountType: 'fixed',
          discountAmountCents: 300_00,
        }),
      ],
    };

    const estimate = estimateOrder(input);

    expect(estimate.discountCents).toBe(300_00);
    expect(estimate.discountLabel).toBe('Fijo 300');
    expect(estimate.totalCents).toBe(1_000_00 - 300_00);
  });

  it('empate de monto entre free_delivery y fixed: gana la de nombre ascendente', () => {
    // deliveryFeeCents = 400_00 y discountAmountCents = 400_00: montos
    // EXACTAMENTE iguales, pero de tipos distintos (uno recae en el envío,
    // el otro en el subtotal) — el caso que de verdad importa, no uno
    // cosmético. "Envío gratis" < "Fijo 400" alfabéticamente, así que debe
    // ganar la de envío gratis.
    const inputEnvioGana: EstimateInput = {
      items: [buildItem()], // subtotal sin combos: 1_000_00
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 400_00,
      promotions: [
        buildPromotion({ id: 'promo-fixed', name: 'Fijo 400', discountType: 'fixed', discountAmountCents: 400_00 }),
        buildPromotion({ id: 'promo-envio', name: 'Envío gratis', discountType: 'free_delivery' }),
      ],
    };

    const estimateEnvioGana = estimateOrder(inputEnvioGana);

    expect(estimateEnvioGana.discountLabel).toBe('Envío gratis');
    expect(estimateEnvioGana.deliveryFeeCents).toBe(0); // el descuento recayó en el envío, no en el subtotal
    expect(estimateEnvioGana.discountCents).toBe(400_00);
    expect(estimateEnvioGana.totalCents).toBe(1_000_00);

    // Mismo empate, pero con nombres invertidos: ahora "Fijo 400" es
    // alfabéticamente anterior a "Zona gratis", así que gana el fixed — y
    // el descuento recae en el subtotal, no en el envío.
    const inputFixedGana: EstimateInput = {
      items: [buildItem()],
      comboIds: [],
      catalog: buildCatalog(),
      combos: [],
      deliveryFeeCents: 400_00,
      promotions: [
        buildPromotion({ id: 'promo-envio', name: 'Zona gratis', discountType: 'free_delivery' }),
        buildPromotion({ id: 'promo-fixed', name: 'Fijo 400', discountType: 'fixed', discountAmountCents: 400_00 }),
      ],
    };

    const estimateFixedGana = estimateOrder(inputFixedGana);

    expect(estimateFixedGana.discountLabel).toBe('Fijo 400');
    expect(estimateFixedGana.deliveryFeeCents).toBe(400_00); // no ganó el free_delivery: el envío se cobra entero
    expect(estimateFixedGana.discountCents).toBe(400_00);
    expect(estimateFixedGana.totalCents).toBe(1_000_00 + 400_00 - 400_00);
  });

  it('carrito con un combo: el subtotal usa priceCents del combo', () => {
    const input: EstimateInput = {
      items: [],
      comboIds: ['combo-1'],
      catalog: buildCatalog(),
      combos: [buildCombo(750_00)],
      deliveryFeeCents: 0,
      promotions: [],
    };

    const estimate = estimateOrder(input);

    expect(estimate.subtotalCents).toBe(750_00);
    expect(estimate.totalCents).toBe(750_00);
  });
});
