import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { Session, Role } from '../../../lib/auth/session';
import type { StockIngredient, StockMovement } from '../../../lib/stock/types';
import StockPage from './page';

const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

const TOKEN = 't0k3n';

function aSession(role: Role): Session {
  return {
    accessToken: TOKEN,
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: 'ana@pizzeria.com', name: 'Ana', role },
  };
}

function insumo(overrides: Partial<StockIngredient> = {}): StockIngredient {
  return {
    ingredientId: 'ing-1',
    name: 'Harina',
    unit: 'kg',
    stockQuantity: '10.000',
    minStock: '2.000',
    belowMinimum: false,
    costPerUnitCents: 150_00,
    lastPurchaseCostCents: 150_00,
    archived: false,
    unitLocked: false,
    ...overrides,
  };
}

function movimiento(overrides: Partial<StockMovement> = {}): StockMovement {
  return {
    id: 'mov-1',
    ingredientId: 'ing-1',
    ingredientName: 'Harina',
    type: 'purchase',
    quantity: '5.000',
    reason: null,
    orderNumber: null,
    createdByName: 'Admin',
    unitCostCents: 15000,
    createdAt: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

/** Responde `/admin/inventory/ingredients` distinto según `includeArchived`. */
function mockIngredients(active: StockIngredient[], archived: StockIngredient[] = []) {
  server.use(
    http.get('*/admin/inventory/ingredients', ({ request }) => {
      const url = new URL(request.url);
      const includeArchived = url.searchParams.get('includeArchived') === 'true';
      return HttpResponse.json(includeArchived ? [...active, ...archived] : active);
    }),
  );
}

function mockMovements(movements: StockMovement[]) {
  server.use(http.get('*/admin/inventory/movements/detailed', () => HttpResponse.json(movements)));
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <StockPage />
      </SessionGate>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
  // Historial vacío por defecto: los tests que no les importa el panel/feed
  // de movimientos no necesitan mockearlo explícitamente.
  mockMovements([]);
});

afterEach(() => {
  clearSession();
});

describe('/stock', () => {
  it('un usuario staff no ve la pantalla', async () => {
    saveSession(aSession('staff'));
    const ingredientsSpy = vi.fn();
    server.use(
      http.get('*/admin/inventory/ingredients', () => {
        ingredientsSpy();
        return HttpResponse.json([]);
      }),
    );

    renderPage();

    expect(await screen.findByText(/no tenés permiso/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stock' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nuevo insumo' })).not.toBeInTheDocument();

    // Le da tiempo a cualquier llamado que pudiera haber quedado en vuelo.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ingredientsSpy).not.toHaveBeenCalled();
  });

  it('el buscador filtra la tabla por nombre', async () => {
    saveSession(aSession('admin'));
    mockIngredients([insumo({ ingredientId: 'ing-1', name: 'Harina' }), insumo({ ingredientId: 'ing-2', name: 'Muzzarella' })]);

    renderPage();

    await screen.findByText('Harina');
    expect(screen.getByText('Muzzarella')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Buscar insumo'), { target: { value: 'harin' } });

    expect(screen.getByText('Harina')).toBeInTheDocument();
    expect(screen.queryByText('Muzzarella')).not.toBeInTheDocument();
  });

  it('el filtro de bajo mínimo deja solo los que están por debajo', async () => {
    saveSession(aSession('admin'));
    mockIngredients([
      insumo({ ingredientId: 'ing-1', name: 'Harina', belowMinimum: true, stockQuantity: '1.000', minStock: '2.000' }),
      insumo({ ingredientId: 'ing-2', name: 'Muzzarella', belowMinimum: false }),
    ]);

    renderPage();

    await screen.findByText('Harina');
    expect(screen.getByText('Muzzarella')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Por debajo del mínimo'));

    expect(screen.getByText('Harina')).toBeInTheDocument();
    expect(screen.queryByText('Muzzarella')).not.toBeInTheDocument();
  });

  it('el filtro de archivados los muestra y permite reactivar', async () => {
    saveSession(aSession('admin'));
    mockIngredients(
      [insumo({ ingredientId: 'ing-1', name: 'Harina' })],
      [insumo({ ingredientId: 'ing-2', name: 'Muzzarella', archived: true })],
    );
    let restoreCalled = false;
    server.use(
      http.post('*/admin/ingredients/ing-2/restore', () => {
        restoreCalled = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    renderPage();

    await screen.findByText('Harina');
    expect(screen.queryByText('Muzzarella')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Mostrar archivados'));

    await screen.findByText('Muzzarella');

    fireEvent.click(screen.getByText('Muzzarella'));

    const editButton = await screen.findByRole('button', { name: 'Editar' });
    fireEvent.click(editButton);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Archivar' })).not.toBeInTheDocument();
    const reactivarButton = within(dialog).getByRole('button', { name: 'Reactivar' });

    fireEvent.click(reactivarButton);

    await waitFor(() => expect(restoreCalled).toBe(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('elegir una fila abre el panel de ese insumo', async () => {
    saveSession(aSession('admin'));
    mockIngredients([insumo({ ingredientId: 'ing-1', name: 'Harina' })]);

    renderPage();

    await screen.findByText('Harina');
    fireEvent.click(screen.getByText('Harina'));

    expect(await screen.findByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(screen.getByLabelText('Cantidad')).toBeInTheDocument();
  });

  it('la pestaña de movimientos muestra el historial global', async () => {
    saveSession(aSession('admin'));
    mockIngredients([insumo({ ingredientId: 'ing-1', name: 'Harina' })]);
    mockMovements([
      movimiento({ id: 'mov-1', ingredientId: 'ing-1', ingredientName: 'Harina' }),
      movimiento({ id: 'mov-2', ingredientId: 'ing-2', ingredientName: 'Muzzarella' }),
    ]);

    renderPage();

    await screen.findByText('Harina');

    fireEvent.click(screen.getByRole('tab', { name: 'Movimientos' }));

    const feed = await screen.findByLabelText('Historial de movimientos');
    expect(within(feed).getByText('Muzzarella')).toBeInTheDocument();
  });
});
