import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { resetDismissedSuggestionsForTests } from '@/components/cart/cross-sell-sheet';
import type { ProductCustomizationDto, PublicCatalogDto, ResolveZoneResponse } from '@/types/api';

import { server } from './server';

/**
 * Recorrido con el router real, el `_layout` real y el carrito real: nada de
 * `@/store/cart` mockeado. Las pantallas aisladas ya tienen sus tests; esto
 * cubre lo que pasa entre ellas, donde el `Stack` deja montadas las de abajo.
 */
jest.mock('@/lib/theme/typography', () => ({
  ...jest.requireActual('@/lib/theme/typography'),
  useAppFonts: () => [true, null],
}));

// Task 16 (rebanada 2): el recorrido ahora entra a `address.tsx`, que monta
// `OsmMap`, y `OsmMap` monta `react-native-webview` — un módulo nativo que no
// corre bajo Jest (mismo motivo que `test/osm-map.test.tsx`). Se mockea sólo
// el paquete nativo, no `OsmMap`: su HTML y su lógica de mensajes siguen
// siendo los reales, lo único reemplazado es la vista nativa que los aloja.
// `expo-secure-store` y `expo-location` no necesitan mock acá: jest-expo ya
// los mockea de forma genérica (ver `node_modules/jest-expo/.../expoModules.js`),
// y tanto `SessionProvider` como `address.tsx` ya envuelven sus llamadas en
// try/catch para ese caso.
jest.mock('react-native-webview', () => {
  const { View } = require('react-native');
  return {
    WebView: (props: Record<string, unknown>) => <View {...props} />,
  };
});

const url = (path: string) => `${API_BASE_URL}${path}`;

const PIZZA: ProductCustomizationDto = {
  id: 'pizza',
  name: 'Muzzarella',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: true,
  sizes: [
    { id: 'individual', name: 'Individual', priceCents: 450_000 },
    { id: 'familiar', name: 'Familiar', priceCents: 800_000 },
  ],
  crusts: [
    {
      id: 'tradicional',
      name: 'Tradicional',
      prices: [
        { sizeId: 'individual', sizeName: 'Individual', extraPriceCents: 0 },
        { sizeId: 'familiar', sizeName: 'Familiar', extraPriceCents: 0 },
      ],
    },
  ],
  ingredients: [],
  modifierGroups: [],
};

const SODA: ProductCustomizationDto = {
  id: 'soda',
  name: 'Coca-Cola 500ml',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: false,
  sizes: [{ id: 'unica', name: 'Única', priceCents: 150_000 }],
  crusts: [
    { id: 'sin-masa', name: 'Sin masa', prices: [{ sizeId: 'unica', sizeName: 'Única', extraPriceCents: 0 }] },
  ],
  ingredients: [],
  modifierGroups: [],
};

const CATALOG: PublicCatalogDto = {
  categories: [PIZZA, SODA].map((product, index) => ({
    id: `category-${index}`,
    name: index === 0 ? 'Pizzas' : 'Bebidas',
    products: [
      {
        id: product.id,
        name: product.name,
        description: null,
        imageThumbUrl: null,
        allowsHalves: product.allowsHalves,
        fromPriceCents: product.sizes[0].priceCents,
      },
    ],
  })),
  combos: [
    {
      id: 'combo',
      name: 'Combo Familiar',
      priceCents: 980_000,
      items: [{ productName: 'Muzzarella', sizeName: 'Familiar', crustName: 'Tradicional', quantity: 1 }],
    },
  ],
};

// Envío "real" de la dirección (§7.12 del spec) para la pantalla de
// checkout — no está entre las nueve rutas por defecto de `test/handlers.ts`
// (ésas cubren `/addresses`, `/orders`, etc., pero no `/zones/resolve`), así
// que este recorrido necesita agregarla él mismo, igual que ya hacen
// `checkout-payment.test.tsx`/`checkout-quote.test.tsx` para la pantalla sola.
const RESOLVED_ZONE: ResolveZoneResponse = {
  zoneId: 'zone-1',
  name: 'Centro',
  deliveryFeeCents: 50_000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

beforeEach(async () => {
  resetDismissedSuggestionsForTests();
  await AsyncStorage.clear();
  server.use(
    http.get(url('/catalog'), () => HttpResponse.json(CATALOG)),
    http.get(url('/catalog/products/pizza'), () => HttpResponse.json(PIZZA)),
    http.get(url('/catalog/products/soda'), () => HttpResponse.json(SODA)),
    http.get(url('/promotions/active'), () => HttpResponse.json([])),
    http.get(url('/zones'), () =>
      HttpResponse.json([
        { id: 'centro', name: 'Centro', deliveryFeeCents: 160_000, etaMinMinutes: 20, etaMaxMinutes: 35 },
      ]),
    ),
    http.get(url('/store/status'), () =>
      HttpResponse.json({
        open: true,
        acceptingOrders: true,
        minOrderAmountCents: 0,
        closesAt: '23:00',
        opensAt: null,
      }),
    ),
    http.get(url('/zones/resolve'), () => HttpResponse.json(RESOLVED_ZONE)),
  );
});

afterEach(() => {
  jest.useRealTimers();
});

async function openApp() {
  await renderRouter('./app', { initialUrl: '/' });
  // `renderRouter` deja timers falsos; MSW necesita los reales para responder.
  jest.useRealTimers();
}

async function press(testID: string) {
  await fireEvent.press(await screen.findByTestId(testID));
}

describe('recorrido del cliente', () => {
  it('zona, pizza, volver al catálogo, gaseosa: el carrito tiene las dos cosas', async () => {
    await openApp();

    await press('home-choose-zone-button');
    await press('zone-option-centro');
    await press('zone-confirm-button');

    // Inicio quedó montada debajo de Zona: tiene que ver la zona nueva.
    await screen.findByTestId('home-change-zone-button');

    await press('home-menu-button');
    await press('catalog-product-pizza');
    await press('customize-add-to-cart-button');

    await press('catalog-product-soda');
    await waitFor(async () => {
      const stored = JSON.parse((await AsyncStorage.getItem('pizzeria-app/cart')) ?? '{}');
      expect(stored.zoneId).toBe('centro');
      expect(stored.items?.map((i: { halves: { productId: string }[] }) => i.halves[0].productId)).toEqual([
        'pizza',
        'soda',
      ]);
    });

    await press('cart-bar');
    expect(await screen.findByTestId('cart-item-0')).toBeOnTheScreen();
    expect(screen.getByTestId('cart-item-1')).toBeOnTheScreen();
  });

  it('agregar una pizza lo confirma y sugiere una bebida; aceptarla la suma de un toque y no encadena otra', async () => {
    await openApp();
    await press('home-menu-button');
    expect(await screen.findByTestId('cart-bar-count')).toHaveTextContent('Vacío');

    await press('catalog-product-pizza');
    await press('customize-add-to-cart-button');

    expect(await screen.findByTestId('cart-bar-confirmation')).toHaveTextContent('Agregaste Muzzarella al carrito.');
    expect(screen.getByTestId('cart-bar-count')).toHaveTextContent('1 producto');

    await press('cross-sell-sheet-add');
    await waitFor(() => expect(screen.getByTestId('cart-bar-count')).toHaveTextContent('2 productos'));
    expect(screen.getByTestId('cart-bar-confirmation')).toHaveTextContent('Agregaste Coca-Cola 500ml al carrito.');
    expect(screen.queryByTestId('cross-sell-sheet')).not.toBeOnTheScreen();

    await press('cart-bar');
    expect(await screen.findByTestId('cart-item-1-description')).toHaveTextContent('Coca-Cola 500ml');
  });

  it('una "bebida" que en realidad necesita personalización no se sugiere', async () => {
    server.use(
      http.get(url('/catalog/products/soda'), () =>
        HttpResponse.json({ ...SODA, sizes: [...SODA.sizes, { id: 'litro', name: 'Litro', priceCents: 250_000 }] }),
      ),
    );
    await openApp();
    await press('home-menu-button');
    await press('catalog-product-pizza');
    await press('customize-add-to-cart-button');

    await screen.findByTestId('cart-bar-confirmation');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByTestId('cross-sell-sheet')).not.toBeOnTheScreen();
  });

  it('un combo se agrega desde su tarjeta y aparece en el carrito', async () => {
    await openApp();
    await press('home-menu-button');
    await press('catalog-combo-combo-add');
    await press('cart-bar');

    expect(await screen.findByTestId('cart-combo-combo-description')).toHaveTextContent('1x Combo Familiar');
  });
});

/**
 * Task 16 (rebanada 2, identidad y checkout): el recorrido completo, de punta
 * a punta — catálogo → carrito → login (camino de desarrollo, Task 5/§7.9) →
 * dirección (Task 8) → checkout → pago en efectivo (Task 14) → pedido
 * recibido (Task 15). Cada tramo ya tiene su propio test aislado; esto cubre
 * lo que pasa EN LAS COSTURAS entre pantallas —sesión y carrito reales,
 * `Stack` real— que un test aislado no puede ver.
 *
 * El camino de Mercado Pago (más allá de pagar en efectivo) y el login real
 * de Google quedan fuera de este archivo a propósito — están cubiertos por
 * `login-screen.test.tsx` y `checkout-payment.test.tsx`, y el design doc
 * (§7.14) documenta por qué no hay credenciales para probarlos de punta a
 * punta todavía.
 */
describe('recorrido completo del checkout', () => {
  test('del carrito al pedido recibido, pagando en efectivo', async () => {
    await openApp();

    await press('home-choose-zone-button');
    await press('zone-option-centro');
    await press('zone-confirm-button');
    await screen.findByTestId('home-change-zone-button');

    await press('home-menu-button');
    await press('catalog-product-pizza');
    await press('customize-add-to-cart-button');

    await press('cart-bar');
    // Sin sesión: el checkout manda a login antes que a la dirección.
    await press('checkout-button');

    await press('login-dev-path-button');
    await fireEvent.changeText(await screen.findByTestId('dev-token-input'), 'jwt-de-prueba');
    await press('dev-login-button');

    // Dirección nueva: el pin por defecto (centro de San Juan) alcanza, no
    // hace falta moverlo para este recorrido.
    await fireEvent.changeText(await screen.findByTestId('address-label-input'), 'Casa');
    await fireEvent.changeText(await screen.findByTestId('address-formatted-input'), 'Av. Siempre Viva 742');
    await press('address-continue-button');

    // Checkout: efectivo es el método por defecto, no hace falta tocar nada más.
    await screen.findByTestId('checkout-total');
    await press('checkout-confirm');

    expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
  });

  test('el carrito sobrevive al login', async () => {
    await openApp();

    await press('home-choose-zone-button');
    await press('zone-option-centro');
    await press('zone-confirm-button');
    await screen.findByTestId('home-change-zone-button');

    await press('home-menu-button');
    await press('catalog-product-pizza');
    await press('customize-add-to-cart-button');

    await press('cart-bar');
    await press('cart-item-0-increase');

    // Dos unidades ANTES de loguearse.
    await waitFor(async () => {
      const stored = JSON.parse((await AsyncStorage.getItem('pizzeria-app/cart')) ?? '{}');
      expect(stored.items?.[0]?.quantity).toBe(2);
    });
    expect(screen.getByTestId('cart-item-0-quantity')).toHaveTextContent('2');

    await press('checkout-button');
    await press('login-dev-path-button');
    await fireEvent.changeText(await screen.findByTestId('dev-token-input'), 'jwt-de-prueba');
    await press('dev-login-button');

    // Ya logueado, en la dirección: dos unidades DESPUÉS de loguearse — el
    // login nunca tocó el carrito, ni en memoria ni en lo persistido.
    await screen.findByTestId('address-continue-button');
    const stored = JSON.parse((await AsyncStorage.getItem('pizzeria-app/cart')) ?? '{}');
    expect(stored.items?.[0]?.quantity).toBe(2);
  });
});
