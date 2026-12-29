import { promoBadge } from '@/lib/promotions/banner-copy';
import type { ActivePromotionDto } from '@/types/api';

const BASE: ActivePromotionDto = {
  id: 'promo-1',
  name: '20% off en combos',
  discountType: 'percent',
  discountPercent: 20,
  discountAmountCents: null,
  maxDiscountAmountCents: null,
  imageUrl: null,
  imageThumbUrl: null,
  productId: null,
};

describe('promoBadge', () => {
  it('percent: "N% OFF"', () => {
    expect(promoBadge({ ...BASE, discountType: 'percent', discountPercent: 20 })).toBe('20% OFF');
  });

  it('fixed: el monto formateado es-AR seguido de "OFF"', () => {
    expect(
      promoBadge({ ...BASE, discountType: 'fixed', discountPercent: null, discountAmountCents: 150000 }),
    ).toBe('$1.500 OFF');
  });

  it('free_delivery: "ENVÍO GRATIS"', () => {
    expect(
      promoBadge({ ...BASE, discountType: 'free_delivery', discountPercent: null, discountAmountCents: null }),
    ).toBe('ENVÍO GRATIS');
  });
});
