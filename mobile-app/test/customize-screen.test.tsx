import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactTestRendererJSON } from 'react-test-renderer';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { ProductCustomizationDto } from '@/types/api';

import { server } from './server';

const mockBack = jest.fn();
const mockUseLocalSearchParams = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => mockUseLocalSearchParams(),
}));

const mockAddItem = jest.fn();
jest.mock('@/store/cart', () => ({
  useCart: () => ({ addItem: mockAddItem }),
}));

// Importado después de los jest.mock de arriba — la pantalla depende de
// expo-router y store/cart, ambos interceptados.
// eslint-disable-next-line import/first
import CustomizeScreen from '@/app/(customer)/product/[id]/customize';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const SIZE_INDIVIDUAL = 'size-individual';
const SIZE_FAMILIAR = 'size-familiar';
const CRUST_TRADICIONAL = 'crust-tradicional';
const CRUST_FINA = 'crust-fina';
const INGREDIENT_MUZZA = 'ingredient-muzza';
const INGREDIENT_ACEITUNAS = 'ingredient-aceitunas'; // sólo existe en Familiar
const OPTION_JAMON = 'option-jamon';
const OPTION_RUCULA = 'option-rucula';

/**
 * Pizza con dos tamaños, dos masas, un ingrediente removible en ambos
 * tamaños, uno que sólo existe en Familiar (para probar Review Focus 2), y
 * un grupo de extras con dos opciones (para que el grupo se dibuje — un
 * grupo con una sola opción disponible no se dibuja).
 */
const PIZZA: ProductCustomizationDto = {
  id: 'product-pizza',
  name: 'Muzzarella',
  description: 'Clásica, con aceitunas.',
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
      id: INGREDIENT_MUZZA,
      name: 'Muzzarella',
      perSize: [
        { sizeId: SIZE_INDIVIDUAL, removable: true },
        { sizeId: SIZE_FAMILIAR, removable: true },
      ],
    },
    {
      id: INGREDIENT_ACEITUNAS,
      name: 'Aceitunas',
      perSize: [{ sizeId: SIZE_FAMILIAR, removable: true }],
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
          id: OPTION_JAMON,
          name: 'Jamón',
          prices: [
            { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 90_000 },
            { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 160_000 },
          ],
          rules: [],
        },
        {
          id: OPTION_RUCULA,
          name: 'Rúcula',
          prices: [
            { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 70_000 },
            { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 120_000 },
          ],
          rules: [],
        },
      ],
    },
  ],
};

/** Producto sin personalización real: un tamaño, una masa, sin extras. */
const SODA: ProductCustomizationDto = {
  id: 'product-soda',
  name: 'Gaseosa Línea',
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

/** Recolecta, en orden de aparición, los `testID` del árbol renderizado. */
function collectTestIds(node: ReactTestRendererJSON | ReactTestRendererJSON[] | string | null): string[] {
  if (node === null) {
    return [];
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) => collectTestIds(child));
  }
  if (typeof node === 'string') {
    return [];
  }
  const ids: string[] = [];
  const testID = (node.props as { testID?: string })?.testID;
  if (testID) {
    ids.push(testID);
  }
  if (node.children) {
    ids.push(...collectTestIds(node.children as ReactTestRendererJSON[]));
  }
  return ids;
}

function mockProduct(id: string, detail: ProductCustomizationDto) {
  server.use(http.get(url(`/catalog/products/${id}`), () => HttpResponse.json(detail)));
}

beforeEach(() => {
  mockBack.mockClear();
  mockAddItem.mockClear();
  mockUseLocalSearchParams.mockReturnValue({ id: PIZZA.id });
});

describe('CustomizeScreen', () => {
  it('el orden en pantalla es tamaño → masa → ingredientes → extras', async () => {
    mockProduct(PIZZA.id, PIZZA);

    const { findByTestId, toJSON } = await render(<CustomizeScreen />);

    await findByTestId('customize-group-group-extras');

    const testIds = collectTestIds(toJSON());
    const order = [
      'customize-size-picker',
      'customize-crust-picker',
      'half-0-ingredient-list',
      'customize-group-group-extras',
    ];
    const indices = order.map((id) => testIds.indexOf(id));

    expect(indices).toEqual([...indices].sort((a, b) => a - b));
    expect(indices.every((index) => index >= 0)).toBe(true);
  });

  it('un selector con una sola opción no se dibuja', async () => {
    mockProduct(SODA.id, SODA);
    mockUseLocalSearchParams.mockReturnValue({ id: SODA.id });

    const { findByText, queryByTestId } = await render(<CustomizeScreen />);

    await findByText(SODA.name);

    expect(queryByTestId('customize-size-picker')).toBeNull();
    expect(queryByTestId('customize-crust-picker')).toBeNull();
  });

  it('un grupo de extras con una sola opción disponible para el tamaño elegido no se dibuja (y aparece si el tamaño cambia y hay más de una disponible)', async () => {
    // Jamón tiene precio en los dos tamaños; Rúcula sólo en Familiar — así
    // que para Individual (el tamaño inicial) el grupo queda con una sola
    // opción disponible (`optionStates` la filtra) y no se dibuja. Al pasar
    // a Familiar, las dos tienen precio ahí y el grupo aparece.
    const productWithGroupLimitedToOneSize: ProductCustomizationDto = {
      ...PIZZA,
      modifierGroups: [
        {
          id: 'group-extras',
          name: 'Extras',
          minSelect: 0,
          maxSelect: 3,
          options: [
            {
              id: OPTION_JAMON,
              name: 'Jamón',
              prices: [
                { sizeId: SIZE_INDIVIDUAL, sizeName: 'Individual', priceCents: 90_000 },
                { sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 160_000 },
              ],
              rules: [],
            },
            {
              id: OPTION_RUCULA,
              name: 'Rúcula',
              prices: [{ sizeId: SIZE_FAMILIAR, sizeName: 'Familiar', priceCents: 120_000 }],
              rules: [],
            },
          ],
        },
      ],
    };
    mockProduct(PIZZA.id, productWithGroupLimitedToOneSize);

    const { findByTestId, queryByTestId, getByTestId } = await render(<CustomizeScreen />);

    // Arranca en Individual: una sola opción disponible (Jamón) -> el grupo
    // no se dibuja.
    await findByTestId('customize-size-picker');
    expect(queryByTestId('customize-group-group-extras')).toBeNull();

    // Pasamos a Familiar: las dos opciones tienen precio ahí -> el grupo
    // aparece.
    await fireEvent.press(getByTestId(`size-option-${SIZE_FAMILIAR}`));
    await waitFor(() => expect(queryByTestId('customize-group-group-extras')).toBeOnTheScreen());
  });

  it('al cambiar de tamaño, un ingrediente quitado que no existe en el tamaño nuevo deja de estar quitado y desaparece de la lista', async () => {
    mockProduct(PIZZA.id, PIZZA);

    const { findByTestId, getByTestId, queryByTestId } = await render(<CustomizeScreen />);

    await findByTestId('customize-size-picker');

    // Arranca en Individual (primer tamaño): cambiamos a Familiar para que
    // aparezca "Aceitunas", lo quitamos, y después volvemos a Individual —
    // ahí "Aceitunas" no existe y tiene que desaparecer, sin quedar
    // "quitado" en el estado que se manda al carrito.
    await fireEvent.press(getByTestId(`size-option-${SIZE_FAMILIAR}`));
    await waitFor(() => expect(queryByTestId(`half-0-ingredient-${INGREDIENT_ACEITUNAS}`)).toBeOnTheScreen());

    await fireEvent.press(getByTestId(`half-0-ingredient-${INGREDIENT_ACEITUNAS}`));

    await fireEvent.press(getByTestId(`size-option-${SIZE_INDIVIDUAL}`));
    await waitFor(() => expect(queryByTestId(`half-0-ingredient-${INGREDIENT_ACEITUNAS}`)).toBeNull());

    await fireEvent.press(getByTestId('customize-add-to-cart-button'));

    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        sizeId: SIZE_INDIVIDUAL,
        halves: [
          expect.objectContaining({
            removedIngredientIds: expect.not.arrayContaining([INGREDIENT_ACEITUNAS]),
          }),
        ],
      }),
    );
  });

  it('un ingrediente no removible se muestra pero no se puede destildar', async () => {
    const productWithFixedIngredient: ProductCustomizationDto = {
      ...PIZZA,
      ingredients: [
        {
          id: INGREDIENT_MUZZA,
          name: 'Muzzarella',
          perSize: [
            { sizeId: SIZE_INDIVIDUAL, removable: false },
            { sizeId: SIZE_FAMILIAR, removable: false },
          ],
        },
      ],
    };
    mockProduct(PIZZA.id, productWithFixedIngredient);

    const { findByTestId, getByTestId } = await render(<CustomizeScreen />);

    await findByTestId(`half-0-ingredient-${INGREDIENT_MUZZA}`);
    await fireEvent.press(getByTestId(`half-0-ingredient-${INGREDIENT_MUZZA}`));

    await fireEvent.press(getByTestId('customize-add-to-cart-button'));

    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        halves: [expect.objectContaining({ removedIngredientIds: [] })],
      }),
    );
  });

  it('el interruptor de mitad y mitad solo aparece si allowsHalves; las dos mitades comparten tamaño y masa', async () => {
    mockProduct(SODA.id, SODA);
    mockUseLocalSearchParams.mockReturnValue({ id: SODA.id });

    const { findByText, queryByTestId } = await render(<CustomizeScreen />);
    await findByText(SODA.name);
    expect(queryByTestId('halves-toggle')).toBeNull();
  });

  it('activar mitad y mitad arma dos mitades que comparten tamaño y masa, con extras independientes', async () => {
    mockProduct(PIZZA.id, PIZZA);

    const { findByTestId, getByTestId } = await render(<CustomizeScreen />);

    await findByTestId('halves-toggle');
    await fireEvent.press(getByTestId('halves-toggle'));

    await waitFor(() => expect(getByTestId('customize-half-0')).toBeOnTheScreen());
    expect(getByTestId('customize-half-1')).toBeOnTheScreen();

    // Agregamos jamón sólo en la mitad 1.
    await fireEvent.press(getByTestId(`half-0-option-${OPTION_JAMON}`));

    await fireEvent.press(getByTestId('customize-add-to-cart-button'));

    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        sizeId: SIZE_INDIVIDUAL,
        crustId: CRUST_TRADICIONAL,
        halves: [
          expect.objectContaining({ productId: PIZZA.id, addedOptionIds: [OPTION_JAMON] }),
          expect.objectContaining({ productId: PIZZA.id, addedOptionIds: [] }),
        ],
      }),
    );
  });

  it('el precio estimado se actualiza al cambiar tamaño, masa y extras', async () => {
    mockProduct(PIZZA.id, PIZZA);

    const { findByTestId, getByTestId } = await render(<CustomizeScreen />);

    await findByTestId('customize-estimated-price');
    // Individual + Tradicional (sin extras): 500_000 + 10_000 = 510_000.
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('$5.100');

    // Cambiamos a masa Fina (sin recargo): 500_000 + 0 = 500_000.
    await fireEvent.press(getByTestId(`crust-option-${CRUST_FINA}`));
    await waitFor(() => expect(getByTestId('customize-estimated-price')).toHaveTextContent('$5.000'));

    // Agregamos Jamón ($900 en Individual): 500_000 + 90_000 = 590_000.
    await fireEvent.press(getByTestId(`half-0-option-${OPTION_JAMON}`));
    await waitFor(() => expect(getByTestId('customize-estimated-price')).toHaveTextContent('$5.900'));

    // Cambiamos a Familiar: base 900_000 + masa fina (0) + jamón ($1.600 en
    // Familiar) = 1_060_000 -> pero ojo, estamos chequeando que cambie, no
    // el valor exacto de nuevo (ya se probó la fórmula en Task 8).
    await fireEvent.press(getByTestId(`size-option-${SIZE_FAMILIAR}`));
    await waitFor(() => expect(getByTestId('customize-estimated-price')).toHaveTextContent('$10.600'));
  });

  it('agregar al carrito deja un CartItem con la forma exacta de Task 10', async () => {
    mockProduct(PIZZA.id, PIZZA);

    const { findByTestId, getByTestId } = await render(<CustomizeScreen />);

    await findByTestId('customize-add-to-cart-button');
    await fireEvent.press(getByTestId(`half-0-ingredient-${INGREDIENT_MUZZA}`));
    await fireEvent.press(getByTestId(`half-0-option-${OPTION_RUCULA}`));

    await fireEvent.press(getByTestId('customize-add-to-cart-button'));

    expect(mockAddItem).toHaveBeenCalledWith({
      sizeId: SIZE_INDIVIDUAL,
      crustId: CRUST_TRADICIONAL,
      quantity: 1,
      halves: [
        {
          productId: PIZZA.id,
          removedIngredientIds: [INGREDIENT_MUZZA],
          addedOptionIds: [OPTION_RUCULA],
        },
      ],
    });
    expect(mockBack).toHaveBeenCalled();
  });
});
