import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';
import { Pressable } from 'react-native';

import { API_BASE_URL } from '@/lib/api/client';
import { formatPriceARS } from '@/components/ui/price';
import { describeLine } from '@/lib/cart/describe';
import { oneTapItem } from '@/lib/catalog/needs-customization';
import type { Cart, CartItem } from '@/store/cart';
import type {
  ActivePromotionDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicZoneDto,
  StoreStatusResponse,
} from '@/types/api';

import { server } from './server';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

// Esta pantalla (Task 6) ahora también consume `useSession()` para decidir el
// destino de la puerta del checkout — ver `cart-checkout-gate.test.tsx`, que
// cubre esa lógica. Estos tests no ejercitan sesión, así que se mockea fijo
// sin sesión, mismo patrón que `expo-router` arriba.
jest.mock('@/store/session', () => ({
  useSession: () => ({ user: null }),
}));

// No mockeamos `@/store/cart`: estos tests usan el `useCart()` real (Task
// 10) contra el `AsyncStorage` ya mockeado globalmente (ver `jest.config.js`)
// — así se ejercitan juntos la hidratación, `reconcile` y los setters reales,
// en vez de un doble que repetiría a mano su lógica.
// eslint-disable-next-line import/first
import CartScreen from '@/app/(customer)/cart';
// eslint-disable-next-line import/first
import { CartProvider, useCart } from '@/store/cart';

const CART_STORAGE_KEY = 'pizzeria-app/cart';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const SIZE_INDIVIDUAL = 'size-individual';
const SIZE_FAMILIAR = 'size-familiar';
const CRUST_TRADICIONAL = 'crust-tradicional';
const CRUST_FINA = 'crust-fina';
const INGREDIENT_CEBOLLA = 'ingredient-cebolla';
const OPTION_MUZZARELLA = 'option-muzzarella';

const PIZZA: ProductCustomizationDto = {
  id: 'product-pizza',
  name: 'Muzzarella',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: true,
  sizes: [
    { id: SIZE_INDIVIDUAL, name: 'Individual', priceCents: 500_000 },
    { id: SIZE_FAMILIAR, name: 'Familiar', priceCents: 900_000 },
  ],
  crusts: [
    {
      id: CRUST_TRADICIONAL,
      name: 'Tradicional',
      prices: [
        { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', extraPriceCents: 10_000 },
        { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', extraPriceCents: 25_000 },
      ],
    },
    {
      id: CRUST_FINA,
      name: 'Fina',
      prices: [
        { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', extraPriceCents: 0 },
        { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', extraPriceCents: 0 },
      ],
    },
  ],
  ingredients: [
    {
      id: INGREDIENT_CEBOLLA,
      name: 'Cebolla',
      perSize: [
        { sizeId: SIZE_INDIVIDUAL, removable: true },
        { sizeId: SIZE_FAMILIAR, removable: true },
      ],
    },
  ],
  modifierGroups: [
    {
      id: 'group-extras',
      name: 'Extras',
      minSelect: 0,
      maxSelect: 3,
      options: [
        {
          id: OPTION_MUZZARELLA,
          name: 'Muzzarella',
          prices: [
            { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 },
            { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 120_000 },
          ],
          rules: [],
        },
      ],
    },
  ],
};

const NAPOLITANA: ProductCustomizationDto = {
  ...PIZZA,
  id: 'product-napolitana',
  name: 'Napolitana',
  ingredients: [],
  modifierGroups: [],
};

const SODA: ProductCustomizationDto = {
  id: 'product-soda',
  name: 'Coca-Cola 500ml',
  description: null,
  imageUrl: null,
  imageThumbUrl: null,
  allowsHalves: false,
  sizes: [{ id: 'size-unica', name: 'Única', priceCents: 150_000 }],
  crusts: [
    {
      id: 'crust-sin-masa',
      name: 'Sin masa',
      prices: [{ sizeId: 'size-unica', sizeName: 'Única', extraPriceCents: 0 }],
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

const PROMO_10_OFF: ActivePromotionDto = {
  id: 'promo-10-off',
  name: '10% OFF',
  discountType: 'percent',
  discountPercent: 10,
  discountAmountCents: null,
  maxDiscountAmountCents: null,
  imageUrl: null,
  imageThumbUrl: null,
  productId: null,
};

const PROMO_FREE_DELIVERY: ActivePromotionDto = {
  id: 'promo-free-delivery',
  name: 'Envío gratis de diciembre',
  discountType: 'free_delivery',
  discountPercent: null,
  discountAmountCents: null,
  maxDiscountAmountCents: null,
  imageUrl: null,
  imageThumbUrl: null,
  productId: null,
};

function buildCatalog(): PublicCatalogDto {
  return {
    categories: [
      {
        id: 'category-pizzas',
        name: 'Pizzas',
        products: [
          {
            id: PIZZA.id,
            name: PIZZA.name,
            description: null,
            imageThumbUrl: null,
            allowsHalves: true,
            fromPriceCents: 500_000,
          },
        ],
      },
    ],
    combos: [],
  };
}

function pizzaItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    sizeId: SIZE_FAMILIAR,
    crustId: CRUST_TRADICIONAL,
    quantity: 1,
    halves: [{ productId: PIZZA.id, removedIngredientIds: [], addedOptionIds: [] }],
    ...overrides,
  };
}

function buildCart(items: CartItem[], zoneId: string | null = ZONE_CENTRO.id): Cart {
  return { items, comboIds: [], zoneId };
}

async function seedCart(cart: Cart) {
  await AsyncStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
}

function mockCatalog(catalog: PublicCatalogDto = buildCatalog()) {
  server.use(http.get(url('/catalog'), () => HttpResponse.json(catalog)));
}

function mockProduct(id: string, detail: ProductCustomizationDto) {
  server.use(http.get(url(`/catalog/products/${id}`), () => HttpResponse.json(detail)));
}

function mockProductNotFound(id: string) {
  server.use(
    http.get(url(`/catalog/products/${id}`), () =>
      HttpResponse.json({ statusCode: 404, message: 'No encontrado' }, { status: 404 }),
    ),
  );
}

function mockPromotions(promotions: ActivePromotionDto[] = []) {
  server.use(http.get(url('/promotions/active'), () => HttpResponse.json(promotions)));
}

function mockZones(zones: PublicZoneDto[] = [ZONE_CENTRO]) {
  server.use(http.get(url('/zones'), () => HttpResponse.json(zones)));
}

// Abierto, tomando pedidos y sin mínimo: estos tests no ejercitan la puerta
// del checkout (eso lo cubre `cart-checkout-gate.test.tsx`), así que el
// estado del local se deja neutro, sin bloquear nada.
const OPEN_NO_MINIMUM: StoreStatusResponse = {
  open: true,
  acceptingOrders: true,
  minOrderAmountCents: 0,
  closesAt: '23:00',
  opensAt: null,
};

function mockStoreStatus(status: StoreStatusResponse = OPEN_NO_MINIMUM) {
  server.use(http.get(url('/store/status'), () => HttpResponse.json(status)));
}

beforeEach(async () => {
  mockPush.mockClear();
  await AsyncStorage.clear();
  mockCatalog();
  mockProduct(PIZZA.id, PIZZA);
  mockPromotions();
  mockZones();
  mockStoreStatus();
});

describe('describeLine', () => {
  it('una pizza con más de un tamaño y más de una masa muestra tamaño · masa · ingredientes quitados · extras agregados', () => {
    const item = pizzaItem({
      halves: [{ productId: PIZZA.id, removedIngredientIds: [INGREDIENT_CEBOLLA], addedOptionIds: [OPTION_MUZZARELLA] }],
    });

    expect(describeLine(item, [PIZZA])).toBe(
      'Muzzarella · Familiar · Tradicional · sin cebolla · muzzarella extra',
    );
  });

  it('una gaseosa (un solo tamaño, una sola masa, sin extras) se describe solo con su nombre', () => {
    const item: CartItem = {
      sizeId: 'size-unica',
      crustId: 'crust-sin-masa',
      quantity: 1,
      halves: [{ productId: SODA.id, removedIngredientIds: [], addedOptionIds: [] }],
    };

    expect(describeLine(item, [SODA])).toBe(SODA.name);
  });

  it('una mitad y mitad nombra los dos productos', () => {
    const item: CartItem = {
      sizeId: SIZE_FAMILIAR,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        { productId: PIZZA.id, removedIngredientIds: [], addedOptionIds: [] },
        { productId: NAPOLITANA.id, removedIngredientIds: [], addedOptionIds: [] },
      ],
    };

    expect(describeLine(item, [PIZZA, NAPOLITANA])).toBe('Muzzarella / Napolitana · Familiar · Tradicional');
  });

  it('en una mitad y mitad, cada cambio dice de qué mitad es', () => {
    const item: CartItem = {
      sizeId: SIZE_FAMILIAR,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        { productId: PIZZA.id, removedIngredientIds: [INGREDIENT_CEBOLLA], addedOptionIds: [] },
        { productId: NAPOLITANA.id, removedIngredientIds: [], addedOptionIds: [] },
      ],
    };

    expect(describeLine(item, [PIZZA, NAPOLITANA])).toBe(
      'Muzzarella / Napolitana · Familiar · Tradicional · sin cebolla (Muzzarella)',
    );
  });

  it('una opción que ya se llama "… extra" (como en la semilla) no repite la palabra', () => {
    const [group] = PIZZA.modifierGroups;
    const product = {
      ...PIZZA,
      modifierGroups: [{ ...group, options: [{ ...group.options[0], name: 'Muzzarella extra' }] }],
    };
    const item = pizzaItem({
      halves: [{ productId: PIZZA.id, removedIngredientIds: [], addedOptionIds: [OPTION_MUZZARELLA] }],
    });

    expect(describeLine(item, [product])).toBe('Muzzarella · Familiar · Tradicional · muzzarella extra');
  });

  it('omite la masa si para ese tamaño hay una sola, igual que el selector', () => {
    const product = {
      ...PIZZA,
      crusts: PIZZA.crusts.map((crust) =>
        crust.id === CRUST_FINA
          ? { ...crust, prices: crust.prices.filter((price) => price.sizeId !== SIZE_FAMILIAR) }
          : crust,
      ),
    };

    expect(describeLine(pizzaItem(), [product])).toBe('Muzzarella · Familiar');
  });
});

describe('CartScreen', () => {
  it('carrito vacío: estado vacío, sin desglose', async () => {
    await seedCart(buildCart([]));

    const { findByTestId, queryByTestId } = await render(<CartScreen />, { wrapper: CartProvider });

    await findByTestId('cart-empty-state');
    expect(queryByTestId('cart-breakdown')).not.toBeOnTheScreen();
  });

  it('el desglose muestra subtotal, envío y total, y el total está rotulado como estimado', async () => {
    await seedCart(buildCart([pizzaItem()]));

    const { findByTestId, getByTestId, getByText } = await render(<CartScreen />, { wrapper: CartProvider });

    await findByTestId('cart-breakdown');

    // Familiar (900_000) + masa tradicional en Familiar (25_000) = 925_000.
    expect(getByTestId('cart-subtotal')).toHaveTextContent(formatPriceARS(925_000));
    // Envío de la zona vigente.
    expect(getByTestId('cart-delivery-fee')).toHaveTextContent(formatPriceARS(50_000));
    // Total = subtotal + envío, sin descuento.
    expect(getByTestId('cart-total')).toHaveTextContent(formatPriceARS(975_000));
    expect(getByText('Total estimado')).toBeOnTheScreen();
  });

  it('cambiar la cantidad de una línea actualiza el total', async () => {
    await seedCart(buildCart([pizzaItem()]));

    const { findByTestId, getByTestId, getByText } = await render(<CartScreen />, { wrapper: CartProvider });

    await findByTestId('cart-breakdown');
    expect(getByText(formatPriceARS(975_000))).toBeOnTheScreen();

    fireEvent.press(getByTestId('cart-item-0-increase'));

    await waitFor(() => expect(getByTestId('cart-item-0-quantity')).toHaveTextContent('2'));
    // Subtotal x2 (1_850_000) + envío (50_000) = 1_900_000.
    await waitFor(() => expect(getByText(formatPriceARS(1_900_000))).toBeOnTheScreen());
  });

  it('con una promo vigente, el descuento aparece con su nombre', async () => {
    mockPromotions([PROMO_10_OFF]);
    await seedCart(buildCart([pizzaItem()]));

    const { findByTestId, getByTestId, getByText } = await render(<CartScreen />, { wrapper: CartProvider });

    await findByTestId('cart-breakdown');

    // 10% de 925_000 = 92_500.
    const discountRow = getByTestId('cart-discount');
    expect(discountRow).toHaveTextContent(formatPriceARS(-92_500));
    expect(getByText(PROMO_10_OFF.name)).toBeOnTheScreen();
    // Total = 925_000 + 50_000 - 92_500 = 882_500.
    expect(getByText(formatPriceARS(882_500))).toBeOnTheScreen();
  });

  it('con una promo de envío gratis vigente, el envío se muestra "Gratis" con el nombre de la promo y no hay una fila de descuento aparte', async () => {
    mockPromotions([PROMO_FREE_DELIVERY]);
    await seedCart(buildCart([pizzaItem()]));

    const { findByTestId, getByTestId, queryByTestId } = await render(<CartScreen />, { wrapper: CartProvider });

    await findByTestId('cart-breakdown');

    // `estimateOrder` (Task 9) ya deja `deliveryFeeCents` en 0 y mete el
    // descuento ganador adentro — acá no debería aparecer una fila de
    // "Descuento" aparte (sobraría, el desglose no cerraría a simple vista).
    expect(queryByTestId('cart-discount')).not.toBeOnTheScreen();

    expect(getByTestId('cart-delivery-fee')).toHaveTextContent(`Gratis (${PROMO_FREE_DELIVERY.name})`);

    // El desglose cierra: Subtotal (925_000) + Envío mostrado (0, "Gratis")
    // = Total.
    expect(getByTestId('cart-subtotal')).toHaveTextContent(formatPriceARS(925_000));
    expect(getByTestId('cart-total')).toHaveTextContent(formatPriceARS(925_000));
  });

  it('al entrar con un carrito cuyo catálogo cambió, avisa qué se sacó', async () => {
    mockProductNotFound(PIZZA.id);
    await seedCart(buildCart([pizzaItem()]));

    const { findByTestId, queryByTestId } = await render(<CartScreen />, { wrapper: CartProvider });

    const notice = await findByTestId('cart-removed-notice-0');
    expect(notice).toHaveTextContent(/ya no está disponible/i);

    // El ítem inválido se sacó: el carrito queda vacío.
    await waitFor(() => expect(queryByTestId('cart-empty-state')).toBeOnTheScreen());
    expect(queryByTestId('cart-item-0')).not.toBeOnTheScreen();
  });

  it.each([
    ['un 500', () => HttpResponse.json({ statusCode: 500, message: 'Error interno' }, { status: 500 })],
    ['un corte de red', () => HttpResponse.error()],
  ])('%s al pedir un producto ofrece reintentar y no toca el carrito guardado', async (_label, respond) => {
    server.use(http.get(url(`/catalog/products/${PIZZA.id}`), respond));
    const cart = buildCart([pizzaItem()]);
    await seedCart(cart);

    const { findByTestId, queryByTestId } = await render(<CartScreen />, { wrapper: CartProvider });

    const retry = await findByTestId('cart-retry-button');
    expect(queryByTestId('cart-removed-notice-0')).not.toBeOnTheScreen();
    expect(JSON.parse((await AsyncStorage.getItem(CART_STORAGE_KEY))!)).toEqual(cart);

    mockProduct(PIZZA.id, PIZZA);
    await fireEvent.press(retry);
    expect(await findByTestId('cart-item-0')).toBeOnTheScreen();
  });

  it('un producto que responde 200 pero ya no está en el catálogo sale del carrito con aviso', async () => {
    mockCatalog({ categories: [], combos: [] });
    await seedCart(buildCart([pizzaItem()]));

    const { findByTestId } = await render(<CartScreen />, { wrapper: CartProvider });

    expect(await findByTestId('cart-removed-notice-0')).toHaveTextContent(/ya no está disponible/i);
    await findByTestId('cart-empty-state');
  });

  it('abierta debajo de otra pantalla, incorpora un producto agregado después sin romperse', async () => {
    const catalog = buildCatalog();
    catalog.categories[0].products.push({
      id: SODA.id,
      name: SODA.name,
      description: null,
      imageThumbUrl: null,
      allowsHalves: false,
      fromPriceCents: 150_000,
    });
    mockCatalog(catalog);
    mockProduct(SODA.id, SODA);
    await seedCart(buildCart([pizzaItem()]));

    function AddSoda() {
      const { addItem } = useCart();
      return <Pressable testID="add-soda" onPress={() => addItem(oneTapItem(SODA))} />;
    }
    const { findByTestId, getByTestId } = await render(
      <>
        <CartScreen />
        <AddSoda />
      </>,
      { wrapper: CartProvider },
    );
    await findByTestId('cart-item-0');

    await fireEvent.press(getByTestId('add-soda'));

    expect(await findByTestId('cart-item-1-description')).toHaveTextContent(SODA.name);
    expect(getByTestId('cart-item-0')).toBeOnTheScreen();
  });
});
