import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { ComboEditor } from './combo-editor';
import type { AdminComboDto } from '../../lib/marketing/types';

// Mismo motivo que el resto de `components/**/*.test.tsx`: `apiFetch`
// necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

const PRODUCTS = [
  {
    id: 'prod-1',
    categoryId: 'cat-1',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 5_00,
    activeSizeCount: 2,
  },
  {
    id: 'prod-2',
    categoryId: 'cat-1',
    categoryName: 'Pizzas',
    name: 'Napolitana',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 5_50,
    activeSizeCount: 2,
  },
];

const SIZES = [
  { id: 'size-1', name: 'Chica', sortOrder: 1 },
  { id: 'size-2', name: 'Grande', sortOrder: 2 },
];

const CRUSTS = [
  {
    id: 'crust-1',
    name: 'Tradicional',
    prices: [
      { sizeId: 'size-1', extraPriceCents: 0 },
      { sizeId: 'size-2', extraPriceCents: 300 },
    ],
  },
  {
    id: 'crust-2',
    name: 'Integral',
    prices: [
      { sizeId: 'size-1', extraPriceCents: 50 },
      { sizeId: 'size-2', extraPriceCents: 350 },
    ],
  },
];

/** Catálogo que `ComboEditor` fetchea por su cuenta (productos, tamaños, masas) — sin esto los selectores de ítems nunca tienen opciones. */
function mockCatalog() {
  server.use(
    http.get('*/admin/products', () => HttpResponse.json(PRODUCTS)),
    http.get('*/admin/sizes', () => HttpResponse.json(SIZES)),
    http.get('*/admin/crusts', () => HttpResponse.json(CRUSTS)),
  );
}

function combo(overrides: Partial<AdminComboDto> = {}): AdminComboDto {
  return {
    id: 'combo-1',
    name: 'Combo Familiar',
    priceCents: 15_000,
    active: true,
    items: [{ productId: 'prod-1', sizeId: 'size-1', crustId: 'crust-1', quantity: 1 }],
    ...overrides,
  };
}

function renderEditor(overrides: { combo?: AdminComboDto | null } = {}) {
  mockCatalog();
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComboEditor token={TOKEN} combo={overrides.combo ?? null} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

async function waitForCatalogReady() {
  await waitFor(() => expect(screen.getByRole('button', { name: '+ agregar ítem' })).toBeEnabled());
}

describe('ComboEditor', () => {
  it('no deja guardar un combo sin ítems', async () => {
    const { onClose } = renderEditor();

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Combo Nuevo' } });
    fireEvent.change(screen.getByLabelText('Precio'), { target: { value: '100' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('Agregá al menos un ítem.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  // El diseño exige que el mismo producto pueda aparecer dos veces con masas
  // distintas — `items` nunca se dedupea por `productId`.
  it('permite el mismo producto dos veces en masas distintas', async () => {
    let createBody: unknown = null;
    server.use(
      http.post('*/admin/combos', async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json(combo());
      }),
    );

    const { onClose } = renderEditor();
    await waitForCatalogReady();

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Combo Doble' } });
    fireEvent.change(screen.getByLabelText('Precio'), { target: { value: '200' } });

    const addButton = screen.getByRole('button', { name: '+ agregar ítem' });
    fireEvent.click(addButton);
    fireEvent.click(addButton);

    // Las dos filas arrancan con el mismo producto por defecto (el primero
    // del catálogo) — sólo se cambia la masa de la segunda fila, para que la
    // única diferencia entre ambas sea justamente la masa.
    fireEvent.change(screen.getByLabelText('Masa ítem 2'), { target: { value: 'crust-2' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(createBody).toMatchObject({
      items: [
        { productId: 'prod-1', sizeId: 'size-1', crustId: 'crust-1', quantity: 1 },
        { productId: 'prod-1', sizeId: 'size-1', crustId: 'crust-2', quantity: 1 },
      ],
    });
  });

  // Regresión del diseño: `CatalogAdminController.updateCombo` no tiene la
  // guarda de "body sin campos reconocidos" que sí tienen los otros tres ABM
  // — un `PATCH` vacío cae a los valores actuales y devuelve 200 sin avisar
  // nada. El formulario tiene que impedir ese guardado por su cuenta.
  it('impide el guardado sin cambios en vez de mandar un PATCH vacío', async () => {
    let patchCalled = false;
    server.use(
      http.patch('*/admin/combos/:id', async () => {
        patchCalled = true;
        return HttpResponse.json(combo());
      }),
    );

    const existingCombo = combo();
    const { onClose } = renderEditor({ combo: existingCombo });
    await screen.findByLabelText('Nombre');

    expect(screen.getByText('No hay cambios para guardar.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(patchCalled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  // `items` viaja siempre como la lista completa actual, nunca como un diff
  // contra lo que había al abrir el editor.
  it('manda items como reemplazo completo de la lista', async () => {
    let patchBody: unknown = null;
    const existingCombo = combo({
      items: [
        { productId: 'prod-1', sizeId: 'size-1', crustId: 'crust-1', quantity: 1 },
        { productId: 'prod-2', sizeId: 'size-2', crustId: 'crust-2', quantity: 2 },
      ],
    });
    server.use(
      http.patch('*/admin/combos/:id', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json(existingCombo);
      }),
    );

    const { onClose } = renderEditor({ combo: existingCombo });
    await screen.findByLabelText('Nombre');

    // Sólo se toca la cantidad del segundo ítem.
    fireEvent.change(screen.getByLabelText('Cantidad ítem 2'), { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patchBody).toMatchObject({
      items: [
        { productId: 'prod-1', sizeId: 'size-1', crustId: 'crust-1', quantity: 1 },
        { productId: 'prod-2', sizeId: 'size-2', crustId: 'crust-2', quantity: 5 },
      ],
    });
  });
});
