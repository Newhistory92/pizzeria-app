import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { couponRejectionText } from '@/lib/checkout/coupon-reasons';
import type { Cart, CartItem } from '@/store/cart';
import type {
  AddressDto,
  CouponRejectionReason,
  OrderQuoteDto,
  QuoteOrderBody,
  ResolveZoneResponse,
} from '@/types/api';

import { server } from './server';

/**
 * Task 12 de la rebanada 2 (identidad y checkout): cupones y sellos.
 *
 * `couponRejectionText` se prueba sola (sin pantalla de por medio); la
 * integración con `CheckoutScreen` sigue el mismo patrón que
 * `checkout-quote.test.tsx` (Task 11): MSW intercepta `/orders/quote` y
 * responde distinto según el `couponCode` del body.
 */

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockSearchParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useLocalSearchParams: () => mockSearchParams,
}));

// Hallazgo I2 de la revisión final — ver el mismo mock en
// `checkout-payment.test.tsx`.
jest.mock('@/store/session', () => ({
  useSession: () => ({
    user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
    isHydrated: true,
    signIn: jest.fn(),
    signOut: jest.fn(),
  }),
}));

// Importado después del jest.mock de arriba.
// eslint-disable-next-line import/first
import CheckoutScreen from '@/app/(customer)/checkout';
// eslint-disable-next-line import/first
import { CartProvider } from '@/store/cart';

const CART_STORAGE_KEY = 'pizzeria-app/cart';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const DELIVERY_FEE_CENTS = 160000;

const ADDRESS: AddressDto = {
  id: 'addr-1',
  label: 'Casa',
  lat: -34.6,
  lng: -58.4,
  formattedAddress: 'Av. Siempre Viva 742',
  referenceNote: null,
  deliveryZoneId: 'zone-1',
  deliveryFeeCents: DELIVERY_FEE_CENTS,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const RESOLVED_ZONE: ResolveZoneResponse = {
  zoneId: 'zone-1',
  name: 'Centro',
  deliveryFeeCents: DELIVERY_FEE_CENTS,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const BASE_QUOTE: OrderQuoteDto = {
  subtotalCents: 600000,
  deliveryFeeCents: DELIVERY_FEE_CENTS,
  discounts: [],
  discountTotalCents: 0,
  totalCents: 760000,
  couponRejectionReason: null,
  quoteToken: 'quote-token-base',
  // Bien lejos del umbral de "por vencer" — no dispara una recotización
  // automática durante el test.
  quoteExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
};

const ACCEPTED_QUOTE: OrderQuoteDto = {
  ...BASE_QUOTE,
  discounts: [{ origin: 'coupon', labelSnapshot: 'Cupón DESC10 -10%', amountCents: 60000 }],
  discountTotalCents: 60000,
  totalCents: 700000,
  couponRejectionReason: null,
  quoteToken: 'quote-token-accepted',
};

const REJECTED_QUOTE: OrderQuoteDto = {
  ...BASE_QUOTE,
  couponRejectionReason: 'expired',
  totalCents: 750000,
  quoteToken: 'quote-token-rejected',
};

const ITEM: CartItem = {
  sizeId: 'size-1',
  crustId: 'crust-1',
  quantity: 1,
  halves: [{ productId: 'product-1', removedIngredientIds: [], addedOptionIds: [] }],
};

function buildCart(): Cart {
  return { items: [ITEM], comboIds: [], zoneId: 'zone-1' };
}

async function seedCart(cart: Cart) {
  await AsyncStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
}

beforeEach(async () => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockSearchParams = { addressId: ADDRESS.id };
  await AsyncStorage.clear();
  await seedCart(buildCart());

  server.use(
    http.get(url('/addresses'), () => HttpResponse.json([ADDRESS])),
    http.get(url('/zones/resolve'), () => HttpResponse.json(RESOLVED_ZONE)),
    // Hallazgo I1 — ver el mismo handler en `checkout-payment.test.tsx`.
    http.get(url('/zones'), () =>
      HttpResponse.json([{ id: 'zone-1', name: 'Centro', deliveryFeeCents: DELIVERY_FEE_CENTS, etaMinMinutes: 20, etaMaxMinutes: 35 }]),
    ),
    http.post(url('/orders/quote'), async ({ request }) => {
      const body = (await request.json()) as QuoteOrderBody;
      if (body.couponCode === 'DESC10') {
        return HttpResponse.json(ACCEPTED_QUOTE);
      }
      if (body.couponCode === 'VENCIDO') {
        return HttpResponse.json(REJECTED_QUOTE);
      }
      return HttpResponse.json(BASE_QUOTE);
    }),
  );
});

describe('couponRejectionText', () => {
  const TODOS: CouponRejectionReason[] = [
    'not_found',
    'inactive',
    'not_yet_valid',
    'expired',
    'min_order_not_met',
    'usage_limit_total_reached',
    'usage_limit_per_user_reached',
    'no_discount',
  ];

  test.each(TODOS)('el motivo %s tiene su propio texto', (reason) => {
    const text = couponRejectionText(reason);
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/no se pudo aplicar/i);
  });

  test('los ocho textos son distintos entre sí', () => {
    expect(new Set(TODOS.map(couponRejectionText)).size).toBe(8);
  });
});

describe('CheckoutScreen — cupón', () => {
  test('un cupón aceptado aparece en el desglose', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.changeText(screen.getByTestId('coupon-field-input'), 'DESC10');
    await fireEvent.press(screen.getByTestId('coupon-field-apply'));

    expect(await screen.findByText('Cupón DESC10 -10%')).toBeOnTheScreen();
    expect(screen.getByTestId('checkout-total')).toHaveTextContent('$7.000');
  });

  test('un cupón rechazado muestra su motivo y el total sin el cupón', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.changeText(screen.getByTestId('coupon-field-input'), 'VENCIDO');
    await fireEvent.press(screen.getByTestId('coupon-field-apply'));

    expect(await screen.findByText(/ese cupón ya venció/i)).toBeOnTheScreen();
    expect(screen.getByTestId('checkout-total')).toHaveTextContent('$7.500');
  });
});
