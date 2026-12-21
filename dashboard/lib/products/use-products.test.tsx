import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { PRODUCTS_QUERY_KEY, useProducts } from './use-products';
import type { ProductListItem } from './types';

// Mismo motivo que `api.test.ts`: `apiFetch` necesita una base absoluta
// cuando corre sin `window.location` de por medio (acá sí hay jsdom, pero
// mantenemos el mismo stub por consistencia con el resto de `lib/products`).
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function buildItem(overrides: Partial<ProductListItem> = {}): ProductListItem {
  return {
    id: 'product-1',
    categoryId: 'category-1',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 450000,
    activeSizeCount: 2,
    ...overrides,
  };
}

function renderWithClient(token: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const { result } = renderHook(() => useProducts(token), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { result, queryClient };
}

function mockListResponse(items: ProductListItem[]) {
  server.use(http.get('*/admin/products', () => HttpResponse.json(items)));
}

describe('useProducts', () => {
  it('carga la lista inicial', async () => {
    const item = buildItem();
    mockListResponse([item]);

    const { result } = renderWithClient(TOKEN);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.products).toEqual([item]);
    expect(result.current.error).toBeNull();
    expect(result.current.pendingIds.size).toBe(0);
    expect(result.current.toggleErrors.size).toBe(0);
  });

  it('cambia el estado del producto en el acto, antes de que responda el servidor', async () => {
    const item = buildItem({ active: true });
    mockListResponse([item]);

    let resolvePatch: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      resolvePatch = resolve;
    });
    server.use(
      http.patch('*/admin/products/:id/availability', async () => {
        await pending;
        return HttpResponse.json({ ok: true });
      }),
    );

    const { result, queryClient } = renderWithClient(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.toggleAvailability(item.id, false);
    });

    // Antes de que el PATCH resuelva, la lista ya refleja el nuevo valor y
    // el producto queda marcado como en vuelo.
    await waitFor(() => expect(result.current.pendingIds.has(item.id)).toBe(true));
    expect(result.current.products.find((p) => p.id === item.id)?.active).toBe(false);
    expect(queryClient.getQueryData<ProductListItem[]>(PRODUCTS_QUERY_KEY)?.[0]?.active).toBe(
      false,
    );

    // `waitFor` ya envuelve sus propios chequeos en `act()` — anidarla
    // DENTRO de un `act(async () => ...)` de este test (en vez de dejarla
    // como un `await` de nivel superior) hacía que la actualización de
    // estado que el `act()` externo esperaba nunca se llegara a aplicar
    // (confirmado con un repro mínimo, sin nada de React Query de por
    // medio): el `act()` anidado se come la actualización.
    resolvePatch();
    await waitFor(() => expect(result.current.pendingIds.has(item.id)).toBe(false));

    expect(result.current.products.find((p) => p.id === item.id)?.active).toBe(false);
    expect(result.current.toggleErrors.size).toBe(0);
  });

  it('revierte y expone el error si la llamada falla', async () => {
    const item = buildItem({ active: true });
    mockListResponse([item]);
    const message = 'No se pudo actualizar la disponibilidad';
    server.use(
      http.patch('*/admin/products/:id/availability', () =>
        HttpResponse.json({ message }, { status: 500 }),
      ),
    );

    const { result, queryClient } = renderWithClient(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.toggleAvailability(item.id, false);
    });
    await waitFor(() => expect(result.current.pendingIds.has(item.id)).toBe(false));

    // Revierte al valor previo (el toggle optimista se deshace).
    expect(result.current.products.find((p) => p.id === item.id)?.active).toBe(true);
    expect(queryClient.getQueryData<ProductListItem[]>(PRODUCTS_QUERY_KEY)?.[0]?.active).toBe(
      true,
    );
    expect(result.current.toggleErrors.get(item.id)).toBe(message);
    expect(result.current.pendingIds.size).toBe(0);
  });

  it('dos productos distintos en vuelo a la vez no se pisan', async () => {
    const itemA = buildItem({ id: 'product-a', active: true });
    const itemB = buildItem({ id: 'product-b', active: true });
    mockListResponse([itemA, itemB]);

    let resolveA: () => void = () => {};
    let rejectB: () => void = () => {};
    const pendingA = new Promise<void>((resolve) => {
      resolveA = resolve;
    });
    const pendingB = new Promise<void>((_resolve, reject) => {
      rejectB = () => reject(new Error('fallo B'));
    });
    const failMessage = 'No se pudo actualizar la disponibilidad de B';

    server.use(
      http.patch('*/admin/products/:id/availability', async ({ params }) => {
        if (params.id === itemA.id) {
          await pendingA;
          return HttpResponse.json({ ok: true });
        }
        try {
          await pendingB;
        } catch {
          return HttpResponse.json({ message: failMessage }, { status: 500 });
        }
        return HttpResponse.json({ ok: true });
      }),
    );

    const { result } = renderWithClient(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Toca A y, antes de que A resuelva, toca B.
    act(() => {
      result.current.toggleAvailability(itemA.id, false);
    });
    await waitFor(() => expect(result.current.pendingIds.has(itemA.id)).toBe(true));

    act(() => {
      result.current.toggleAvailability(itemB.id, false);
    });
    await waitFor(() => expect(result.current.pendingIds.has(itemB.id)).toBe(true));

    // Los dos quedan marcados en vuelo a la vez.
    expect(result.current.pendingIds.has(itemA.id)).toBe(true);
    expect(result.current.pendingIds.has(itemB.id)).toBe(true);

    // B falla primero.
    rejectB();
    await waitFor(() => expect(result.current.pendingIds.has(itemB.id)).toBe(false));

    // Que B haya fallado no revierte ni marca error en A, que sigue en vuelo.
    expect(result.current.pendingIds.has(itemA.id)).toBe(true);
    expect(result.current.toggleErrors.has(itemA.id)).toBe(false);
    expect(result.current.toggleErrors.get(itemB.id)).toBe(failMessage);
    expect(result.current.products.find((p) => p.id === itemB.id)?.active).toBe(true);
    // A sigue mostrando el valor optimista mientras su request sigue en el aire.
    expect(result.current.products.find((p) => p.id === itemA.id)?.active).toBe(false);

    // A resuelve bien después.
    resolveA();
    await waitFor(() => expect(result.current.pendingIds.has(itemA.id)).toBe(false));

    expect(result.current.products.find((p) => p.id === itemA.id)?.active).toBe(false);
    expect(result.current.toggleErrors.has(itemA.id)).toBe(false);
    // El error de B sigue ahí: terminar A no lo tocó.
    expect(result.current.toggleErrors.get(itemB.id)).toBe(failMessage);
  });
});
