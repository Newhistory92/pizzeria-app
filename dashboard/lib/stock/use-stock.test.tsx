import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { STOCK_QUERY_KEY, useStock } from './use-stock';
import type { StockIngredient } from './types';

// Mismo motivo que `api.test.ts`: `apiFetch` necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function buildIngredient(overrides: Partial<StockIngredient> = {}): StockIngredient {
  return {
    ingredientId: 'ingredient-1',
    name: 'Muzzarella',
    unit: 'kg',
    stockQuantity: '10.000',
    minStock: '2.000',
    belowMinimum: false,
    costPerUnitCents: 150000,
    lastPurchaseCostCents: 140000,
    archived: false,
    unitLocked: true,
    ...overrides,
  };
}

function renderWithClient(token: string, includeArchived = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const { result } = renderHook(() => useStock(token, includeArchived), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { result, queryClient };
}

function mockListResponse(items: StockIngredient[]) {
  server.use(http.get('*/admin/inventory/ingredients', () => HttpResponse.json(items)));
}

describe('useStock', () => {
  it('carga la lista inicial', async () => {
    const item = buildIngredient();
    mockListResponse([item]);

    const { result } = renderWithClient(TOKEN);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ingredients).toEqual([item]);
    expect(result.current.error).toBeNull();
    expect(result.current.movementError).toBeNull();
    expect(result.current.isRegisteringMovement).toBe(false);
  });

  it('invalida la lista de insumos después de cargar un movimiento', async () => {
    const before = buildIngredient({ stockQuantity: '10.000' });
    const after = buildIngredient({ stockQuantity: '15.000' });
    mockListResponse([before]);

    let getCalls = 0;
    server.use(
      http.get('*/admin/inventory/ingredients', () => {
        getCalls += 1;
        return HttpResponse.json(getCalls === 1 ? [before] : [after]);
      }),
      http.post('*/admin/inventory/movements', () =>
        HttpResponse.json({ ok: true, stockQuantity: '15.000' }),
      ),
    );

    const { result, queryClient } = renderWithClient(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ingredients).toEqual([before]);

    act(() => {
      result.current.registerMovement({
        ingredientId: 'ingredient-1',
        type: 'purchase',
        quantity: 5,
      });
    });

    await waitFor(() => expect(result.current.isRegisteringMovement).toBe(false));

    // La lista se invalidó y volvió a pedirse — el segundo GET devuelve el
    // stock ya actualizado.
    await waitFor(() => expect(result.current.ingredients).toEqual([after]));
    expect(getCalls).toBeGreaterThan(1);
    expect(
      queryClient.getQueryState(STOCK_QUERY_KEY)?.isInvalidated,
    ).toBe(false); // ya se revalidó tras el refetch disparado por la invalidación.
    expect(result.current.movementError).toBeNull();
  });

  it('expone el error de un movimiento fallido sin romper la lista', async () => {
    const item = buildIngredient();
    mockListResponse([item]);

    const message = 'quantity admite hasta 3 decimales como máximo';
    server.use(
      http.post('*/admin/inventory/movements', () =>
        HttpResponse.json({ message }, { status: 400 }),
      ),
    );

    const { result } = renderWithClient(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.registerMovement({
        ingredientId: 'ingredient-1',
        type: 'adjustment',
        quantity: 1.2345,
        reason: 'ajuste',
      });
    });

    await waitFor(() => expect(result.current.isRegisteringMovement).toBe(false));

    expect(result.current.movementError?.message).toBe(message);
    // La lista de insumos sigue intacta — el fallo del movimiento no la rompió.
    expect(result.current.ingredients).toEqual([item]);
    expect(result.current.error).toBeNull();
  });
});
