import { fireEvent, render } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import { CrossSellSheet, resetDismissedSuggestionsForTests } from '@/components/cart/cross-sell-sheet';
import { suggestFor } from '@/lib/catalog/suggestion';
import type { Cart, CartItem } from '@/store/cart';
import type { PublicCatalogDto, PublicCatalogProductDto } from '@/types/api';

/**
 * Task 16 del plan de `mobile-app-vitrina`: venta cruzada.
 *
 * El catálogo real del seed del backend tiene categorías "Pizzas",
 * "Bebidas" y "Postres" — "Bebidas" y "Postres" son, por convención del
 * negocio, siempre de un toque (sin personalización). Estos fixtures
 * reproducen esa forma, no un catálogo genérico, porque `suggestFor` decide
 * en base a esos nombres (ver `lib/catalog/suggestion.ts`).
 */
const PIZZA: PublicCatalogProductDto = {
  id: 'product-pizza-muzzarella',
  name: 'Muzzarella',
  description: null,
  imageThumbUrl: null,
  allowsHalves: true,
  fromPriceCents: 500_000,
};

const PIZZA_NAPOLITANA: PublicCatalogProductDto = {
  id: 'product-pizza-napolitana',
  name: 'Napolitana',
  description: null,
  imageThumbUrl: null,
  allowsHalves: true,
  fromPriceCents: 550_000,
};

const SODA: PublicCatalogProductDto = {
  id: 'product-soda',
  name: 'Coca-Cola 500ml',
  description: null,
  imageThumbUrl: null,
  allowsHalves: false,
  fromPriceCents: 150_000,
};

const FLAN: PublicCatalogProductDto = {
  id: 'product-flan',
  name: 'Flan casero',
  description: null,
  imageThumbUrl: null,
  allowsHalves: false,
  fromPriceCents: 200_000,
};

function buildCatalog(overrides: Partial<PublicCatalogDto> = {}): PublicCatalogDto {
  return {
    categories: [
      { id: 'category-pizzas', name: 'Pizzas', products: [PIZZA, PIZZA_NAPOLITANA] },
      { id: 'category-bebidas', name: 'Bebidas', products: [SODA] },
      { id: 'category-postres', name: 'Postres', products: [FLAN] },
    ],
    combos: [],
    ...overrides,
  };
}

function pizzaCartItem(productId: string = PIZZA.id): CartItem {
  return {
    sizeId: 'size-familiar',
    crustId: 'crust-tradicional',
    quantity: 1,
    halves: [{ productId, removedIngredientIds: [], addedOptionIds: [] }],
  };
}

function buildCart(items: CartItem[]): Cart {
  return { items, comboIds: [], zoneId: null };
}

describe('suggestFor', () => {
  it('al agregar una pizza aparece una sola sugerencia', () => {
    const cart = buildCart([pizzaCartItem()]);

    const suggestion = suggestFor(cart, buildCatalog());

    expect(suggestion).not.toBeNull();
  });

  it('la sugerencia no necesita personalización (categoría "Bebidas"/"Postres" por convención del seed)', () => {
    const cart = buildCart([pizzaCartItem()]);
    const catalog = buildCatalog();

    const suggestion = suggestFor(cart, catalog);

    const simpleCategoryProductIds = new Set([SODA.id, FLAN.id]);
    expect(suggestion).not.toBeNull();
    expect(simpleCategoryProductIds.has(suggestion!.id)).toBe(true);
  });

  it('no sugiere algo que ya está en el carrito (la bebida ya agregada queda afuera, pasa al postre)', () => {
    const cart = buildCart([pizzaCartItem(), pizzaCartItem(SODA.id)]);

    const suggestion = suggestFor(cart, buildCatalog());

    expect(suggestion?.id).toBe(FLAN.id);
  });

  it('no sugiere ninguna pizza (misma categoría que lo que ya está en el carrito)', () => {
    const cart = buildCart([pizzaCartItem()]);

    const suggestion = suggestFor(cart, buildCatalog());

    expect(suggestion?.id).not.toBe(PIZZA.id);
    expect(suggestion?.id).not.toBe(PIZZA_NAPOLITANA.id);
  });

  it('sin candidatos (ya está todo lo de las categorías "de un toque" en el carrito), no hay sugerencia', () => {
    const cart = buildCart([pizzaCartItem(), pizzaCartItem(SODA.id), pizzaCartItem(FLAN.id)]);

    const suggestion = suggestFor(cart, buildCatalog());

    expect(suggestion).toBeNull();
  });

  it('carrito vacío: no hay nada "complementario" que sugerir todavía', () => {
    const suggestion = suggestFor(buildCart([]), buildCatalog());

    expect(suggestion).toBeNull();
  });

  it('sin categorías "Bebidas"/"Postres" en el catálogo, cae a cualquier otra categoría distinta a la del carrito', () => {
    const catalog = buildCatalog({
      categories: [
        { id: 'category-pizzas', name: 'Pizzas', products: [PIZZA] },
        { id: 'category-entradas', name: 'Entradas', products: [FLAN] },
      ],
    });
    const cart = buildCart([pizzaCartItem()]);

    const suggestion = suggestFor(cart, catalog);

    expect(suggestion?.id).toBe(FLAN.id);
  });
});

describe('CrossSellSheet', () => {
  beforeEach(() => {
    resetDismissedSuggestionsForTests();
  });

  it('muestra la sugerencia con su precio "desde"', async () => {
    const { getByTestId, getByText } = await render(
      <CrossSellSheet product={SODA} onAddPress={jest.fn()} />,
    );

    expect(getByTestId('cross-sell-sheet')).toBeOnTheScreen();
    expect(getByText(SODA.name)).toBeOnTheScreen();
    expect(getByText('desde')).toBeOnTheScreen();
  });

  it('tocar "Agregar" dispara onAddPress con el producto sugerido', async () => {
    const onAddPress = jest.fn();
    const { getByTestId } = await render(<CrossSellSheet product={SODA} onAddPress={onAddPress} />);

    await fireEvent.press(getByTestId('cross-sell-sheet-add'));

    expect(onAddPress).toHaveBeenCalledWith(SODA);
  });

  it('descartarla la cierra, y no vuelve a aparecer en esa sesión (ni remontando el componente)', async () => {
    const onDismiss = jest.fn();
    const first = await render(<CrossSellSheet product={SODA} onAddPress={jest.fn()} onDismiss={onDismiss} />);

    await fireEvent.press(first.getByTestId('cross-sell-sheet-dismiss'));

    expect(onDismiss).toHaveBeenCalledWith(SODA);
    expect(first.queryByTestId('cross-sell-sheet')).not.toBeOnTheScreen();

    // Simula que quien la monta (el carrito, por ejemplo) la vuelve a
    // renderizar más tarde en la misma sesión con la misma sugerencia —
    // p. ej. porque todavía no recalculó `suggestFor`. El set de módulo
    // (no estado de componente) hace que ni siquiera llegue a mostrarse.
    const second = await render(<CrossSellSheet product={SODA} onAddPress={jest.fn()} />);
    expect(second.queryByTestId('cross-sell-sheet')).not.toBeOnTheScreen();
    await second.unmount();
  });

  it('descartar una sugerencia no afecta a una sugerencia distinta', async () => {
    const first = await render(<CrossSellSheet product={SODA} onAddPress={jest.fn()} />);
    await fireEvent.press(first.getByTestId('cross-sell-sheet-dismiss'));
    await first.unmount();

    const second = await render(<CrossSellSheet product={FLAN} onAddPress={jest.fn()} />);
    expect(second.queryByTestId('cross-sell-sheet')).toBeOnTheScreen();
  });

  it('no bloquea: un control del carrito al lado de la hoja abierta sigue respondiendo', async () => {
    const onIncrease = jest.fn();
    const onAddPress = jest.fn();

    const { getByTestId } = await render(
      <>
        <Pressable testID="cart-item-0-increase" onPress={onIncrease}>
          <Text>+</Text>
        </Pressable>
        <CrossSellSheet product={SODA} onAddPress={onAddPress} />
      </>,
    );

    // La hoja sigue abierta y el control del carrito, renderizado junto a
    // ella (no detrás de un `Modal` ni de un overlay que lo tape), sigue
    // respondiendo al toque.
    expect(getByTestId('cross-sell-sheet')).toBeOnTheScreen();
    await fireEvent.press(getByTestId('cart-item-0-increase'));
    expect(onIncrease).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('cross-sell-sheet-add'));
    expect(onAddPress).toHaveBeenCalledWith(SODA);
  });
});

describe('integración suggestFor + CrossSellSheet', () => {
  beforeEach(() => {
    resetDismissedSuggestionsForTests();
  });

  /** Lo que haría la pantalla que la monte: no renderizar nada sin sugerencia. */
  function CrossSellContainer({ cart, catalog }: { cart: Cart; catalog: PublicCatalogDto }) {
    const suggestion = suggestFor(cart, catalog);
    if (!suggestion) {
      return null;
    }
    return <CrossSellSheet product={suggestion} onAddPress={jest.fn()} />;
  }

  it('sin candidatos, no se muestra nada', async () => {
    const cart = buildCart([pizzaCartItem(), pizzaCartItem(SODA.id), pizzaCartItem(FLAN.id)]);

    const { queryByTestId } = await render(<CrossSellContainer cart={cart} catalog={buildCatalog()} />);

    expect(queryByTestId('cross-sell-sheet')).not.toBeOnTheScreen();
  });

  it('con candidatos, se muestra la hoja', async () => {
    const cart = buildCart([pizzaCartItem()]);

    const { queryByTestId } = await render(<CrossSellContainer cart={cart} catalog={buildCatalog()} />);

    expect(queryByTestId('cross-sell-sheet')).toBeOnTheScreen();
  });
});
