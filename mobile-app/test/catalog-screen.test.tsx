import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { needsCustomization } from '@/lib/catalog/needs-customization';
import type { ProductCustomizationDto, PublicCatalogDto } from '@/types/api';

import { server } from './server';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const mockAddItem = jest.fn();
const mockAddCombo = jest.fn();
jest.mock('@/store/cart', () => ({
  ...jest.requireActual('@/store/cart'),
  useCart: () => ({
    cart: { items: [], comboIds: [], zoneId: null },
    lastAdded: null,
    clearLastAdded: jest.fn(),
    addItem: mockAddItem,
    addCombo: mockAddCombo,
  }),
}));

// Importado después de los jest.mock de arriba — la pantalla depende de
// expo-router y store/cart, ambos interceptados.
// eslint-disable-next-line import/first
import CatalogScreen from '@/app/(customer)/catalog/index';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const SODA: PublicCatalogDto['categories'][number]['products'][number] = {
  id: 'product-soda',
  name: 'Gaseosa Línea',
  description: 'Bien fría, 500ml.',
  imageThumbUrl: null,
  allowsHalves: false,
  fromPriceCents: 150_000,
};

const PIZZA: PublicCatalogDto['categories'][number]['products'][number] = {
  id: 'product-pizza',
  name: 'Muzzarella',
  description: 'Clásica, con aceitunas.',
  imageThumbUrl: 'https://cdn.example.com/muzzarella-thumb.jpg',
  allowsHalves: true,
  fromPriceCents: 900_000,
};

const CATALOG: PublicCatalogDto = {
  categories: [
    { id: 'category-bebidas', name: 'Bebidas', products: [SODA] },
    { id: 'category-pizzas', name: 'Pizzas', products: [PIZZA] },
  ],
  combos: [
    {
      id: 'combo-familiar',
      name: 'Combo familiar',
      priceCents: 1_500_000,
      items: [
        { productName: 'Muzzarella', sizeName: 'Familiar', crustName: 'Tradicional', quantity: 1 },
        { productName: 'Gaseosa Línea', sizeName: 'Única', crustName: 'Sin masa', quantity: 2 },
      ],
    },
  ],
};

// Dato clave del catálogo real (seed del backend): TODO producto tiene
// siempre al menos una masa — la gaseosa usa la masa especial "Sin masa"
// (extraPriceCents: 0) con el tamaño único "Única", nunca `crusts: []`.
const SODA_DETAIL: ProductCustomizationDto = {
  id: 'product-soda',
  name: 'Gaseosa Línea',
  description: 'Bien fría, 500ml.',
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

const PIZZA_DETAIL: ProductCustomizationDto = {
  id: 'product-pizza',
  name: 'Muzzarella',
  description: 'Clásica, con aceitunas.',
  imageUrl: 'https://cdn.example.com/muzzarella.jpg',
  imageThumbUrl: 'https://cdn.example.com/muzzarella-thumb.jpg',
  allowsHalves: true,
  sizes: [
    { id: 'size-individual', name: 'Individual', priceCents: 500_000 },
    { id: 'size-familiar', name: 'Familiar', priceCents: 900_000 },
  ],
  crusts: [
    {
      id: 'crust-tradicional',
      name: 'Tradicional',
      prices: [
        { sizeId: 'size-individual', sizeName: 'Individual', extraPriceCents: 10_000 },
        { sizeId: 'size-familiar', sizeName: 'Familiar', extraPriceCents: 25_000 },
      ],
    },
  ],
  ingredients: [
    {
      id: 'ingredient-muzza',
      name: 'Muzzarella',
      perSize: [
        { sizeId: 'size-individual', removable: true },
        { sizeId: 'size-familiar', removable: true },
      ],
    },
  ],
  modifierGroups: [
    {
      id: 'group-extras',
      name: 'Extras',
      minSelect: 0,
      maxSelect: 3,
      options: [],
    },
  ],
};

function mockCatalog(catalog: PublicCatalogDto = CATALOG) {
  server.use(http.get(url('/catalog'), () => HttpResponse.json(catalog)));
}

function mockProductDetail(id: string, detail: ProductCustomizationDto) {
  server.use(
    http.get(url(`/catalog/products/${id}`), () => HttpResponse.json(detail)),
  );
}

beforeEach(() => {
  mockPush.mockClear();
  mockAddItem.mockClear();
  mockAddCombo.mockClear();
});

const SECOND_CRUST: ProductCustomizationDto['crusts'][number] = {
  id: 'crust-otra',
  name: 'Otra',
  prices: [{ sizeId: 'size-unica', sizeName: 'Única', extraPriceCents: 0 }],
};

describe('needsCustomization', () => {
  it('es false para un producto sin personalización (una gaseosa)', () => {
    expect(needsCustomization(SODA_DETAIL)).toBe(false);
  });

  it('es true para un producto con personalización (una pizza)', () => {
    expect(needsCustomization(PIZZA_DETAIL)).toBe(true);
  });

  it('es true si hay más de un tamaño, aunque no haya removibles ni extras', () => {
    expect(
      needsCustomization({
        ...SODA_DETAIL,
        sizes: [...SODA_DETAIL.sizes, { id: 'size-grande', name: 'Grande', priceCents: 200_000 }],
      }),
    ).toBe(true);
  });

  it('es true si hay más de una masa', () => {
    expect(
      needsCustomization({
        ...SODA_DETAIL,
        crusts: [...SODA_DETAIL.crusts, SECOND_CRUST],
      }),
    ).toBe(true);
  });

  it('una masa sin precio para el único tamaño no cuenta: no se puede elegir', () => {
    expect(
      needsCustomization({ ...SODA_DETAIL, crusts: [...SODA_DETAIL.crusts, { ...SECOND_CRUST, prices: [] }] }),
    ).toBe(false);
  });

  it('es true si algún ingrediente es removible en algún tamaño, aunque sea uno solo', () => {
    expect(
      needsCustomization({
        ...SODA_DETAIL,
        ingredients: [{ id: 'ingredient-hielo', name: 'Hielo', perSize: [{ sizeId: 'size-unica', removable: true }] }],
      }),
    ).toBe(true);
  });

  it('un grupo de extras cuenta sólo si tiene alguna opción con precio para el único tamaño', () => {
    const withGroupPricedFor = (sizeId: string, minSelect = 0): ProductCustomizationDto => ({
      ...SODA_DETAIL,
      modifierGroups: [
        {
          id: 'group-global',
          name: 'Extras',
          minSelect,
          maxSelect: 1,
          options: [
            { id: 'option-1', name: 'Hielo', prices: [{ sizeId, sizeName: sizeId, priceCents: 0 }], rules: [] },
          ],
        },
      ],
    });

    expect(needsCustomization(withGroupPricedFor('size-unica'))).toBe(true);
    // Un grupo global pensado para pizzas no abre una pantalla vacía para una gaseosa.
    expect(needsCustomization(withGroupPricedFor('size-familiar'))).toBe(false);
    // Salvo que sea obligatorio: el servidor lo rechazaría, y el detalle lo explica.
    expect(needsCustomization(withGroupPricedFor('size-familiar', 1))).toBe(true);
  });
});

describe('CatalogScreen', () => {
  it('muestra la animación de carga mientras llega el catálogo', async () => {
    let resolveCatalog!: () => void;
    server.use(
      http.get(
        url('/catalog'),
        () =>
          new Promise((resolve) => {
            resolveCatalog = () => resolve(HttpResponse.json(CATALOG));
          }),
      ),
    );

    const { getByTestId, findByText } = await render(<CatalogScreen />);

    expect(getByTestId('catalog-loading')).toBeOnTheScreen();

    resolveCatalog();
    await findByText('Bebidas');
  });

  it('muestra las categorías con sus productos: nombre, descripción y "desde" + fromPriceCents', async () => {
    mockCatalog();

    const { findByText, findAllByText, getByTestId } = await render(<CatalogScreen />);

    await findByText('Bebidas');
    await findByText('Pizzas');
    await findByText(SODA.name);
    await findByText(SODA.description!);
    await findByText(PIZZA.name);
    await findByText(PIZZA.description!);

    const sodaCard = getByTestId(`catalog-product-${SODA.id}`);
    expect(sodaCard).toBeOnTheScreen();
    expect(getByTestId(`catalog-category-${'category-bebidas'}`)).toBeOnTheScreen();

    // El prefijo "desde" se muestra como texto junto al precio, no
    // hardcodeado dentro del número — una vez por cada tarjeta.
    const desdeLabels = await findAllByText('desde');
    expect(desdeLabels).toHaveLength(2);
  });

  it('los combos aparecen en su propia sección con lo que incluyen', async () => {
    mockCatalog();

    const { findByText, getByTestId } = await render(<CatalogScreen />);

    await findByText('Combo familiar');
    expect(getByTestId('catalog-combos-section')).toBeOnTheScreen();
    expect(getByTestId(`catalog-combo-${'combo-familiar'}`)).toBeOnTheScreen();

    await findByText(/1x Muzzarella \(Familiar, Tradicional\)/);
    await findByText(/2x Gaseosa Línea \(Única, Sin masa\)/);
  });

  it('un combo se agrega al carrito desde su tarjeta', async () => {
    mockCatalog();

    const { findByTestId } = await render(<CatalogScreen />);
    await fireEvent.press(await findByTestId('catalog-combo-combo-familiar-add'));

    expect(mockAddCombo).toHaveBeenCalledWith('combo-familiar', 'Combo familiar');
  });

  it('producto sin foto: se renderiza el placeholder de marca con el mismo recorte y tamaño que uno con foto', async () => {
    mockCatalog();

    const { findByText, getByTestId } = await render(<CatalogScreen />);

    await findByText(SODA.name);

    // La gaseosa no tiene `imageThumbUrl` -> placeholder; la pizza sí tiene
    // -> imagen real.
    const sodaPlaceholder = getByTestId(`catalog-product-${SODA.id}-photo-placeholder`);
    const pizzaImage = getByTestId(`catalog-product-${PIZZA.id}-photo-image`);
    expect(sodaPlaceholder).toBeOnTheScreen();
    expect(pizzaImage).toBeOnTheScreen();

    // El marco que las contiene (tamaño/recorte) es el mismo `View`/`style`
    // en los dos casos — ningún producto se ve distinto sólo por no tener
    // foto.
    const sodaFrame = getByTestId(`catalog-product-${SODA.id}-photo`);
    const pizzaFrame = getByTestId(`catalog-product-${PIZZA.id}-photo`);
    expect(sodaFrame.props.style).toEqual(pizzaFrame.props.style);
  });

  it('tocar una gaseosa (sin personalización) la agrega al carrito de un toque, sin abrir el detalle', async () => {
    mockCatalog();
    mockProductDetail(SODA.id, SODA_DETAIL);

    const { findByText, getByTestId } = await render(<CatalogScreen />);

    await findByText(SODA.name);
    await fireEvent.press(getByTestId(`catalog-product-${SODA.id}`));

    await waitFor(() =>
      expect(mockAddItem).toHaveBeenCalledWith(
        {
          sizeId: 'size-unica',
          crustId: 'crust-sin-masa',
          quantity: 1,
          halves: [{ productId: SODA.id, removedIngredientIds: [], addedOptionIds: [] }],
        },
        SODA.name,
      ),
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('tocar una pizza (necesita personalización) abre el detalle y no la agrega sola al carrito', async () => {
    mockCatalog();
    mockProductDetail(PIZZA.id, PIZZA_DETAIL);

    const { findByText, getByTestId } = await render(<CatalogScreen />);

    await findByText(PIZZA.name);
    await fireEvent.press(getByTestId(`catalog-product-${PIZZA.id}`));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`/(customer)/product/${PIZZA.id}/customize`));
    expect(mockAddItem).not.toHaveBeenCalled();
  });

  it('mientras carga el catálogo hay estado de carga, y un fallo ofrece reintentar', async () => {
    let respondWithError: (() => void) | undefined;
    server.use(
      http.get(
        url('/catalog'),
        () =>
          new Promise((resolve) => {
            respondWithError = () =>
              resolve(HttpResponse.json({ statusCode: 500, message: 'Error interno' }, { status: 500 }));
          }),
      ),
    );

    const { getByText, getByTestId, findByText } = await render(<CatalogScreen />);

    expect(getByText(/cargando/i)).toBeOnTheScreen();

    respondWithError?.();
    await findByText(/no se pudo cargar/i);

    mockCatalog();
    await fireEvent.press(getByTestId('catalog-retry-button'));

    await waitFor(() => expect(getByText('Bebidas')).toBeOnTheScreen());
  });
});
