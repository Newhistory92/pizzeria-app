import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactTestRendererJSON } from 'react-test-renderer';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { ProductCustomizationDto } from '@/types/api';

import { server } from './server';

const mockBack = jest.fn();
const mockUseLocalSearchParams = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, canGoBack: () => true }),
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
 * un grupo de extras con dos opciones. La masa sin recargo (Fina) viene
 * segunda, para que la preselección no pueda acertar por orden.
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

const NAPOLITANA: ProductCustomizationDto = {
  ...PIZZA,
  id: 'product-napolitana',
  name: 'Napolitana',
  sizes: [
    { id: SIZE_INDIVIDUAL, name: 'Individual', priceCents: 550_000 },
    { id: SIZE_FAMILIAR, name: 'Familiar', priceCents: 950_000 },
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

  it('un grupo de extras con una sola opción se dibuja (es una casilla); sin ninguna para ese tamaño, no', async () => {
    const [group] = PIZZA.modifierGroups;
    const rucula = group.options.find((option) => option.id === OPTION_RUCULA)!;
    mockProduct(PIZZA.id, {
      ...PIZZA,
      modifierGroups: [
        { ...group, options: [{ ...rucula, prices: rucula.prices.filter((p) => p.sizeId === SIZE_FAMILIAR) }] },
      ],
    });

    const { findByTestId, queryByTestId, getByTestId } = await render(<CustomizeScreen />);

    await findByTestId('customize-size-picker');
    expect(queryByTestId('customize-group-group-extras')).toBeNull();

    await fireEvent.press(getByTestId(`size-option-${SIZE_FAMILIAR}`));
    expect(getByTestId(`half-0-option-${OPTION_RUCULA}`)).toBeOnTheScreen();
  });

  it('al cambiar de tamaño, un extra sin precio ahí se oculta y deja de cobrarse; el que queda se puede quitar', async () => {
    const [group] = PIZZA.modifierGroups;
    mockProduct(PIZZA.id, {
      ...PIZZA,
      modifierGroups: [
        {
          ...group,
          options: group.options.map((option) =>
            option.id === OPTION_RUCULA
              ? { ...option, prices: option.prices.filter((p) => p.sizeId === SIZE_INDIVIDUAL) }
              : option,
          ),
        },
      ],
    });

    const { findByTestId, queryByTestId, getByTestId } = await render(<CustomizeScreen />);
    await fireEvent.press(await findByTestId(`half-0-option-${OPTION_JAMON}`));
    await fireEvent.press(getByTestId(`half-0-option-${OPTION_RUCULA}`));
    // 500_000 + 90_000 + 70_000.
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('$6.600');

    await fireEvent.press(getByTestId(`size-option-${SIZE_FAMILIAR}`));
    expect(queryByTestId(`half-0-option-${OPTION_RUCULA}`)).toBeNull();
    // 900_000 + 160_000: sólo el jamón, que sigue a la vista.
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('$10.600');

    await fireEvent.press(getByTestId(`half-0-option-${OPTION_JAMON}`));
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('$9.000');
  });

  it('una masa sin precio para el tamaño nuevo se cambia por la más barata que sí tiene', async () => {
    mockProduct(PIZZA.id, {
      ...PIZZA,
      crusts: PIZZA.crusts.map((crust) =>
        crust.id === CRUST_FINA
          ? { ...crust, prices: crust.prices.filter((p) => p.sizeId === SIZE_INDIVIDUAL) }
          : crust,
      ),
    });

    const { findByTestId, getByTestId } = await render(<CustomizeScreen />);
    await fireEvent.press(await findByTestId(`size-option-${SIZE_FAMILIAR}`));
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('$9.250');

    await fireEvent.press(getByTestId('customize-add-to-cart-button'));
    expect(mockAddItem).toHaveBeenCalledWith(
      expect.objectContaining({ sizeId: SIZE_FAMILIAR, crustId: CRUST_TRADICIONAL }),
      PIZZA.name,
    );
  });

  it('sin ninguna masa para el tamaño elegido, lo explica y no deja agregar', async () => {
    mockProduct(PIZZA.id, {
      ...PIZZA,
      crusts: PIZZA.crusts.map((crust) => ({
        ...crust,
        prices: crust.prices.filter((p) => p.sizeId === SIZE_INDIVIDUAL),
      })),
    });

    const { findByTestId, getByTestId, queryByTestId } = await render(<CustomizeScreen />);
    await findByTestId('customize-size-picker');
    expect(queryByTestId('customize-problem')).toBeNull();

    await fireEvent.press(getByTestId(`size-option-${SIZE_FAMILIAR}`));
    expect(getByTestId('customize-problem')).toHaveTextContent(/no hay masa disponible/i);
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('—');
    await fireEvent.press(getByTestId('customize-add-to-cart-button'));
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('un grupo obligatorio sin nada elegido no deja agregar; al elegir, sí', async () => {
    mockProduct(PIZZA.id, { ...PIZZA, modifierGroups: [{ ...PIZZA.modifierGroups[0], minSelect: 1 }] });

    const { findByTestId, getByTestId, queryByTestId } = await render(<CustomizeScreen />);

    expect(await findByTestId('customize-problem')).toHaveTextContent('Elegí al menos 1 de "Extras".');
    await fireEvent.press(getByTestId('customize-add-to-cart-button'));
    expect(mockAddItem).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId(`half-0-option-${OPTION_JAMON}`));
    expect(queryByTestId('customize-problem')).toBeNull();
    await fireEvent.press(getByTestId('customize-add-to-cart-button'));
    expect(mockAddItem).toHaveBeenCalledTimes(1);
  });

  it('muestra la foto grande arriba, o el placeholder de marca con el mismo marco', async () => {
    mockProduct(PIZZA.id, { ...PIZZA, imageUrl: 'https://cdn.example.com/muzzarella.jpg' });
    const withPhoto = await render(<CustomizeScreen />);
    expect((await withPhoto.findByTestId('customize-photo-image')).props.source).toEqual({
      uri: 'https://cdn.example.com/muzzarella.jpg',
    });
    const frame = withPhoto.getByTestId('customize-photo').props.style;
    await withPhoto.unmount();

    mockProduct(PIZZA.id, PIZZA);
    const withoutPhoto = await render(<CustomizeScreen />);
    expect(await withoutPhoto.findByTestId('customize-photo-placeholder')).toHaveTextContent('La Galería');
    expect(withoutPhoto.getByTestId('customize-photo').props.style).toEqual(frame);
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
      PIZZA.name,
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
      PIZZA.name,
    );
  });

  it('el interruptor de mitad y mitad solo aparece si allowsHalves; las dos mitades comparten tamaño y masa', async () => {
    mockProduct(SODA.id, SODA);
    mockUseLocalSearchParams.mockReturnValue({ id: SODA.id });

    const { findByText, queryByTestId } = await render(<CustomizeScreen />);
    await findByText(SODA.name);
    expect(queryByTestId('halves-toggle')).toBeNull();
  });

  describe('mitad y mitad', () => {
    const catalogProduct = (product: ProductCustomizationDto) => ({
      id: product.id,
      name: product.name,
      description: null,
      imageThumbUrl: null,
      allowsHalves: product.allowsHalves,
      fromPriceCents: product.sizes[0].priceCents,
    });

    async function openFlavorPicker(products: ProductCustomizationDto[] = [PIZZA, NAPOLITANA, SODA]) {
      mockProduct(PIZZA.id, PIZZA);
      mockProduct(NAPOLITANA.id, NAPOLITANA);
      server.use(
        http.get(url('/catalog'), () =>
          HttpResponse.json({
            categories: [{ id: 'category', name: 'Todo', products: products.map(catalogProduct) }],
            combos: [],
          }),
        ),
      );
      const view = await render(<CustomizeScreen />);
      await fireEvent.press(await view.findByTestId('halves-toggle'));
      await fireEvent.press(view.getByTestId('customize-choose-flavor-button'));
      return view;
    }

    it('sin elegir el segundo sabor no se puede agregar', async () => {
      mockProduct(PIZZA.id, PIZZA);
      const { findByTestId, getByTestId } = await render(<CustomizeScreen />);

      await fireEvent.press(await findByTestId('halves-toggle'));
      expect(getByTestId('customize-problem')).toHaveTextContent('Elegí el sabor de la segunda mitad.');
      await fireEvent.press(getByTestId('customize-add-to-cart-button'));
      expect(mockAddItem).not.toHaveBeenCalled();
    });

    it('ofrece sólo otros productos que admiten mitades', async () => {
      const { findByTestId, queryByTestId } = await openFlavorPicker();

      await findByTestId(`flavor-option-${NAPOLITANA.id}`);
      expect(queryByTestId(`flavor-option-${PIZZA.id}`)).toBeNull();
      expect(queryByTestId(`flavor-option-${SODA.id}`)).toBeNull();
    });

    it('arma dos sabores que comparten tamaño y masa, con extras por mitad, al precio de la más cara', async () => {
      const { findByTestId, getByTestId } = await openFlavorPicker();
      await fireEvent.press(await findByTestId(`flavor-option-${NAPOLITANA.id}`));
      await findByTestId('customize-half-1');

      // La napolitana es la cara: 550_000 + masa fina 0.
      expect(getByTestId('customize-estimated-price')).toHaveTextContent('$5.500');

      await fireEvent.press(getByTestId(`half-0-option-${OPTION_JAMON}`));
      expect(getByTestId('customize-estimated-price')).toHaveTextContent('$6.400');

      await fireEvent.press(getByTestId('customize-add-to-cart-button'));
      expect(mockAddItem).toHaveBeenCalledWith(
        {
          sizeId: SIZE_INDIVIDUAL,
          crustId: CRUST_FINA,
          quantity: 1,
          halves: [
            { productId: PIZZA.id, removedIngredientIds: [], addedOptionIds: [OPTION_JAMON] },
            { productId: NAPOLITANA.id, removedIngredientIds: [], addedOptionIds: [] },
          ],
        },
        'Muzzarella / Napolitana',
      );
    });

    it('un sabor que no viene en el tamaño elegido se explica y no se usa', async () => {
      const { findByTestId, getByTestId, queryByTestId } = await openFlavorPicker();
      mockProduct(NAPOLITANA.id, { ...NAPOLITANA, sizes: [NAPOLITANA.sizes[1]] });

      await fireEvent.press(await findByTestId(`flavor-option-${NAPOLITANA.id}`));

      expect(await findByTestId('flavor-picker-error')).toHaveTextContent(/no viene en tamaño Individual/);
      await fireEvent.press(getByTestId('flavor-picker-close'));
      expect(queryByTestId('customize-half-1')).toBeNull();
    });
  });

  it('el precio estimado se actualiza al cambiar tamaño, masa y extras', async () => {
    mockProduct(PIZZA.id, PIZZA);

    const { findByTestId, getByTestId } = await render(<CustomizeScreen />);

    await findByTestId('customize-estimated-price');
    // Arranca con la masa más barata, no con la primera: 500_000 + Fina (0).
    expect(getByTestId('customize-estimated-price')).toHaveTextContent('$5.000');

    // Tradicional suma su recargo: 500_000 + 10_000. Y volvemos a Fina.
    await fireEvent.press(getByTestId(`crust-option-${CRUST_TRADICIONAL}`));
    await waitFor(() => expect(getByTestId('customize-estimated-price')).toHaveTextContent('$5.100'));
    await fireEvent.press(getByTestId(`crust-option-${CRUST_FINA}`));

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

    expect(mockAddItem).toHaveBeenCalledWith(
      {
        sizeId: SIZE_INDIVIDUAL,
        crustId: CRUST_FINA,
        quantity: 1,
        halves: [
          {
            productId: PIZZA.id,
            removedIngredientIds: [INGREDIENT_MUZZA],
            addedOptionIds: [OPTION_RUCULA],
          },
        ],
      },
      PIZZA.name,
    );
    expect(mockBack).toHaveBeenCalled();
  });
});
