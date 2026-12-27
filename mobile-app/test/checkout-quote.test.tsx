import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { Cart, CartItem } from '@/store/cart';
import type { AddressDto, OrderQuoteDto, QuoteOrderBody, ResolveZoneResponse } from '@/types/api';

import { recordRequest, requestsTo } from './request-log';
import { server } from './server';

/**
 * Task 11 de la rebanada 2 (identidad y checkout): cotización firmada y
 * pantalla de confirmación (§7.12 del spec).
 *
 * El "visto" (lo que el cliente vio en la pantalla de dirección) y el
 * "real" (el envío EN VIVO de la zona, vía `resolveZone`) nunca coinciden a
 * propósito en estos tests — así se prueba que el tope de absorción (Task 9)
 * se aplica con los valores correctos, no con dos copias del mismo número.
 */

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockSearchParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useLocalSearchParams: () => mockSearchParams,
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

// "Visto" por el cliente en la pantalla de dirección (Task 8).
const SEEN_DELIVERY_FEE_CENTS = 160000;
// "Real" en vivo de la zona, vía `resolveZone` — distinto a propósito del
// visto, para ejercitar el tope de absorción (Task 9: diferencia de 30000,
// dentro del tope de 50000, así que el local la absorbe entera).
const REAL_DELIVERY_FEE_CENTS = 190000;

const ADDRESS: AddressDto = {
  id: 'addr-1',
  label: 'Casa',
  lat: -34.6,
  lng: -58.4,
  formattedAddress: 'Av. Siempre Viva 742',
  referenceNote: null,
  deliveryZoneId: 'zone-1',
  deliveryFeeCents: SEEN_DELIVERY_FEE_CENTS,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const RESOLVED_ZONE: ResolveZoneResponse = {
  zoneId: 'zone-1',
  name: 'Centro',
  deliveryFeeCents: REAL_DELIVERY_FEE_CENTS,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

// subtotal (572000) + envío (160000) - descuento (100000) = 632000 = $6.320.
// El envío que el backend termina cobrando (160000) coincide con lo que el
// local absorbió entero (ver arriba) — así el aviso de "te mantenemos el
// envío" y el total del servidor se prueban con el mismo número.
const QUOTE: OrderQuoteDto = {
  subtotalCents: 572000,
  deliveryFeeCents: 160000,
  discounts: [{ origin: 'promotion', labelSnapshot: 'Verano 20%', amountCents: 100000 }],
  discountTotalCents: 100000,
  totalCents: 632000,
  couponRejectionReason: null,
  quoteToken: 'quote-token-1',
  // Bien lejos del umbral de "por vencer" — no se dispara una recotización
  // automática durante el test.
  quoteExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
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

function quoteCalls() {
  return requestsTo('/orders/quote');
}

async function quoteBody(): Promise<QuoteOrderBody> {
  const calls = quoteCalls();
  const last = calls[calls.length - 1];
  if (!last) {
    throw new Error('No se interceptó ningún /orders/quote todavía');
  }
  return last.json() as Promise<QuoteOrderBody>;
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
    http.post(url('/orders/quote'), async ({ request }) => {
      recordRequest(request);
      return HttpResponse.json(QUOTE);
    }),
  );
});

describe('CheckoutScreen — cotización', () => {
  test('muestra el total del servidor con su desglose, no el estimado del cliente', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(await screen.findByTestId('checkout-total')).toHaveTextContent('$6.320');
    expect(screen.getByText('Verano 20%')).toBeOnTheScreen();
  });

  test('vuelve a cotizar cuando cambia la huella del intento', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    await screen.findByTestId('checkout-total');
    expect(quoteCalls()).toHaveLength(1);

    // Cambiar de método de pago cambia la huella del intento (Task 10) y
    // tiene que disparar una segunda llamada a /orders/quote.
    await fireEvent.press(screen.getByTestId('checkout-payment-mercadopago'));

    await waitFor(() => expect(quoteCalls()).toHaveLength(2));
  });

  test('cuando el local absorbe envío, lo dice', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(await screen.findByText(/te mantenemos el envío/i)).toBeOnTheScreen();
  });

  test('manda el envío que vio el cliente, con el tope aplicado', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    await screen.findByTestId('checkout-total');
    expect((await quoteBody()).quotedDeliveryFeeCents).toBe(160000);
  });
});
