import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { IngredientPanel } from './ingredient-panel';
import type { StockIngredient, StockMovement } from '../../lib/stock/types';

// Mismo motivo que `ingredient-table.test.tsx`/`use-stock.test.tsx`: `apiFetch`
// necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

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

function mockMovements(movements: StockMovement[]) {
  server.use(
    http.get('*/admin/inventory/movements/detailed', () => HttpResponse.json(movements)),
  );
}

function renderPanel(overrides: { ingredient?: StockIngredient } = {}) {
  const onEdit = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <IngredientPanel token={TOKEN} ingredient={overrides.ingredient ?? insumo()} onEdit={onEdit} />
    </QueryClientProvider>,
  );
  return { onEdit, queryClient };
}

describe('IngredientPanel', () => {
  it('lista el historial del insumo, lo más nuevo primero', async () => {
    mockMovements([
      movimiento({ id: 'mov-new', reason: 'compra reciente', createdAt: '2026-12-22T10:00:00.000Z' }),
      movimiento({ id: 'mov-old', reason: 'compra vieja', createdAt: '2026-12-01T10:00:00.000Z' }),
    ]);

    renderPanel();

    await screen.findByText('compra reciente');

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    // El orden de renderizado respeta tal cual lo que manda el backend
    // (`order by created_at desc, id desc`, Task 5) — nunca un reordenado
    // propio en el cliente.
    expect(items[0]).toHaveTextContent('compra reciente');
    expect(items[1]).toHaveTextContent('compra vieja');
  });

  it('un consumo muestra el número de pedido', async () => {
    mockMovements([
      movimiento({
        id: 'mov-consumo',
        type: 'consumption',
        quantity: '-1.500',
        orderNumber: 482,
        createdByName: null,
      }),
    ]);

    renderPanel();

    await screen.findByText('Pedido #482');
  });

  it('deja el formulario limpio y en el mismo insumo después de cargar', async () => {
    mockMovements([]);
    server.use(
      http.post('*/admin/inventory/movements', () =>
        HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
      ),
    );

    const ingredient = insumo();
    renderPanel({ ingredient });

    await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar movimiento' }));

    await waitFor(() => expect(screen.getByLabelText('Cantidad')).toHaveValue(''));

    // Sigue siendo el panel del MISMO insumo — nunca se cierra ni cambia de insumo.
    expect(screen.getByText(ingredient.name)).toBeInTheDocument();
  });
});
