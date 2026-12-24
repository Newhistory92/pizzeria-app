import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { RewardEditor } from './reward-editor';
import type { AdminLoyaltyRewardDto } from '../../lib/marketing/types';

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
];

const SIZES = [
  { id: 'size-1', name: 'Chica', sortOrder: 1 },
  { id: 'size-2', name: 'Grande', sortOrder: 2 },
];

/** `crust-1` sólo tiene precio para `size-1` — a propósito, para poder probar el par sin precio sin tocar nada más que "Tamaño". */
const CRUSTS = [
  { id: 'crust-1', name: 'Tradicional', prices: [{ sizeId: 'size-1', extraPriceCents: 0 }] },
  {
    id: 'crust-2',
    name: 'Integral',
    prices: [
      { sizeId: 'size-1', extraPriceCents: 50 },
      { sizeId: 'size-2', extraPriceCents: 350 },
    ],
  },
];

/** Catálogo que `RewardEditor` fetchea por su cuenta (productos, tamaños, masas con precios). */
function mockCatalog() {
  server.use(
    http.get('*/admin/products', () => HttpResponse.json(PRODUCTS)),
    http.get('*/admin/sizes', () => HttpResponse.json(SIZES)),
    http.get('*/admin/crusts', () => HttpResponse.json(CRUSTS)),
  );
}

function premio(overrides: Partial<AdminLoyaltyRewardDto> = {}): AdminLoyaltyRewardDto {
  return {
    id: 'reward-1',
    name: 'Pizza gratis',
    stampsRequired: 10,
    description: 'Una pizza grande gratis',
    productId: 'prod-1',
    sizeId: 'size-1',
    crustId: 'crust-1',
    active: true,
    ...overrides,
  };
}

function renderEditor(overrides: { reward?: AdminLoyaltyRewardDto | null } = {}) {
  mockCatalog();
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RewardEditor token={TOKEN} reward={overrides.reward ?? null} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

async function waitForCatalogReady() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled());
}

/** Completa lo mínimo para que `handleSave` no bloquee por los otros campos (deja masa/tamaño/producto como estén). */
function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Pizza gratis' } });
  fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Una pizza grande gratis' } });
  fireEvent.change(screen.getByLabelText('Sellos requeridos'), { target: { value: '10' } });
}

describe('RewardEditor', () => {
  // Pre-validación local (diseño Task 13): usa los precios reales de
  // `GET /admin/crusts` para avisar ANTES de mandar, en vez de depender del
  // 400 de `assertRewardPriceable`. `crust-1` (el default) sólo tiene precio
  // para `size-1` — elegir "Grande" (`size-2`) sin cambiar la masa alcanza.
  it('avisa si el par masa/tamaño no tiene precio, antes de mandar', async () => {
    let postCalled = false;
    server.use(
      http.post('*/promotions-admin/rewards', async () => {
        postCalled = true;
        return HttpResponse.json(premio());
      }),
    );

    const { onClose } = renderEditor();
    await waitForCatalogReady();

    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Tamaño'), { target: { value: 'size-2' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(
      await screen.findByText('No hay precio para esta combinación de masa y tamaño.'),
    ).toBeInTheDocument();
    expect(postCalled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  // Los otros dos motivos de `assertRewardPriceable` (producto inexistente/
  // inactivo/borrado, grupo de modificadores obligatorio) no se pueden
  // pre-validar del lado del cliente — si igual vuelven del backend, el
  // formulario los muestra TAL CUAL vienen, nunca parafraseados.
  it('muestra el error de producto con modificadores obligatorios tal cual viene', async () => {
    const message =
      'El producto prod-1 tiene un grupo de modificadores obligatorio y no se puede canjear como premio';
    server.use(http.post('*/promotions-admin/rewards', () => HttpResponse.json({ message }, { status: 400 })));

    const { onClose } = renderEditor();
    await waitForCatalogReady();

    fillRequiredFields();
    // Par (masa, tamaño) por defecto: crust-1/size-1, que sí tiene precio —
    // así el único motivo por el que este guardado puede fallar es el que
    // devuelve el mock de arriba.

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    const alert = await screen.findByText(message);
    expect(alert).toHaveAttribute('role', 'alert');
    expect(onClose).not.toHaveBeenCalled();
  });

  // Revisión (Important 3): `updateReward` corre `assertRewardPriceable`
  // cada vez que CUALQUIERA de productId/sizeId/crustId está presente en el
  // body — si el formulario los mandara siempre, ni destildar "Activo" se
  // podría guardar una vez que el producto dejó de ser canjeable (se pausó,
  // se borró, ganó un grupo de modificadores obligatorio). El par (masa,
  // tamaño) de este premio ya es "inválido" para el catálogo actual
  // (`crust-1` no tiene precio para `size-2`) — si el editor igual
  // re-validara el par al no tocarlo, este guardado fallaría localmente.
  it('al desactivar sin tocar producto/tamaño/masa, el PATCH no los reenvía ni re-valida el precio', async () => {
    let patchBody: unknown = null;
    server.use(
      http.patch('*/promotions-admin/rewards/:id', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json(premio());
      }),
    );

    const existingReward = premio({ sizeId: 'size-2', crustId: 'crust-1' });
    const { onClose } = renderEditor({ reward: existingReward });
    await waitForCatalogReady();

    fireEvent.click(screen.getByLabelText('Activo'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patchBody).not.toHaveProperty('productId');
    expect(patchBody).not.toHaveProperty('sizeId');
    expect(patchBody).not.toHaveProperty('crustId');
    expect(patchBody).toMatchObject({ active: false });
  });

  // Revisión (Important 4): `fetchProducts` no trae productos borrados
  // lógicamente — si el id guardado ya no tiene ningún `<option>` real que
  // lo matchee, el `<select>` no puede caer solo al primer producto del
  // catálogo como si ESE fuera el guardado.
  it('si el producto guardado ya no está en el catálogo, muestra que no está disponible en vez de otro producto', async () => {
    const rewardWithDeletedProduct = premio({ productId: 'prod-borrado' });

    renderEditor({ reward: rewardWithDeletedProduct });
    await waitForCatalogReady();

    const select = screen.getByLabelText('Producto') as HTMLSelectElement;
    expect(select.value).toBe('prod-borrado');
    expect(screen.getByText('Producto no disponible')).toBeInTheDocument();
  });
});
