import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';

import {
  CartProvider,
  emptyCart,
  reconcileCart,
  useCart,
  type Cart,
  type CartItem,
} from '@/store/cart';
import type { ProductCustomizationDto, PublicCatalogDto } from '@/types/api';

const SIZE_INDIVIDUAL = 'size-individual';
const SIZE_FAMILIAR = 'size-familiar';
const CRUST_TRADICIONAL = 'crust-tradicional';
const PRODUCT_MUZZARELLA = 'product-muzzarella';
const PRODUCT_NAPOLITANA = 'product-napolitana';
const OPTION_EXTRA_MUZZA = 'option-extra-muzza';
const COMBO_FAMILIAR = 'combo-familiar';

/**
 * Catálogo de prueba con dos productos (para armar mitad y mitad), dos
 * tamaños, una masa y una opción (extra). Misma forma que usan los tests de
 * Task 8/9 (`ProductCustomizationDto`, Task 7).
 */
function buildProducts(): ProductCustomizationDto[] {
  const base = (id: string, name: string): ProductCustomizationDto => ({
    id,
    name,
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
    ],
    ingredients: [
      {
        id: 'ingredient-x',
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
            id: OPTION_EXTRA_MUZZA,
            name: 'Muzzarella extra',
            prices: [
              { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 80_000 },
              { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 120_000 },
            ],
            rules: [],
          },
        ],
      },
    ],
  });

  return [base(PRODUCT_MUZZARELLA, 'Muzzarella'), base(PRODUCT_NAPOLITANA, 'Napolitana')];
}

function buildCatalog(products: ProductCustomizationDto[]): PublicCatalogDto {
  return {
    categories: [
      {
        id: 'category-pizzas',
        name: 'Pizzas',
        products: products.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          imageThumbUrl: p.imageThumbUrl,
          allowsHalves: p.allowsHalves,
          fromPriceCents: p.sizes[0].priceCents,
        })),
      },
    ],
    combos: [{ id: COMBO_FAMILIAR, name: 'Combo Familiar', priceCents: 1_500_000, items: [] }],
  };
}

function buildWholeItem(productId: string = PRODUCT_MUZZARELLA): CartItem {
  return {
    sizeId: SIZE_INDIVIDUAL,
    crustId: CRUST_TRADICIONAL,
    quantity: 1,
    halves: [{ productId, removedIngredientIds: [], addedOptionIds: [] }],
  };
}

function buildHalfAndHalfItem(): CartItem {
  return {
    sizeId: SIZE_FAMILIAR,
    crustId: CRUST_TRADICIONAL,
    quantity: 2,
    halves: [
      { productId: PRODUCT_MUZZARELLA, removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] },
      { productId: PRODUCT_NAPOLITANA, removedIngredientIds: ['ingredient-x'], addedOptionIds: [] },
    ],
  };
}

/** Recorre el objeto entero y junta cada clave — para chequear que ninguna sea un precio. */
function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectKeys(entry, keys);
    }
  } else if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      keys.push(key);
      collectKeys(entry, keys);
    }
  }
  return keys;
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('Cart — forma e invariantes', () => {
  it('agregar un ítem lo deja en items con la misma forma que acepta POST /orders', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    const item = buildWholeItem();
    await act(() => {
      result.current.addItem(item);
    });

    expect(result.current.cart.items).toEqual([item]);
    // La misma forma que `EstimateItem` (Task 8): sizeId, crustId, quantity, halves.
    expect(Object.keys(result.current.cart.items[0]).sort()).toEqual(
      ['crustId', 'halves', 'quantity', 'sizeId'].sort(),
    );
  });

  it('agregar el mismo combo dos veces deja su id dos veces en comboIds', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addCombo(COMBO_FAMILIAR);
      result.current.addCombo(COMBO_FAMILIAR);
    });

    expect(result.current.cart.comboIds).toEqual([COMBO_FAMILIAR, COMBO_FAMILIAR]);
  });

  it('quitar un combo saca sólo una ocurrencia, no todas', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addCombo(COMBO_FAMILIAR);
      result.current.addCombo(COMBO_FAMILIAR);
    });
    await act(() => {
      result.current.removeCombo(COMBO_FAMILIAR);
    });

    expect(result.current.cart.comboIds).toEqual([COMBO_FAMILIAR]);
  });

  it('ningún campo del carrito guardado contiene un precio', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildHalfAndHalfItem());
      result.current.addCombo(COMBO_FAMILIAR);
      result.current.setZoneId('zone-1');
    });

    const keys = collectKeys(result.current.cart);
    const priceKeys = keys.filter((key) => /price/i.test(key) || /cents/i.test(key));
    expect(priceKeys).toEqual([]);

    await waitFor(async () => {
      const raw = await AsyncStorage.getItem('pizzeria-app/cart');
      expect(raw).not.toBeNull();
    });
    const raw = (await AsyncStorage.getItem('pizzeria-app/cart')) as string;
    expect(/price/i.test(raw)).toBe(false);
    expect(/cents/i.test(raw)).toBe(false);
  });

  it('cambiar la cantidad de un ítem lo refleja en ese índice', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildWholeItem());
    });
    await act(() => {
      result.current.setItemQuantity(0, 3);
    });

    expect(result.current.cart.items[0].quantity).toBe(3);
  });

  it('quitar un ítem lo saca de items', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildWholeItem());
    });
    await act(() => {
      result.current.removeItem(0);
    });

    expect(result.current.cart.items).toEqual([]);
  });

  it('vaciar deja el carrito en su estado inicial', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildWholeItem());
      result.current.addCombo(COMBO_FAMILIAR);
      result.current.setZoneId('zone-1');
    });
    await act(() => {
      result.current.clear();
    });

    expect(result.current.cart).toEqual(emptyCart());
  });
});

describe('Cart — persistencia y rehidratación', () => {
  it('sobrevive a rehidratar desde el almacenamiento', async () => {
    const first = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(first.result.current.isHydrated).toBe(true));

    await act(() => {
      first.result.current.addItem(buildWholeItem());
      first.result.current.addCombo(COMBO_FAMILIAR);
      first.result.current.setZoneId('zone-1');
    });

    // Esperar a que el efecto de persistencia escriba en el almacenamiento.
    await waitFor(async () => {
      const raw = await AsyncStorage.getItem('pizzeria-app/cart');
      expect(raw).not.toBeNull();
    });

    await first.unmount();

    // Simula reabrir la app: un hook nuevo, desde cero.
    const second = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(second.result.current.isHydrated).toBe(true));

    expect(second.result.current.cart.items).toEqual([buildWholeItem()]);
    expect(second.result.current.cart.comboIds).toEqual([COMBO_FAMILIAR]);
    expect(second.result.current.cart.zoneId).toBe('zone-1');
  });

  it('un alta hecha antes de terminar de hidratar se suma a lo guardado, no lo pisa', async () => {
    await AsyncStorage.setItem(
      'pizzeria-app/cart',
      JSON.stringify({ items: [buildWholeItem()], comboIds: [], zoneId: 'zone-1' }),
    );
    let release: () => void = () => {};
    const getItem = AsyncStorage.getItem as jest.Mock;
    const original = getItem.getMockImplementation();
    getItem.mockImplementationOnce(async (key: string) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return original?.(key);
    });

    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    expect(result.current.isHydrated).toBe(false);
    await act(() => result.current.addItem(buildWholeItem(PRODUCT_NAPOLITANA)));
    await act(async () => release());

    await waitFor(() => expect(result.current.isHydrated).toBe(true));
    expect(result.current.cart.items).toEqual([buildWholeItem(), buildWholeItem(PRODUCT_NAPOLITANA)]);
    expect(result.current.cart.zoneId).toBe('zone-1');
  });
});

describe('reconcileCart', () => {
  it('un carrito íntegro vuelve sin cambios y con removed: []', () => {
    const products = buildProducts();
    const catalog = buildCatalog(products);
    const cart: Cart = {
      items: [buildWholeItem(), buildHalfAndHalfItem()],
      comboIds: [COMBO_FAMILIAR],
      zoneId: 'zone-1',
    };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(removed).toEqual([]);
    expect(result).toEqual(cart);
  });

  it('saca el ítem cuyo producto ya no está en el catálogo y lo reporta', () => {
    const products = buildProducts().filter((p) => p.id !== PRODUCT_NAPOLITANA);
    const catalog = buildCatalog(products);
    const cart: Cart = { items: [buildWholeItem(PRODUCT_NAPOLITANA)], comboIds: [], zoneId: null };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.items).toEqual([]);
    expect(removed).toEqual([{ label: PRODUCT_NAPOLITANA, reason: 'producto' }]);
  });

  it('saca el ítem cuyo tamaño ya no existe para ese producto y lo reporta', () => {
    const products = buildProducts();
    products[0] = { ...products[0], sizes: products[0].sizes.filter((s) => s.id !== SIZE_INDIVIDUAL) };
    const catalog = buildCatalog(products);
    const cart: Cart = { items: [buildWholeItem()], comboIds: [], zoneId: null };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.items).toEqual([]);
    expect(removed).toEqual([{ label: SIZE_INDIVIDUAL, reason: 'tamaño' }]);
  });

  it('saca el ítem cuya masa ya no existe para ese producto+tamaño y lo reporta', () => {
    const products = buildProducts();
    products[0] = { ...products[0], crusts: [] };
    const catalog = buildCatalog(products);
    const cart: Cart = { items: [buildWholeItem()], comboIds: [], zoneId: null };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.items).toEqual([]);
    expect(removed).toEqual([{ label: CRUST_TRADICIONAL, reason: 'masa' }]);
  });

  it('saca el ítem cuyo extra agregado ya no existe y lo reporta', () => {
    const products = buildProducts();
    products[0] = { ...products[0], modifierGroups: [] };
    const catalog = buildCatalog(products);
    const cart: Cart = {
      items: [{ ...buildWholeItem(), halves: [{ productId: PRODUCT_MUZZARELLA, removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] }] }],
      comboIds: [],
      zoneId: null,
    };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.items).toEqual([]);
    expect(removed).toEqual([{ label: OPTION_EXTRA_MUZZA, reason: 'extra' }]);
  });

  it('saca el ítem cuyo extra sigue existiendo pero ya no tiene precio para ese tamaño', () => {
    const products = buildProducts();
    // La opción sigue en modifierGroups (no se borró del todo), pero el catálogo
    // cambió y ya no tiene precio para SIZE_INDIVIDUAL — mismo caso que
    // `getHalfAddedOptionsTotalCents` (Task 8) tiraría al recalcular el precio.
    products[0] = {
      ...products[0],
      modifierGroups: [
        {
          id: 'group-extras',
          name: 'Extras',
          minSelect: 0,
          maxSelect: 3,
          options: [
            {
              id: OPTION_EXTRA_MUZZA,
              name: 'Muzzarella extra',
              prices: [{ sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 120_000 }],
              rules: [],
            },
          ],
        },
      ],
    };
    const catalog = buildCatalog(products);
    const cart: Cart = {
      items: [{ ...buildWholeItem(), halves: [{ productId: PRODUCT_MUZZARELLA, removedIngredientIds: [], addedOptionIds: [OPTION_EXTRA_MUZZA] }] }],
      comboIds: [],
      zoneId: null,
    };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.items).toEqual([]);
    expect(removed).toEqual([{ label: OPTION_EXTRA_MUZZA, reason: 'extra' }]);
  });

  it('saca el ítem de un producto que ya no figura en el catálogo, aunque su detalle haya respondido', () => {
    const products = buildProducts();
    const catalog = buildCatalog(products.filter((p) => p.id !== PRODUCT_MUZZARELLA));
    const cart: Cart = { items: [buildWholeItem()], comboIds: [], zoneId: null };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.items).toEqual([]);
    expect(removed).toEqual([{ label: PRODUCT_MUZZARELLA, reason: 'producto' }]);
  });

  it('saca el ítem si un ingrediente quitado ya no se puede quitar (el servidor lo rechazaría)', () => {
    const products = buildProducts().map((p) => ({ ...p, ingredients: [] }));
    const cart: Cart = { items: [buildHalfAndHalfItem()], comboIds: [], zoneId: null };

    const { removed } = reconcileCart(cart, buildCatalog(products), products);

    expect(removed).toEqual([{ label: 'ingredient-x', reason: 'ingrediente' }]);
  });

  it('saca una mitad y mitad si uno de los productos dejó de admitir mitades', () => {
    const products = buildProducts();
    products[1] = { ...products[1], allowsHalves: false };
    const cart: Cart = { items: [buildHalfAndHalfItem()], comboIds: [], zoneId: null };

    const { removed } = reconcileCart(cart, buildCatalog(products), products);

    expect(removed).toEqual([{ label: PRODUCT_NAPOLITANA, reason: 'mitades' }]);
  });

  it('saca el ítem si un grupo pasó a ser obligatorio y no tiene nada elegido', () => {
    const products = buildProducts();
    products[0] = { ...products[0], modifierGroups: [{ ...products[0].modifierGroups[0], minSelect: 1 }] };
    const cart: Cart = { items: [buildWholeItem()], comboIds: [], zoneId: null };

    const { removed } = reconcileCart(cart, buildCatalog(products), products);

    expect(removed).toEqual([{ label: 'group-extras', reason: 'opciones' }]);
  });

  it('saca un combo que ya no está activo en el catálogo y lo reporta', () => {
    const products = buildProducts();
    const catalog = buildCatalog(products);
    catalog.combos = [];
    const cart: Cart = { items: [], comboIds: [COMBO_FAMILIAR], zoneId: null };

    const { cart: result, removed } = reconcileCart(cart, catalog, products);

    expect(result.comboIds).toEqual([]);
    expect(removed).toEqual([{ label: COMBO_FAMILIAR, reason: 'combo' }]);
  });
});
