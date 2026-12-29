import { act, fireEvent, render, screen } from '@testing-library/react-native';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

// eslint-disable-next-line import/first
import { PromoBannerCarousel } from '@/components/promotions/promo-banner-carousel';
// eslint-disable-next-line import/first
import type { ActivePromotionDto } from '@/types/api';

const PERCENT_CON_FOTO: ActivePromotionDto = {
  id: 'promo-20-off',
  name: '20% off en combos',
  discountType: 'percent',
  discountPercent: 20,
  discountAmountCents: null,
  maxDiscountAmountCents: null,
  imageUrl: 'https://cdn.test/promo-20-off.webp',
  imageThumbUrl: 'https://cdn.test/promo-20-off-thumb.webp',
};

const ENVIO_GRATIS_CON_FOTO: ActivePromotionDto = {
  id: 'promo-envio-gratis',
  name: 'Envío gratis los lunes',
  discountType: 'free_delivery',
  discountPercent: null,
  discountAmountCents: null,
  maxDiscountAmountCents: null,
  imageUrl: 'https://cdn.test/promo-envio-gratis.webp',
  imageThumbUrl: 'https://cdn.test/promo-envio-gratis-thumb.webp',
};

const SIN_FOTO: ActivePromotionDto = {
  id: 'promo-sin-foto',
  name: 'Promo vieja sin foto cargada',
  discountType: 'fixed',
  discountPercent: null,
  discountAmountCents: 50000,
  maxDiscountAmountCents: null,
  imageUrl: null,
  imageThumbUrl: null,
};

describe('PromoBannerCarousel', () => {
  afterEach(() => {
    mockPush.mockClear();
  });

  it('sin ninguna promoción con foto, no dibuja nada', async () => {
    const { toJSON } = await render(<PromoBannerCarousel promotions={[SIN_FOTO]} />);
    expect(toJSON()).toBeNull();
  });

  it('dibuja un banner por promoción con foto, ignorando las que no tienen', async () => {
    await render(<PromoBannerCarousel promotions={[PERCENT_CON_FOTO, SIN_FOTO, ENVIO_GRATIS_CON_FOTO]} />);
    expect(screen.getByTestId('promo-banner-promo-20-off-image')).toBeOnTheScreen();
    expect(screen.getByTestId('promo-banner-promo-envio-gratis-image')).toBeOnTheScreen();
    expect(screen.queryByTestId('promo-banner-promo-sin-foto-image')).toBeNull();
  });

  it('al tocar un banner, navega al catálogo', async () => {
    await render(<PromoBannerCarousel promotions={[PERCENT_CON_FOTO]} />);
    fireEvent.press(screen.getByTestId('promo-banner-promo-20-off'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/catalog');
  });

  it('con una sola promoción con foto, no muestra indicadores de página', async () => {
    await render(<PromoBannerCarousel promotions={[PERCENT_CON_FOTO]} />);
    expect(screen.queryByTestId('promo-banners-dots')).toBeNull();
  });

  it('con más de una, muestra un indicador por banner y avanza solo con el tiempo', async () => {
    jest.useFakeTimers();
    await render(<PromoBannerCarousel promotions={[PERCENT_CON_FOTO, ENVIO_GRATIS_CON_FOTO]} />);

    const dots = screen.getAllByTestId(/promo-banners-dot-/);
    expect(dots).toHaveLength(2);
    expect(dots[0].props.accessibilityState?.selected).toBe(true);
    expect(dots[1].props.accessibilityState?.selected).toBe(false);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(4000);
    });
    expect(screen.getByTestId('promo-banners-dot-1').props.accessibilityState?.selected).toBe(true);
    expect(screen.getByTestId('promo-banners-dot-0').props.accessibilityState?.selected).toBe(false);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(4000);
    });
    expect(screen.getByTestId('promo-banners-dot-0').props.accessibilityState?.selected).toBe(true);

    jest.useRealTimers();
  });
});
