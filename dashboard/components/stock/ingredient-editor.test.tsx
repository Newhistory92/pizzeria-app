import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { IngredientEditor, INGREDIENT_UNITS } from './ingredient-editor';
import type { StockIngredient } from '../../lib/stock/types';

// Mismo motivo que el resto de `components/stock/*.test.tsx`: `apiFetch`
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

function renderEditor(overrides: { ingredient?: StockIngredient | null } = {}) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <IngredientEditor token={TOKEN} ingredient={overrides.ingredient ?? null} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

/** Completa lo mínimo para que `handleSave` no bloquee por validación. */
function fillRequiredFields({ name = 'Harina', cost = '150' }: { name?: string; cost?: string } = {}) {
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Costo por unidad'), { target: { value: cost } });
}

describe('IngredientEditor', () => {
  it('el alta ofrece las unidades kg, g, l, ml y unidad, y no deja escribir otra', () => {
    renderEditor();

    const select = screen.getByLabelText('Unidad');
    // Un `<select>` real: la única forma de elegir unidad es entre las
    // opciones que el propio DOM define — no hay forma de tipear otra cosa.
    expect(select.tagName).toBe('SELECT');

    const optionValues = Array.from(select.querySelectorAll('option')).map((option) => option.value);
    expect(optionValues).toEqual([...INGREDIENT_UNITS]);
  });

  it('el alta con existencia inicial crea el insumo y después carga un ajuste con motivo "stock inicial"', async () => {
    let createBody: unknown = null;
    let movementBody: unknown = null;
    server.use(
      http.post('*/admin/ingredients', async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json({ id: 'ing-new' });
      }),
      http.post('*/admin/inventory/movements', async ({ request }) => {
        movementBody = await request.json();
        return HttpResponse.json({ ok: true, stockQuantity: '5.000' });
      }),
    );

    renderEditor();
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Existencia inicial'), { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(createBody).not.toBeNull());
    expect(createBody).toEqual({ name: 'Harina', unit: 'kg', minStock: '0', costPerUnitCents: 150_00 });

    await waitFor(() => expect(movementBody).not.toBeNull());
    expect(movementBody).toEqual({
      ingredientId: 'ing-new',
      type: 'adjustment',
      quantity: 5,
      reason: 'stock inicial',
    });
  });

  it('si falla la existencia inicial después de crear el insumo, avisa que ya se creó y nunca duplica el alta', async () => {
    let createCallCount = 0;
    let movementCallCount = 0;
    let failMovement = true;
    const backendMessage = 'quantity admite hasta 3 decimales como máximo';
    server.use(
      http.post('*/admin/ingredients', () => {
        createCallCount += 1;
        return HttpResponse.json({ id: 'ing-new' });
      }),
      http.post('*/admin/inventory/movements', () => {
        movementCallCount += 1;
        if (failMovement) {
          return HttpResponse.json({ message: backendMessage }, { status: 400 });
        }
        return HttpResponse.json({ ok: true, stockQuantity: '5.000' });
      }),
    );

    const { onClose } = renderEditor();
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Existencia inicial'), { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    // El insumo YA se creó (createIngredient resolvió) — el mensaje que
    // llega a `onClose` tiene que dejarlo clarísimo, distinto del error
    // crudo de `registerMovement`, y la lista tiene que haberse invalidado
    // (el insumo sin existencia inicial ya es real).
    await waitFor(() =>
      expect(onClose).toHaveBeenCalledWith(
        `El insumo se creó, pero no se pudo cargar la existencia inicial: ${backendMessage}`,
      ),
    );
    expect(createCallCount).toBe(1);
    expect(movementCallCount).toBe(1);

    // El usuario, sin saber que el insumo ya existe, toca "Guardar" de nuevo
    // (el host real desmontaría el modal al recibir `onClose`, pero este
    // test no monta ese host a propósito, para probar la guarda interna).
    // Nunca tiene que volver a llamar a `createIngredient` — sólo reintenta
    // la existencia inicial pendiente, con el mismo id ya creado.
    failMovement = false;
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(movementCallCount).toBe(2));
    expect(createCallCount).toBe(1);
    await waitFor(() => expect(onClose).toHaveBeenLastCalledWith());
  });

  it.each(['', '0'])(
    'el alta con existencia inicial %j no carga ningún movimiento',
    async (initialStockText) => {
      let createCalled = false;
      let movementCalled = false;
      server.use(
        http.post('*/admin/ingredients', () => {
          createCalled = true;
          return HttpResponse.json({ id: 'ing-new' });
        }),
        http.post('*/admin/inventory/movements', () => {
          movementCalled = true;
          return HttpResponse.json({ ok: true, stockQuantity: '0.000' });
        }),
      );

      const { onClose } = renderEditor();
      fillRequiredFields();
      if (initialStockText !== '') {
        fireEvent.change(screen.getByLabelText('Existencia inicial'), { target: { value: initialStockText } });
      }

      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(createCalled).toBe(true);
      expect(movementCalled).toBe(false);
    },
  );

  it('la edición no ofrece cambiar la existencia', () => {
    renderEditor({ ingredient: insumo() });

    expect(screen.queryByLabelText('Existencia inicial')).not.toBeInTheDocument();
  });

  it('la edición deshabilita la unidad cuando unitLocked es true y explica por qué', () => {
    renderEditor({ ingredient: insumo({ unitLocked: true }) });

    expect(screen.getByLabelText('Unidad')).toBeDisabled();
    expect(screen.getByText(/ya tiene movimientos o está en una receta/)).toBeInTheDocument();
  });

  it('la edición deja cambiar la unidad cuando unitLocked es false', () => {
    renderEditor({ ingredient: insumo({ unitLocked: false }) });

    expect(screen.getByLabelText('Unidad')).not.toBeDisabled();
  });

  it('el PATCH de edición nunca incluye stockQuantity', async () => {
    let patchBody: unknown = null;
    server.use(
      http.patch('*/admin/ingredients/:id', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    const { onClose } = renderEditor({ ingredient: insumo() });
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Harina 0000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patchBody).toEqual({
      name: 'Harina 0000',
      unit: 'kg',
      minStock: '2',
      costPerUnitCents: 150_00,
    });
    expect(patchBody).not.toHaveProperty('stockQuantity');
  });

  // --- Finding 2 (ronda final): costo de referencia en 0 ---

  it('editar un insumo con costPerUnitCents 0 carga el campo mostrando "0", no un error', () => {
    renderEditor({ ingredient: insumo({ costPerUnitCents: 0 }) });

    expect(screen.getByLabelText('Costo por unidad')).toHaveValue('0');
    expect(screen.queryByText('Costo inválido.')).not.toBeInTheDocument();
  });

  it('guardar sólo el nombre de un insumo con costPerUnitCents 0 funciona y manda costPerUnitCents: 0', async () => {
    let patchBody: unknown = null;
    server.use(
      http.patch('*/admin/ingredients/:id', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    const { onClose } = renderEditor({ ingredient: insumo({ costPerUnitCents: 0 }) });
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Harina renombrada' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText('Costo inválido.')).not.toBeInTheDocument();
    expect(patchBody).toMatchObject({ name: 'Harina renombrada', costPerUnitCents: 0 });
  });

  it('archivar un insumo en uso muestra el mensaje del 409 con los productos', async () => {
    const message = 'El insumo ing-1 está en la receta de productos activos: Muzzarella';
    server.use(
      http.post('*/admin/ingredients/ing-1/archive', () => HttpResponse.json({ message }, { status: 409 })),
    );

    renderEditor({ ingredient: insumo() });

    fireEvent.click(screen.getByRole('button', { name: 'Archivar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar archivado' }));

    const alert = await screen.findByText(message);
    expect(alert).toHaveAttribute('role', 'alert');
  });

  it('editar un insumo archivado muestra "Reactivar" en vez de "Archivar" y llama a restoreIngredient', async () => {
    let restoreCalled = false;
    server.use(
      http.post('*/admin/ingredients/ing-1/restore', () => {
        restoreCalled = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    const { onClose } = renderEditor({ ingredient: insumo({ archived: true }) });

    expect(screen.queryByRole('button', { name: 'Archivar' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reactivar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(restoreCalled).toBe(true);
  });
});
