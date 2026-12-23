import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { MovementFeed } from './movement-feed';
import { formatHistoryDate } from '../../lib/format/date';
import { formatMoneyFromCents } from '../../lib/format/money';
import type { StockMovement } from '../../lib/stock/types';

// Mismo motivo que `ingredient-panel.test.tsx`: `apiFetch` necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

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
  server.use(http.get('*/admin/inventory/movements/detailed', () => HttpResponse.json(movements)));
}

function renderFeed(props: { enabled?: boolean } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MovementFeed token={TOKEN} enabled={props.enabled} />
    </QueryClientProvider>,
  );
}

describe('MovementFeed', () => {
  it('lista los movimientos de todos los insumos con su nombre, lo más nuevo primero', async () => {
    mockMovements([
      movimiento({
        id: 'mov-new',
        ingredientId: 'ing-1',
        ingredientName: 'Harina',
        createdAt: '2026-12-22T10:00:00.000Z',
      }),
      movimiento({
        id: 'mov-old',
        ingredientId: 'ing-2',
        ingredientName: 'Muzzarella',
        createdAt: '2026-12-01T10:00:00.000Z',
      }),
    ]);

    renderFeed();

    await screen.findByText('Harina');

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    // El orden de renderizado respeta tal cual lo que manda el backend
    // (`order by created_at desc, id desc`, Task 5) — nunca un reordenado
    // propio en el cliente.
    expect(items[0]).toHaveTextContent('Harina');
    expect(items[1]).toHaveTextContent('Muzzarella');
  });

  it('muestra el motivo de una merma y el número de pedido de un consumo', async () => {
    mockMovements([
      movimiento({
        id: 'mov-merma',
        ingredientId: 'ing-1',
        ingredientName: 'Harina',
        type: 'waste',
        quantity: '-1.000',
        reason: 'se mojó en el depósito',
        createdAt: '2026-12-22T10:00:00.000Z',
      }),
      movimiento({
        id: 'mov-consumo',
        ingredientId: 'ing-2',
        ingredientName: 'Muzzarella',
        type: 'consumption',
        quantity: '-0.500',
        orderNumber: 482,
        createdByName: null,
        createdAt: '2026-12-21T10:00:00.000Z',
      }),
    ]);

    renderFeed();

    await screen.findByText('se mojó en el depósito');
    expect(screen.getByText('Pedido #482')).toBeInTheDocument();
  });

  it('Finding 3 (ronda final): muestra fecha y precio pagado de cada movimiento', async () => {
    mockMovements([
      movimiento({
        id: 'mov-precio',
        ingredientId: 'ing-1',
        ingredientName: 'Harina',
        unitCostCents: 25000,
        createdAt: '2026-12-22T10:00:00.000Z',
      }),
    ]);

    renderFeed();

    await screen.findByText('Harina');

    // Mismo motivo que en `ingredient-panel.test.tsx`: el matcher de texto de
    // Testing Library normaliza TODO espacio en blanco del DOM (incluido el
    // nbsp de `toLocaleTimeString('es-AR')` entre "a." y "m.") a un espacio
    // normal antes de comparar.
    expect(
      screen.getByText(formatHistoryDate('2026-12-22T10:00:00.000Z').replace(/\s+/g, ' ')),
    ).toBeInTheDocument();
    expect(screen.getByText(formatMoneyFromCents(25000))).toBeInTheDocument();
  });

  it('Finding 3 (ronda final): un consumo sin precio registrado no muestra ningún precio', async () => {
    mockMovements([
      movimiento({
        id: 'mov-consumo-sin-precio',
        ingredientId: 'ing-2',
        ingredientName: 'Muzzarella',
        type: 'consumption',
        unitCostCents: null,
        createdAt: '2026-12-22T10:00:00.000Z',
      }),
    ]);

    renderFeed();

    const item = await screen.findByText('Muzzarella');
    expect(item.closest('li')).not.toHaveTextContent('$');
  });

  it('no dispara la request cuando enabled es false', async () => {
    const spy = vi.fn();
    server.use(
      http.get('*/admin/inventory/movements/detailed', () => {
        spy();
        return HttpResponse.json([]);
      }),
    );

    renderFeed({ enabled: false });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(spy).not.toHaveBeenCalled();
  });

  it('muestra un estado vacío cuando no hay movimientos', async () => {
    mockMovements([]);

    renderFeed();

    await screen.findByText('Todavía no hay movimientos.');
  });
});
