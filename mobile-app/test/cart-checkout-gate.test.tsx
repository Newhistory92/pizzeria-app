import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { Cart, CartItem } from '@/store/cart';
import type { ProductCustomizationDto, PublicCatalogDto, PublicZoneDto, StoreStatusResponse } from '@/types/api';

import { server } from './server';

/**
 * Task 6 de la rebanada 2 (identidad y checkout): la puerta del checkout en
 * el carrito (§7.11 del spec). El corte va acá, antes del login, porque es
 * el primer lugar donde la app ya tiene el estado del local y el subtotal.
 *
 * `useStoreStatus()` (`hooks/use-store-status.ts`) existe, pero es el hook
 * de la pantalla de inicio (Task 12), con su propio ciclo de carga
 * independiente. Esta pantalla ya tiene un único `useEffect` que pide todo
 * lo que necesita con un `Promise.all` — sumamos `api.storeStatus()` A ESE
 * `Promise.all` en vez de montar un segundo hook con su propio
 * loading/error, que obligaría a esta pantalla a cruzar dos estados de
 * carga independientes para mostrar una sola botonera.
 */

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const mockUseSession = jest.fn();
jest.mock('@/store/session', () => ({
  useSession: () => mockUseSession(),
}));

// Importados después de los jest.mock de arriba.
// eslint-disable-next-line import/first
import CartScreen from '@/app/(customer)/cart';
// eslint-disable-next-line import/first
import { CartProvider } from '@/store/cart';

const CART_STORAGE_KEY = 'pizzeria-app/cart';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

// Un único tamaño/masa sin costo extra: el subtotal de una línea es
// exactamente `priceCents * quantity`, sin que haya que sumarle nada más —
// así el test del mínimo no depende de ningún otro cálculo de `estimateOrder`.
const SIZE_UNICA = 'size-unica';
const CRUST_SIN_MASA = 'crust-sin-masa';

const PRODUCT: ProductCustomizationDto = {
  id: 'product-pizza',
  name: 'Muzzarella',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: true,
  sizes: [{ id: SIZE_UNICA, name: 'Única', priceCents: 900_000 }],
  crusts: [
    {
      id: CRUST_SIN_MASA,
      name: 'Sin masa',
      prices: [{ sizeId: SIZE_UNICA, sizeName: 'Única', extraPriceCents: 0 }],
    },
  ],
  ingredients: [],
  modifierGroups: [],
};

const ZONE_CENTRO: PublicZoneDto = {
  id: 'zone-centro',
  name: 'Centro',
  deliveryFeeCents: 50_000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const OPEN_ABOVE_MINIMUM: StoreStatusResponse = {
  open: true,
  acceptingOrders: true,
  minOrderAmountCents: 100_000,
  closesAt: '23:00',
  opensAt: null,
};

// Cierra con el local cerrado Y pausado Y con el subtotal por debajo del
// mínimo a la vez — así se prueba que el motivo de "cerrado" gana por sobre
// los otros dos, no sólo que se muestre cuando es el único que aplica.
const CLOSED_PAUSED_BELOW_MINIMUM: StoreStatusResponse = {
  open: false,
  acceptingOrders: false,
  minOrderAmountCents: 10_000_000,
  closesAt: null,
  opensAt: '19:00',
};

const PAUSED_STATUS: StoreStatusResponse = {
  open: true,
  acceptingOrders: false,
  minOrderAmountCents: 100_000,
  closesAt: '23:00',
  opensAt: null,
};

// Subtotal de una unidad de `PRODUCT` = 900_000. Mínimo 1_010_000 ⇒ faltan
// exactamente 110_000 centavos = $1.100.
const BELOW_MINIMUM_STATUS: StoreStatusResponse = {
  open: true,
  acceptingOrders: true,
  minOrderAmountCents: 1_010_000,
  closesAt: '23:00',
  opensAt: null,
};

function pizzaItem(): CartItem {
  return {
    sizeId: SIZE_UNICA,
    crustId: CRUST_SIN_MASA,
    quantity: 1,
    halves: [{ productId: PRODUCT.id, removedIngredientIds: [], addedOptionIds: [] }],
  };
}

function buildCart(items: CartItem[]): Cart {
  return { items, comboIds: [], zoneId: ZONE_CENTRO.id };
}

function buildCatalog(): PublicCatalogDto {
  return {
    categories: [
      {
        id: 'category-pizzas',
        name: 'Pizzas',
        products: [
          {
            id: PRODUCT.id,
            name: PRODUCT.name,
            description: null,
            imageThumbUrl: null,
            allowsHalves: true,
            fromPriceCents: 900_000,
          },
        ],
      },
    ],
    combos: [],
  };
}

async function seedCart(cart: Cart) {
  await AsyncStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
}

function mockStoreStatus(status: StoreStatusResponse) {
  server.use(http.get(url('/store/status'), () => HttpResponse.json(status)));
}

beforeEach(async () => {
  mockPush.mockClear();
  mockUseSession.mockReset().mockReturnValue({ user: null });
  await AsyncStorage.clear();
  server.use(
    http.get(url('/catalog'), () => HttpResponse.json(buildCatalog())),
    http.get(url(`/catalog/products/${PRODUCT.id}`), () => HttpResponse.json(PRODUCT)),
    http.get(url('/promotions/active'), () => HttpResponse.json([])),
    http.get(url('/zones'), () => HttpResponse.json([ZONE_CENTRO])),
  );
  mockStoreStatus(OPEN_ABOVE_MINIMUM);
});

describe('la puerta del checkout en el carrito', () => {
  test('con el local cerrado no se puede entrar al checkout y dice cuándo abre, aunque también esté pausado y bajo el mínimo', async () => {
    mockStoreStatus(CLOSED_PAUSED_BELOW_MINIMUM);
    await seedCart(buildCart([pizzaItem()]));

    await render(<CartScreen />, { wrapper: CartProvider });

    const button = await screen.findByTestId('checkout-button');
    expect(button).toBeDisabled();
    expect(screen.getByText(/abre a las 19:00/i)).toBeOnTheScreen();
    // Ni el motivo de pausa ni el de mínimo deben mostrarse a la vez.
    expect(screen.queryByText(/no.*tomando pedidos/i)).toBeNull();
    expect(screen.queryByText(/pedido mínimo/i)).toBeNull();
  });

  test('en pausa (local abierto, pero sin tomar pedidos) dice que no se están tomando pedidos', async () => {
    mockStoreStatus(PAUSED_STATUS);
    await seedCart(buildCart([pizzaItem()]));

    await render(<CartScreen />, { wrapper: CartProvider });

    const button = await screen.findByTestId('checkout-button');
    expect(button).toBeDisabled();
    expect(screen.getByText(/no.*tomando pedidos/i)).toBeOnTheScreen();
  });

  test('por debajo del mínimo dice cuánto falta, comparado contra el subtotal (no el total con envío)', async () => {
    mockStoreStatus(BELOW_MINIMUM_STATUS);
    await seedCart(buildCart([pizzaItem()]));

    await render(<CartScreen />, { wrapper: CartProvider });

    const button = await screen.findByTestId('checkout-button');
    expect(button).toBeDisabled();
    expect(screen.getByText(/te faltan \$1\.100 para el pedido mínimo/i)).toBeOnTheScreen();
  });

  test('abierto y por encima del mínimo, sin sesión, va al login', async () => {
    mockUseSession.mockReturnValue({ user: null });
    await seedCart(buildCart([pizzaItem()]));

    await render(<CartScreen />, { wrapper: CartProvider });

    const button = await screen.findByTestId('checkout-button');
    expect(button).not.toBeDisabled();

    fireEvent.press(button);
    expect(mockPush).toHaveBeenCalledWith('/(customer)/login');
  });

  test('abierto y por encima del mínimo, con sesión abierta, va directo a la dirección', async () => {
    mockUseSession.mockReturnValue({ user: { id: 'user-1', name: 'Cliente de prueba', email: 'cliente@example.com' } });
    await seedCart(buildCart([pizzaItem()]));

    await render(<CartScreen />, { wrapper: CartProvider });

    const button = await screen.findByTestId('checkout-button');
    expect(button).not.toBeDisabled();

    fireEvent.press(button);
    expect(mockPush).toHaveBeenCalledWith('/(customer)/address');
  });
});
