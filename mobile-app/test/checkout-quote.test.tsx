import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { QUOTE_EXPIRING_SOON_MS, useQuote } from '@/hooks/use-quote';
import type { CheckoutAttemptInput } from '@/lib/checkout/attempt';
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

// Hallazgo I2 de la revisión final: ver el mismo mock en
// `checkout-payment.test.tsx` — `checkout.tsx` ahora necesita `useSession()`.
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
    // Hallazgo I1 de la revisión final: el "visto" ya no sale de
    // `AddressDto.deliveryFeeCents` (ésa la calcula el backend EN VIVO, no es
    // ninguna foto vieja — ver `addresses.controller.ts`) sino de
    // `cart.zoneId` resuelto contra `api.zones()`. Esta zona es a propósito
    // la única fuente de SEEN_DELIVERY_FEE_CENTS en todo este archivo.
    http.get(url('/zones'), () =>
      HttpResponse.json([
        { id: 'zone-1', name: 'Centro', deliveryFeeCents: SEEN_DELIVERY_FEE_CENTS, etaMinMinutes: 20, etaMaxMinutes: 35 },
      ]),
    ),
    http.post(url('/orders/quote'), async ({ request }) => {
      recordRequest(request);
      return HttpResponse.json(QUOTE);
    }),
  );
});

describe('CheckoutScreen — cotización', () => {
  test('muestra la animación de carga mientras llega la cotización', async () => {
    let resolveQuote!: () => void;
    server.use(
      http.post(
        url('/orders/quote'),
        () =>
          new Promise((resolve) => {
            resolveQuote = () => resolve(HttpResponse.json(QUOTE));
          }),
      ),
    );

    const { getByTestId } = await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(getByTestId('checkout-quote-loading')).toBeOnTheScreen();

    resolveQuote();
    await screen.findByTestId('checkout-total');
    expect(screen.queryByTestId('checkout-quote-loading')).toBeNull();
  });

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

  test('hallazgo nit de la revisión del PR #27: una recotización fallida no deja el total viejo visible junto al error', async () => {
    // Antes de este hallazgo, el `catch` de `useQuote` sólo seteaba `error` y
    // dejaba `quote` con su último valor exitoso — el total viejo (sin el
    // cupón que acaba de fallar en re-cotizarse) seguía mostrándose debajo
    // del cartel de error, como si fuera el vigente.
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(await screen.findByTestId('checkout-total')).toBeOnTheScreen();

    server.use(http.post(url('/orders/quote'), () => HttpResponse.json({ message: 'Error interno' }, { status: 500 })));

    // Cambiar de método de pago dispara una recotización (ver el test de
    // arriba); esta vez la respuesta falla.
    await fireEvent.press(screen.getByTestId('checkout-payment-mercadopago'));

    expect(await screen.findByTestId('checkout-quote-error')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkout-total')).toBeNull();
  });

  test('hallazgo I1: con dos zonas de tarifa distinta, el tope de absorción entra en juego de verdad', async () => {
    // Antes de este hallazgo, `useQuote` anclaba el "visto" a
    // `AddressDto.deliveryFeeCents` — que el backend calcula EN VIVO contra
    // la MISMA zona que `resolveZone` (ver `addresses.controller.ts`), así
    // que "visto" y "real" terminaban siendo casi siempre el mismo número y
    // el tope nunca se ejercitaba de verdad. Este test usa DOS zonas con
    // tarifa distinta (SEEN_DELIVERY_FEE_CENTS=160000, vía `/zones`, contra
    // REAL_DELIVERY_FEE_CENTS=190000, vía `/zones/resolve`) y confirma tanto
    // que el cliente paga el total más bajo (el del servidor, que ya aplicó
    // el tope) como que el aviso de "te mantenemos el envío" queda visible.
    await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(await screen.findByTestId('checkout-total')).toHaveTextContent('$6.320');
    expect(screen.getByText(/te mantenemos el envío/i)).toBeOnTheScreen();
    expect((await quoteBody()).quotedDeliveryFeeCents).toBe(160000);
  });
});

describe('CheckoutScreen — hallazgo I4 de la revisión final (sin salida ante una dirección inválida)', () => {
  test('un 404 al resolver la zona manda de vuelta a elegir otra dirección', async () => {
    server.use(http.get(url('/zones/resolve'), () => HttpResponse.json({ message: 'No se encontró' }, { status: 404 })));

    await render(<CheckoutScreen />, { wrapper: CartProvider });

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(customer)/address?invalidAddress=1'));
  });

  test('un error de red/servidor al calcular el envío ofrece reintentar, no deja sin salida', async () => {
    let shouldFail = true;
    server.use(
      http.get(url('/zones/resolve'), () => {
        if (shouldFail) {
          return HttpResponse.json({ message: 'Error interno' }, { status: 500 });
        }
        return HttpResponse.json(RESOLVED_ZONE);
      }),
    );

    await render(<CheckoutScreen />, { wrapper: CartProvider });

    expect(await screen.findByTestId('checkout-zone-error')).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();

    shouldFail = false;
    await fireEvent.press(screen.getByTestId('checkout-zone-retry-button'));

    expect(await screen.findByTestId('checkout-total')).toBeOnTheScreen();
  });
});

describe('useQuote — recotización por vencimiento', () => {
  // Mockeamos `api.addresses`/`api.quoteOrder` directo acá (en vez de MSW):
  // el chequeo de vencimiento corre bajo fake timers, y hacer avanzar el
  // reloj simulado mientras una petición real de red está en vuelo es
  // frágil (la resolución de la petición no depende de los timers de Jest,
  // así que puede quedar esperando una vuelta de reloj que nunca llega).
  // Mockeando el módulo `api` la resolución es una promesa pura, sin red de
  // por medio — compatible con fake timers sin ninguna vuelta extra.
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('recotiza sola cuando la cotización vigente está por vencer, sin que el cliente haga nada', async () => {
    const now = Date.now();

    // 100s de vida: afuera del margen de "por vencer" (QUOTE_EXPIRING_SOON_MS,
    // 90s) apenas llega, adentro una vez que avanza el reloj más abajo.
    const FAR_QUOTE: OrderQuoteDto = {
      ...QUOTE,
      quoteToken: 'quote-token-far',
      quoteExpiresAt: new Date(now + 100_000).toISOString(),
    };
    const RENEWED_QUOTE: OrderQuoteDto = {
      ...QUOTE,
      quoteToken: 'quote-token-renewed',
      quoteExpiresAt: new Date(now + 10 * 60_000).toISOString(),
    };

    // Hallazgo I1: el hook ya no llama a `api.addresses()` para el "visto"
    // (ver el handler de `/zones` de arriba) — acá se mockea `api.zones()`
    // directo, igual razón que `api.quoteOrder` abajo (fake timers + red
    // real no se llevan bien).
    jest.spyOn(api, 'zones').mockResolvedValue([
      { id: 'zone-1', name: 'Centro', deliveryFeeCents: SEEN_DELIVERY_FEE_CENTS, etaMinMinutes: 20, etaMaxMinutes: 35 },
    ]);
    const quoteOrderSpy = jest
      .spyOn(api, 'quoteOrder')
      .mockResolvedValueOnce(FAR_QUOTE)
      .mockResolvedValueOnce(RENEWED_QUOTE);

    const input: CheckoutAttemptInput = {
      cart: buildCart(),
      addressId: ADDRESS.id,
      couponCode: null,
      loyaltyRewardId: null,
      paymentMethod: 'cash',
    };

    const { result } = await renderHook(() => useQuote(input, REAL_DELIVERY_FEE_CENTS));

    // Deja resolver el fetch inicial (promesas puras, sin timers de por medio).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.quote?.quoteToken).toBe('quote-token-far');
    expect(quoteOrderSpy).toHaveBeenCalledTimes(1);

    // Avanza lo suficiente para que a la cotización vigente le falte menos
    // que el margen de "por vencer" (100s de vida − margen + 10s de sobra),
    // y deja resolver la recotización que eso dispara.
    await act(async () => {
      jest.advanceTimersByTime(100_000 - QUOTE_EXPIRING_SOON_MS + 10_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.quote?.quoteToken).toBe('quote-token-renewed');
    expect(quoteOrderSpy).toHaveBeenCalledTimes(2);
  });
});
