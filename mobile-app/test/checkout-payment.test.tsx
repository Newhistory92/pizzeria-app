import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { Cart, CartItem } from '@/store/cart';
import type { AddressDto, CreateOrderBody, OrderQuoteDto, ResolveZoneResponse } from '@/types/api';

import { recordRequest, requestsTo } from './request-log';
import { server } from './server';

/**
 * Task 14 de la rebanada 2 (identidad y checkout): pago y confirmación — el
 * paso que realmente crea el pedido (§7.12 del spec). Mismo patrón de MSW que
 * `checkout-quote.test.tsx`/`checkout-coupon.test.tsx`, pero acá además se
 * intercepta `POST /orders` para ejercitar éxito en efectivo, éxito con
 * Mercado Pago (que abre `checkoutUrl` en el navegador del sistema) y los dos
 * errores con mensaje propio (502 de Mercado Pago, 409 de local cerrado).
 */

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockSearchParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useLocalSearchParams: () => mockSearchParams,
}));

const mockOpenAuthSessionAsync = jest.fn().mockResolvedValue({ type: 'dismiss' });
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: (...args: unknown[]) => mockOpenAuthSessionAsync(...args),
}));

// Hallazgo I2 de la revisión final: `checkout.tsx` ahora llama a
// `useSession()` (vía `useRedirectOnSignOut`) — sin este mock, cualquier
// test de este archivo tira "useSession() necesita un <SessionProvider>".
// Sesión siempre presente e hidratada acá: el 401-mid-checkout en sí se
// prueba en `session.test.tsx`/el hook dedicado, no en cada archivo de
// checkout.
jest.mock('@/store/session', () => ({
  useSession: () => ({
    user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
    isHydrated: true,
    signIn: jest.fn(),
    signOut: jest.fn(),
  }),
}));

// Importados después de los jest.mock de arriba.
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

// subtotal (572000) + envío (160000) - descuento (100000) = 632000 = $6.320.
// El test de vuelto paga con un billete de $10.000 ($1.000.000 en centavos),
// así que el vuelto esperado es 1.000.000 - 632.000 = 368.000 = $3.680.
const QUOTE: OrderQuoteDto = {
  subtotalCents: 572000,
  deliveryFeeCents: DELIVERY_FEE_CENTS,
  discounts: [{ origin: 'promotion', labelSnapshot: 'Verano 20%', amountCents: 100000 }],
  discountTotalCents: 100000,
  totalCents: 632000,
  couponRejectionReason: null,
  quoteToken: 'quote-token-1',
  // Bien lejos del umbral de "por vencer" — no dispara una recotización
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
  // Con un combo además del ítem — para que el test de "sin adaptador"
  // ejercite `comboIds` con algo adentro, no sólo un array vacío que pasaría
  // aunque alguien lo reemplazara por `undefined`.
  return { items: [ITEM], comboIds: ['combo-1'], zoneId: 'zone-1' };
}

async function seedCart(cart: Cart) {
  await AsyncStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
}

function createCalls() {
  return requestsTo('/orders');
}

function quoteCalls() {
  return requestsTo('/orders/quote');
}

async function createBody(): Promise<CreateOrderBody> {
  const calls = createCalls();
  const last = calls[calls.length - 1];
  if (!last) {
    throw new Error('No se interceptó ningún POST /orders todavía');
  }
  return last.json() as Promise<CreateOrderBody>;
}

/** Pedido devuelto por defecto — Mercado Pago agrega `checkoutUrl`, efectivo no. */
function respondToOrder(body: CreateOrderBody) {
  return HttpResponse.json({
    id: 'ord-1',
    orderNumber: 1043,
    status: 'pending_acceptance',
    paymentMethod: body.paymentMethod,
    paymentStatus: body.paymentMethod === 'cash' ? 'pending' : 'pending',
    subtotalCents: QUOTE.subtotalCents,
    deliveryFeeCents: QUOTE.deliveryFeeCents,
    discountTotalCents: QUOTE.discountTotalCents,
    totalCents: QUOTE.totalCents,
    etaMinMinutes: 20,
    etaMaxMinutes: 35,
    address: { formattedAddress: ADDRESS.formattedAddress, referenceNote: null },
    discounts: QUOTE.discounts,
    createdAt: new Date().toISOString(),
    ...(body.paymentMethod === 'mercadopago' ? { checkoutUrl: 'https://mp/checkout/ord-1' } : {}),
  });
}

beforeEach(async () => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockOpenAuthSessionAsync.mockClear();
  mockSearchParams = { addressId: ADDRESS.id };
  await AsyncStorage.clear();
  await seedCart(buildCart());

  server.use(
    http.get(url('/addresses'), () => HttpResponse.json([ADDRESS])),
    http.get(url('/zones/resolve'), () => HttpResponse.json(RESOLVED_ZONE)),
    // Hallazgo I1 de la revisión final: `useQuote` ahora resuelve el "visto"
    // contra `cart.zoneId` ('zone-1', ver `buildCart`) + `api.zones()`, no
    // más contra `AddressDto.deliveryFeeCents` — mismo envío que el resto de
    // este archivo (cero absorción, a propósito: no es lo que este archivo
    // está probando).
    http.get(url('/zones'), () =>
      HttpResponse.json([{ id: 'zone-1', name: 'Centro', deliveryFeeCents: DELIVERY_FEE_CENTS, etaMinMinutes: 20, etaMaxMinutes: 35 }]),
    ),
    http.post(url('/orders/quote'), async ({ request }) => {
      recordRequest(request);
      return HttpResponse.json(QUOTE);
    }),
    http.post(url('/orders'), async ({ request }) => {
      recordRequest(request);
      const body = (await request.clone().json()) as CreateOrderBody;
      return respondToOrder(body);
    }),
  );
});

describe('CheckoutScreen — pago y confirmación', () => {
  test('en efectivo crea el pedido, vacía el carrito y va al pedido', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-confirm'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(customer)/order/ord-1'));
    expect((await createBody()).paymentMethod).toBe('cash');

    // El carrito quedó vacío (Task 13, `useCart().checkout()`), no sólo se
    // navegó — si `checkout()` nunca se llamara, esto seguiría con el ítem.
    const rawCart = await AsyncStorage.getItem(CART_STORAGE_KEY);
    expect(JSON.parse(rawCart ?? '{}').items).toEqual([]);
  });

  test('muestra el vuelto antes de confirmar', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.changeText(screen.getByTestId('cash-change-input'), '10000');

    expect(screen.getByText(/tu vuelto: \$3\.680/i)).toBeOnTheScreen();
    // Todavía no se confirmó nada.
    expect(createCalls()).toHaveLength(0);
  });

  test('los ítems del carrito viajan tal cual, sin adaptador', async () => {
    // §7.2 del spec: CartItem ya es PriceItemInput. Si alguien agrega una
    // traducción en el medio, este test la detecta.
    const cart = buildCart();

    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-confirm'));
    await waitFor(() => expect(createCalls()).toHaveLength(1));

    const body = await createBody();
    expect(body.items).toEqual(cart.items);
    expect(body.comboIds).toEqual(cart.comboIds);
  });

  test('tocar dos veces Confirmar crea un solo pedido', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    const boton = screen.getByTestId('checkout-confirm');
    await fireEvent.press(boton);
    await fireEvent.press(boton);

    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(createCalls()).toHaveLength(1);
  });

  test('con Mercado Pago abre el checkoutUrl en el navegador del sistema', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-payment-mercadopago'));
    // Cambiar de método recotiza (Task 11) — esperar a que la nueva
    // cotización llegue antes de confirmar, para no confirmar con la
    // cotización vieja (de efectivo) todavía en pantalla.
    await waitFor(() => expect(quoteCalls()).toHaveLength(2));

    await fireEvent.press(screen.getByTestId('checkout-confirm'));

    await waitFor(() =>
      expect(mockOpenAuthSessionAsync).toHaveBeenCalledWith('https://mp/checkout/ord-1', 'pizzeria://orders/ord-1'),
    );
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(customer)/order/ord-1'));
  });

  test('el 502 de Mercado Pago sin credenciales se explica, no rompe', async () => {
    server.use(
      http.post(url('/orders'), () => HttpResponse.json({ message: 'Mercado Pago no disponible' }, { status: 502 })),
    );

    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-confirm'));

    expect(await screen.findByText(/el pago con mercado pago no está disponible/i)).toBeOnTheScreen();
    // El cliente puede cambiar a efectivo y reintentar — el botón de
    // confirmar tiene que seguir habilitado, no quedar trabado.
    expect(screen.getByTestId('checkout-confirm')).toBeEnabled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('si el local cerró mientras tanto, el 409 muestra el mensaje tal cual lo manda el backend', async () => {
    // Review Focus 3 + hallazgo I10 de la revisión final: antes, CUALQUIER
    // 409 mostraba el mismo texto fijo ("El local acaba de cerrar"), aunque
    // el backend distingue local cerrado / en pausa / sellos insuficientes
    // con mensajes propios. Ahora se muestra `err.message` tal cual — en
    // este caso, literalmente "Local cerrado".
    server.use(http.post(url('/orders'), () => HttpResponse.json({ message: 'Local cerrado' }, { status: 409 })));

    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-confirm'));

    expect(await screen.findByText(/^local cerrado$/i)).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('un 400 de mínimo de compra muestra el mensaje propio del backend, no uno genérico', async () => {
    // Hallazgo I10: el 400 por mínimo de compra también caía antes en el
    // mensaje genérico ("No pudimos crear tu pedido…").
    server.use(
      http.post(url('/orders'), () =>
        HttpResponse.json({ message: 'El pedido no alcanza el mínimo de compra' }, { status: 400 }),
      ),
    );

    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-confirm'));

    expect(await screen.findByText(/el pedido no alcanza el mínimo de compra/i)).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test('hallazgo C1: pagar en efectivo sin escribir el vuelto crea el pedido sin mandar cashChangeForCents', async () => {
    // Antes, el estado arrancaba en `0` y SIEMPRE se mandaba — el backend
    // real rechaza cualquier `cashChangeForCents` menor al total, y `0` lo
    // es siempre. Acá el mock de `/orders` de este archivo (`respondToOrder`)
    // no valida nada — lo que se prueba es que, sin tocar el campo, el body
    // NO INCLUYE la propiedad en absoluto.
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    await fireEvent.press(screen.getByTestId('checkout-confirm'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(customer)/order/ord-1'));
    expect(await createBody()).not.toHaveProperty('cashChangeForCents');
  });

  test('hallazgo C1: un monto que no alcanza para el total deshabilita Confirmar', async () => {
    await render(<CheckoutScreen />, { wrapper: CartProvider });
    await screen.findByTestId('checkout-total');

    // El total de esta pantalla es $6.320 (QUOTE.totalCents = 632000) — $100 no alcanza.
    await fireEvent.changeText(screen.getByTestId('cash-change-input'), '100');

    expect(screen.getByTestId('checkout-cash-not-enough')).toBeOnTheScreen();
    expect(screen.getByTestId('checkout-confirm')).toBeDisabled();
    expect(createCalls()).toHaveLength(0);
  });
});
