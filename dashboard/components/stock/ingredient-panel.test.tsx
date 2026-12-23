import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { IngredientPanel } from './ingredient-panel';
import { formatHistoryDate } from '../../lib/format/date';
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
  const { rerender } = render(
    <QueryClientProvider client={queryClient}>
      <IngredientPanel token={TOKEN} ingredient={overrides.ingredient ?? insumo()} onEdit={onEdit} />
    </QueryClientProvider>,
  );
  // Cambia el `ingredient` de la MISMA instancia de `IngredientPanel` ya
  // montada — nunca desmonta/remonta — para poder probar un cambio de fila
  // seleccionada en vivo (ver tests de abajo sobre la revisión Important).
  function rerenderWithIngredient(ingredient: StockIngredient) {
    rerender(
      <QueryClientProvider client={queryClient}>
        <IngredientPanel token={TOKEN} ingredient={ingredient} onEdit={onEdit} />
      </QueryClientProvider>,
    );
  }
  return { onEdit, queryClient, rerenderWithIngredient };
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

  it('Finding 3 (ronda final): cada fila del historial muestra la fecha del movimiento', async () => {
    mockMovements([movimiento({ id: 'mov-fecha', createdAt: '2026-12-22T10:00:00.000Z' })]);

    renderPanel();

    const item = await screen.findByRole('listitem');
    // `toHaveTextContent` normaliza TODO espacio en blanco del DOM (incluido
    // el nbsp que `toLocaleTimeString('es-AR')` mete entre "a." y "m.") a un
    // espacio normal — hay que normalizar el string esperado de la misma
    // forma, o la comparación falla por un nbsp que el DOM nunca conserva.
    expect(item).toHaveTextContent(
      formatHistoryDate('2026-12-22T10:00:00.000Z').replace(/\s+/g, ' '),
    );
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

  it('cambiar de insumo descarta el error pendiente del insumo anterior', async () => {
    const ingredientA = insumo({ ingredientId: 'ing-1', name: 'Harina' });
    const ingredientB = insumo({ ingredientId: 'ing-2', name: 'Muzzarella' });
    const errorMessage = 'quantity admite hasta 3 decimales como máximo';

    mockMovements([]);
    server.use(
      http.post('*/admin/inventory/movements', () =>
        HttpResponse.json({ message: errorMessage }, { status: 400 }),
      ),
    );

    const { rerenderWithIngredient } = renderPanel({ ingredient: ingredientA });

    await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar movimiento' }));

    await screen.findByText(errorMessage);

    // Cambiamos de insumo (misma instancia de `IngredientPanel`, sin
    // desmontar) con el error de Harina todavía viva en `movementMutation`.
    mockMovements([]);
    rerenderWithIngredient(ingredientB);

    await screen.findByText(ingredientB.name);

    // El form del insumo NUEVO arranca limpio: ni el error ni la cantidad
    // tipeada del insumo anterior se cuelan acá.
    expect(screen.queryByText(errorMessage)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Cantidad')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Cargar movimiento' })).not.toBeDisabled();
  });

  it('una mutación en vuelo del insumo anterior no deja pendiente ni vacía el formulario del insumo nuevo', async () => {
    const ingredientA = insumo({ ingredientId: 'ing-1', name: 'Harina' });
    const ingredientB = insumo({ ingredientId: 'ing-2', name: 'Muzzarella' });

    mockMovements([]);

    let resolvePost: () => void = () => {};
    const postPromise = new Promise<void>((resolve) => {
      resolvePost = () => resolve();
    });
    server.use(
      http.post('*/admin/inventory/movements', async () => {
        await postPromise;
        return HttpResponse.json({ ok: true, stockQuantity: '15.000' });
      }),
    );

    const { rerenderWithIngredient } = renderPanel({ ingredient: ingredientA });

    await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar movimiento' }));
    // El POST de Harina queda colgado — todavía no resolvemos `postPromise`.

    // El usuario cambia de insumo MIENTRAS ese envío sigue en vuelo.
    mockMovements([]);
    rerenderWithIngredient(ingredientB);
    await screen.findByText(ingredientB.name);

    // El cambio de insumo resetea la mutación: el form de Muzzarella arranca
    // sin el `isPending` heredado del envío de Harina que sigue en vuelo.
    expect(screen.getByRole('button', { name: 'Cargar movimiento' })).not.toBeDisabled();

    // El usuario empieza a cargar un movimiento del insumo NUEVO...
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '7' } });

    // ...y recién ahora resuelve, tarde, el envío viejo de Harina.
    resolvePost();
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Esa resolución tardía no vació ni remontó el form de Muzzarella.
    expect(screen.getByLabelText('Cantidad')).toHaveValue('7');
  });

  describe('aviso de costo de referencia', () => {
    function cargarCompra(precioTexto: string) {
      fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '5' } });
      fireEvent.change(screen.getByLabelText('Costo por unidad'), { target: { value: precioTexto } });
      fireEvent.click(screen.getByRole('button', { name: 'Cargar movimiento' }));
    }

    it('después de una compra a un precio distinto, ofrece actualizar el costo de referencia mostrando los dos números', async () => {
      mockMovements([]);
      server.use(
        http.post('*/admin/inventory/movements', () =>
          HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
        ),
      );

      // costPerUnitCents de referencia: 150_00 ($ 150).
      renderPanel({ ingredient: insumo({ costPerUnitCents: 150_00 }) });

      await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

      cargarCompra('180');

      await screen.findByText(/\$ 180/);
      expect(screen.getByText(/\$ 150/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Dejar como está' })).toBeInTheDocument();
    });

    it('no ofrece nada cuando el precio pagado coincide con el costo de referencia', async () => {
      mockMovements([]);
      server.use(
        http.post('*/admin/inventory/movements', () =>
          HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
        ),
      );

      renderPanel({ ingredient: insumo({ costPerUnitCents: 150_00 }) });

      await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

      cargarCompra('150');

      await waitFor(() => expect(screen.getByLabelText('Cantidad')).toHaveValue(''));
      expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();
    });

    it('no ofrece nada cuando la compra se cargó sin precio', async () => {
      mockMovements([]);
      server.use(
        http.post('*/admin/inventory/movements', () =>
          HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
        ),
      );

      renderPanel({ ingredient: insumo({ costPerUnitCents: 150_00 }) });

      await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

      fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '5' } });
      fireEvent.click(screen.getByRole('button', { name: 'Cargar movimiento' }));

      await waitFor(() => expect(screen.getByLabelText('Cantidad')).toHaveValue(''));
      expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();
    });

    it('"Actualizar" manda solo costPerUnitCents en el PATCH, nunca stockQuantity', async () => {
      mockMovements([]);
      let capturedBody: unknown = null;
      server.use(
        http.post('*/admin/inventory/movements', () =>
          HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
        ),
        http.patch('*/admin/ingredients/:id', async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json({ ok: true });
        }),
      );

      renderPanel({ ingredient: insumo({ costPerUnitCents: 150_00 }) });

      await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

      cargarCompra('180');

      await screen.findByRole('button', { name: 'Actualizar' });
      fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));

      await waitFor(() => expect(capturedBody).toEqual({ costPerUnitCents: 180_00 }));
      expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();
    });

    it('"Dejar como está" cierra el aviso sin tocar el insumo', async () => {
      mockMovements([]);
      let patchCalled = false;
      server.use(
        http.post('*/admin/inventory/movements', () =>
          HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
        ),
        http.patch('*/admin/ingredients/:id', () => {
          patchCalled = true;
          return HttpResponse.json({ ok: true });
        }),
      );

      renderPanel({ ingredient: insumo({ costPerUnitCents: 150_00 }) });

      await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

      cargarCompra('180');

      await screen.findByRole('button', { name: 'Dejar como está' });
      fireEvent.click(screen.getByRole('button', { name: 'Dejar como está' }));

      expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Dejar como está' })).not.toBeInTheDocument();
      // Esperamos un toque para confirmar que no se dispara ningún PATCH tardío.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(patchCalled).toBe(false);
    });

    it('cambiar de insumo descarta un aviso pendiente del insumo anterior', async () => {
      const ingredientA = insumo({ ingredientId: 'ing-1', name: 'Harina', costPerUnitCents: 150_00 });
      const ingredientB = insumo({ ingredientId: 'ing-2', name: 'Muzzarella', costPerUnitCents: 200_00 });

      mockMovements([]);
      server.use(
        http.post('*/admin/inventory/movements', () =>
          HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
        ),
      );

      const { rerenderWithIngredient } = renderPanel({ ingredient: ingredientA });

      await waitFor(() => expect(screen.getByText('Todavía no hay movimientos.')).toBeInTheDocument());

      cargarCompra('180');

      await screen.findByRole('button', { name: 'Actualizar' });

      mockMovements([]);
      rerenderWithIngredient(ingredientB);

      await screen.findByText(ingredientB.name);

      expect(screen.queryByRole('button', { name: 'Actualizar' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Dejar como está' })).not.toBeInTheDocument();
    });
  });
});
