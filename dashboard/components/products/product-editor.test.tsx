import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { ProductEditor } from './product-editor';
import type { CategoryOption, ProductDetail, ProductFormInput, SizeOption } from '../../lib/products/types';

const TOKEN = 't0k3n';
const PRODUCT_ID = 'product-1';

const CATEGORIES: CategoryOption[] = [
  { id: 'cat-pizzas', name: 'Pizzas', sortOrder: 0, active: true },
  { id: 'cat-bebidas', name: 'Bebidas', sortOrder: 1, active: true },
];

const SIZES: SizeOption[] = [
  { id: 'size-chica', name: 'Chica', sortOrder: 0 },
  { id: 'size-grande', name: 'Grande', sortOrder: 1 },
  { id: 'size-familiar', name: 'Familiar', sortOrder: 2 },
];

function buildDetail(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
    id: PRODUCT_ID,
    categoryId: 'cat-pizzas',
    name: 'Muzzarella',
    description: null,
    imageUrl: null,
    imageThumbUrl: null,
    allowsHalves: true,
    active: true,
    deletedAt: null,
    sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true }],
    ...overrides,
  };
}

function mockProduct(detail: ProductDetail) {
  server.use(http.get(`*/admin/products/${detail.id}`, () => HttpResponse.json(detail)));
}

function renderEditor(
  opts: {
    productId?: string | null;
    categories?: CategoryOption[];
    sizes?: SizeOption[];
    onClose?: () => void;
  } = {},
) {
  const onClose = opts.onClose ?? vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ProductEditor
        token={TOKEN}
        productId={opts.productId === undefined ? PRODUCT_ID : opts.productId}
        categories={opts.categories ?? CATEGORIES}
        sizes={opts.sizes ?? SIZES}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return { onClose };
}

async function waitForLoaded(nombre = 'Muzzarella') {
  return screen.findByDisplayValue(nombre);
}

describe('ProductEditor', () => {
  it('carga el producto y muestra un renglón por tamaño con su precio', async () => {
    mockProduct(
      buildDetail({
        sizes: [
          { sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true },
          { sizeId: 'size-grande', sizeName: 'Grande', basePriceCents: 650000, active: false },
        ],
      }),
    );
    renderEditor();

    await waitForLoaded();

    expect(screen.getByLabelText('Precio Chica')).toHaveValue('4.500');
    expect(screen.getByLabelText('Precio Grande')).toHaveValue('6.500');
    expect(screen.getByLabelText('A la venta: Chica')).toBeChecked();
    expect(screen.getByLabelText('A la venta: Grande')).not.toBeChecked();
  });

  it('muestra 4.500,50 para un precio de 450050 centavos y lo guarda igual', async () => {
    mockProduct(
      buildDetail({
        sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450050, active: true }],
      }),
    );
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    renderEditor();
    await waitForLoaded();

    expect(screen.getByLabelText('Precio Chica')).toHaveValue('4.500,50');

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).sizes).toEqual([
      { sizeId: 'size-chica', basePriceCents: 450050, active: true },
    ]);
  });

  it('no deja guardar con el nombre vacío', async () => {
    let called = false;
    server.use(
      http.post('*/admin/products', () => {
        called = true;
        return HttpResponse.json({ id: 'new-product' });
      }),
    );
    renderEditor({ productId: null });

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('El nombre es obligatorio.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('marca el renglón del precio inválido y no guarda', async () => {
    let called = false;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, () => {
        called = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Precio inválido.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('exige al menos un tamaño con precio válido', async () => {
    let called = false;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, () => {
        called = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('Precio Chica'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Agregá al menos un tamaño con precio válido.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('deja guardar con todos los tamaños despausados', async () => {
    mockProduct(
      buildDetail({
        sizes: [
          { sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true },
          { sizeId: 'size-grande', sizeName: 'Grande', basePriceCents: 650000, active: true },
        ],
      }),
    );
    let captured: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        captured = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByLabelText('A la venta: Chica'));
    fireEvent.click(screen.getByLabelText('A la venta: Grande'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured).not.toBeNull());
    expect((captured as ProductFormInput).sizes).toEqual([
      { sizeId: 'size-chica', basePriceCents: 450000, active: false },
      { sizeId: 'size-grande', basePriceCents: 650000, active: false },
    ]);
  });

  it('el selector ofrece la categoría inactiva actual del producto', async () => {
    mockProduct(buildDetail({ categoryId: 'cat-postres' }));
    renderEditor({
      categories: [
        ...CATEGORIES,
        { id: 'cat-postres', name: 'Postres', sortOrder: 2, active: false },
      ],
    });
    await waitForLoaded();

    const select = screen.getByLabelText('Categoría') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((option) => option.value);
    expect(optionValues).toContain('cat-postres');
    expect(select.value).toBe('cat-postres');
  });

  it('"+ agregar tamaño" sólo ofrece los tamaños que al producto le faltan', async () => {
    mockProduct(
      buildDetail({
        sizes: [{ sizeId: 'size-chica', sizeName: 'Chica', basePriceCents: 450000, active: true }],
      }),
    );
    renderEditor();
    await waitForLoaded();

    const addSelect = screen.getByLabelText('+ agregar tamaño') as HTMLSelectElement;
    const optionValues = Array.from(addSelect.options).map((option) => option.value).filter(Boolean);
    expect(optionValues).toEqual(['size-grande', 'size-familiar']);

    fireEvent.change(addSelect, { target: { value: 'size-grande' } });

    expect(screen.getByLabelText('Precio Grande')).toBeInTheDocument();
    const addSelectAfter = screen.getByLabelText('+ agregar tamaño') as HTMLSelectElement;
    const optionValuesAfter = Array.from(addSelectAfter.options).map((option) => option.value).filter(Boolean);
    expect(optionValuesAfter).toEqual(['size-familiar']);
  });

  it('guarda "Disponible para la venta" con PATCH /admin/products/:id, no con el de availability', async () => {
    let availabilityCalled = false;
    let patchBody: unknown = null;
    server.use(
      http.patch(`*/admin/products/${PRODUCT_ID}/availability`, () => {
        availabilityCalled = true;
        return HttpResponse.json({ ok: true });
      }),
      http.patch(`*/admin/products/${PRODUCT_ID}`, async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail({ active: true }));
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByLabelText('Disponible para la venta'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(patchBody).not.toBeNull());
    expect((patchBody as ProductFormInput).active).toBe(false);
    expect(availabilityCalled).toBe(false);
  });

  it('eliminar pide confirmación antes de llamar al backend', async () => {
    let deleteCalled = false;
    server.use(
      http.delete(`*/admin/products/${PRODUCT_ID}`, () => {
        deleteCalled = true;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockProduct(buildDetail());
    renderEditor();
    await waitForLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(deleteCalled).toBe(false);
    expect(screen.getByText('¿Eliminar este producto? No se puede deshacer.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminación' }));

    await waitFor(() => expect(deleteCalled).toBe(true));
  });
});
