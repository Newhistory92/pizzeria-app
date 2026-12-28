import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { Cart, CartItem } from '@/store/cart';
import type { AddressDto, LoyaltyBalanceDto, OrderQuoteDto, QuoteOrderBody, ResolveZoneResponse } from '@/types/api';

import { server } from './server';

/**
 * Task 12 de la rebanada 2 (identidad y checkout): cupones y sellos — parte
 * de sellos. Mismo patrón que `checkout-coupon.test.tsx`: MSW intercepta
 * `/orders/quote` y acá además se guarda cada body recibido, para verificar
 * que elegir un premio dispara una recotización con `loyaltyRewardId`.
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

const QUOTE: OrderQuoteDto = {
  subtotalCents: 600000,
  deliveryFeeCents: DELIVERY_FEE_CENTS,
  discounts: [],
  discountTotalCents: 0,
  totalCents: 760000,
  couponRejectionReason: null,
  quoteToken: 'quote-token-1',
  // Bien lejos del umbral de "por vencer" — no dispara una recotización
  // automática durante el test.
  quoteExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
};

// Un premio alcanza (5 sellos pedidos, cliente tiene 7) y otro no (10
// pedidos, le faltan 3) — ejercita las dos ramas de `<LoyaltySection>`.
const BALANCE: LoyaltyBalanceDto = {
  stamps: 7,
  rewards: [
    {
      id: 'reward-1',
      name: 'Porción de postre',
      description: 'Canjeable a partir de 5 sellos',
      stampsRequired: 5,
      affordable: true,
    },
    {
      id: 'reward-2',
      name: 'Pizza grande gratis',
      description: 'Canjeable a partir de 10 sellos',
      stampsRequired: 10,
      affordable: false,
    },
  ],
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

let quoteBodies: QuoteOrderBody[] = [];

function lastQuoteBody(): QuoteOrderBody {
  const last = quoteBodies[quoteBodies.length - 1];
  if (!last) {
    throw new Error('No se interceptó ningún /orders/quote todavía');
  }
  return last;
}

beforeEach(async () => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockSearchParams = { addressId: ADDRESS.id };
  quoteBodies = [];
  await AsyncStorage.clear();
  await seedCart(buildCart());

  server.use(
    http.get(url('/addresses'), () => HttpResponse.json([ADDRESS])),
    http.get(url('/zones/resolve'), () => HttpResponse.json(RESOLVED_ZONE)),
    // Hallazgo I1 — ver el mismo handler en `checkout-payment.test.tsx`.
    http.get(url('/zones'), () =>
      HttpResponse.json([{ id: 'zone-1', name: 'Centro', deliveryFeeCents: DELIVERY_FEE_CENTS, etaMinMinutes: 20, etaMaxMinutes: 35 }]),
    ),
    http.get(url('/loyalty/me'), () => HttpResponse.json(BALANCE)),
    http.post(url('/orders/quote'), async ({ request }) => {
      const body = (await request.json()) as QuoteOrderBody;
      quoteBodies.push(body);
      return HttpResponse.json(QUOTE);
    }),
  );
});

describe('CheckoutScreen — sellos', () => {
  test('un premio alcanzable se puede elegir y vuelve a cotizar con él', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    fireEvent.press(await screen.findByText('Porción de postre'));

    await waitFor(() => expect(lastQuoteBody().loyaltyRewardId).toBe('reward-1'));
  });

  test('un premio que no alcanza se muestra apagado y dice cuántos sellos faltan', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(await screen.findByText(/te faltan 3/i)).toBeOnTheScreen();
  });

  test('hallazgo I6: tocar de nuevo un premio ya elegido lo deselecciona', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    const reward = await screen.findByText('Porción de postre');
    fireEvent.press(reward);
    await waitFor(() => expect(lastQuoteBody().loyaltyRewardId).toBe('reward-1'));

    // Antes de este hallazgo, `onSelect` siempre volvía a elegir el mismo
    // premio — no había forma de sacarlo sin cambiar a otro.
    fireEvent.press(screen.getByText('Porción de postre'));
    await waitFor(() => expect(lastQuoteBody().loyaltyRewardId).toBeUndefined());
  });
});
