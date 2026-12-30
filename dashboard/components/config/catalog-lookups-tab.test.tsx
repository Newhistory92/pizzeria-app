import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../test/msw/server';
import { CatalogLookupsTab } from './catalog-lookups-tab';
import type { CategoryOption, SizeOption } from '../../lib/products/types';

/** "Agregar"/"Editar"/"Borrar" existen en las dos secciones — hay que acotar la búsqueda a una. */
function categoriesSection(): HTMLElement {
  return screen.getByText('Categorías').closest('section') as HTMLElement;
}

function sizesSection(): HTMLElement {
  return screen.getByText('Tamaños').closest('section') as HTMLElement;
}

const TOKEN = 't0k3n';

function makeCategory(overrides: Partial<CategoryOption> = {}): CategoryOption {
  return { id: 'cat-1', name: 'Pizzas', sortOrder: 0, active: true, ...overrides };
}

function makeSize(overrides: Partial<SizeOption> = {}): SizeOption {
  return { id: 'size-1', name: 'Grande', sortOrder: 0, ...overrides };
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
}

function renderTab(overrides: { categories?: CategoryOption[]; sizes?: SizeOption[] } = {}) {
  const categories = overrides.categories ?? [makeCategory()];
  const sizes = overrides.sizes ?? [makeSize()];
  server.use(
    http.get('*/admin/categories', () => HttpResponse.json(categories)),
    http.get('*/admin/sizes', () => HttpResponse.json(sizes)),
  );

  const queryClient = createQueryClient();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <CatalogLookupsTab token={TOKEN} />
    </QueryClientProvider>,
  );
  return { ...utils, queryClient };
}

describe('CatalogLookupsTab', () => {
  it('lista categorías y tamaños con su orden', async () => {
    renderTab({
      categories: [makeCategory({ name: 'Bebidas', sortOrder: 1, active: false })],
      sizes: [makeSize({ name: 'Individual', sortOrder: 2 })],
    });

    expect(await screen.findByText('Bebidas')).toBeInTheDocument();
    expect(screen.getByText('Inactiva')).toBeInTheDocument();
    expect(screen.getByText('Individual')).toBeInTheDocument();
    expect(screen.getAllByText(/Orden:/).length).toBeGreaterThanOrEqual(2);
  });

  it('crea una categoría nueva', async () => {
    renderTab({ categories: [] });
    await screen.findByText(/todavía no hay categorías/i);

    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/categories', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(makeCategory({ id: 'cat-new', name: 'Postres', sortOrder: 5 }));
      }),
    );

    fireEvent.change(screen.getByLabelText('Nombre de la categoría'), { target: { value: 'Postres' } });
    fireEvent.change(screen.getByLabelText('Orden de la categoría'), { target: { value: '5' } });
    fireEvent.click(within(categoriesSection()).getByRole('button', { name: 'Agregar' }));

    await waitFor(() => expect(capturedBody).toEqual({ name: 'Postres', sortOrder: 5 }));
  });

  it('no manda el alta de categoría sin nombre', async () => {
    renderTab({ categories: [] });
    await screen.findByText(/todavía no hay categorías/i);

    let posted = false;
    server.use(
      http.post('*/admin/categories', () => {
        posted = true;
        return HttpResponse.json(makeCategory());
      }),
    );

    fireEvent.click(within(categoriesSection()).getByRole('button', { name: 'Agregar' }));

    expect(await screen.findByText('Ingresá un nombre.')).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it('edita nombre y orden de una categoría', async () => {
    const category = makeCategory({ name: 'Pizzas', sortOrder: 0 });
    renderTab({ categories: [category] });
    await screen.findByText('Pizzas');

    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/categories/cat-1', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ ...category, name: 'Pizzas especiales', sortOrder: 3 });
      }),
    );

    fireEvent.click(within(categoriesSection()).getByRole('button', { name: 'Editar' }));
    fireEvent.change(screen.getByLabelText('Nombre de Pizzas'), { target: { value: 'Pizzas especiales' } });
    fireEvent.change(screen.getByLabelText('Orden de Pizzas'), { target: { value: '3' } });
    fireEvent.click(within(categoriesSection()).getByRole('button', { name: 'Guardar' }));

    await waitFor(() =>
      expect(capturedBody).toEqual({ name: 'Pizzas especiales', sortOrder: 3 }),
    );
  });

  it('desactiva y reactiva una categoría', async () => {
    const category = makeCategory({ active: true });
    const sharedCategories: CategoryOption[] = [category];
    renderTab({ categories: sharedCategories });
    await screen.findByText('Pizzas');

    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/categories/cat-1', async ({ request }) => {
        capturedBody = await request.json();
        sharedCategories[0] = { ...sharedCategories[0], active: false };
        return HttpResponse.json(sharedCategories[0]);
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));

    await waitFor(() => expect(capturedBody).toEqual({ active: false }));
    await screen.findByRole('button', { name: 'Reactivar' });
  });

  it('borra una categoría al confirmar', async () => {
    renderTab({ categories: [makeCategory()] });
    await screen.findByText('Pizzas');

    let deleted = false;
    server.use(
      http.delete('*/admin/categories/cat-1', () => {
        deleted = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    fireEvent.click(within(categoriesSection()).getByRole('button', { name: 'Borrar' }));
    fireEvent.click(await within(categoriesSection()).findByRole('button', { name: 'Confirmar borrado' }));

    await waitFor(() => expect(deleted).toBe(true));
  });

  it('muestra el 409 del backend al borrar una categoría en uso', async () => {
    renderTab({ categories: [makeCategory()] });
    await screen.findByText('Pizzas');

    server.use(
      http.delete('*/admin/categories/cat-1', () =>
        HttpResponse.json({ message: 'La categoría Pizzas tiene productos cargados.' }, { status: 409 }),
      ),
    );

    fireEvent.click(within(categoriesSection()).getByRole('button', { name: 'Borrar' }));
    fireEvent.click(await within(categoriesSection()).findByRole('button', { name: 'Confirmar borrado' }));

    expect(await screen.findByText('La categoría Pizzas tiene productos cargados.')).toBeInTheDocument();
  });

  it('crea y borra un tamaño', async () => {
    // Mismo patrón `sharedEntries` que `staff-tab.test.tsx`: GET/POST/DELETE
    // leen y escriben el mismo array, así el refetch que dispara la
    // invalidación ve el estado post-mutación real.
    const sharedSizes: SizeOption[] = [];
    renderTab({ categories: [], sizes: sharedSizes });
    await screen.findByText(/todavía no hay tamaños/i);

    let capturedBody: unknown = null;
    server.use(
      http.get('*/admin/sizes', () => HttpResponse.json(sharedSizes)),
      http.post('*/admin/sizes', async ({ request }) => {
        capturedBody = await request.json();
        const created = makeSize({ id: 'size-new', name: 'Chica' });
        sharedSizes.push(created);
        return HttpResponse.json(created);
      }),
    );

    fireEvent.change(screen.getByLabelText('Nombre del tamaño'), { target: { value: 'Chica' } });
    fireEvent.click(within(sizesSection()).getByRole('button', { name: 'Agregar' }));

    await waitFor(() => expect(capturedBody).toEqual({ name: 'Chica', sortOrder: 0 }));
    await screen.findByText('Chica');

    let deleted = false;
    server.use(
      http.delete('*/admin/sizes/size-new', () => {
        deleted = true;
        sharedSizes.length = 0;
        return HttpResponse.json({ ok: true });
      }),
    );

    fireEvent.click(within(sizesSection()).getByRole('button', { name: 'Borrar' }));
    fireEvent.click(await within(sizesSection()).findByRole('button', { name: 'Confirmar borrado' }));

    await waitFor(() => expect(deleted).toBe(true));
  });
});
