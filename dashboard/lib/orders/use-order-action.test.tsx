import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { useOrderAction } from './use-order-action';
import { KITCHEN_QUEUE_KEY } from './use-kitchen-queue';
import { markReady } from './api';
import type { OrderDto } from './types';

const TOKEN = 't0k3n';

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'order-1',
    orderNumber: 1043,
    status: 'accepted',
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    subtotalCents: 1000,
    deliveryFeeCents: 200,
    discountTotalCents: 0,
    totalCents: 1200,
    etaMinMinutes: 20,
    etaMaxMinutes: 40,
    address: { formattedAddress: 'Calle Falsa 123', referenceNote: null },
    items: [],
    discounts: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Mismo helper que usa `use-kitchen-queue.test.tsx`: un `QueryClient` real por test. */
function renderWithClient(token: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const { result } = renderHook(() => useOrderAction(token), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { result, queryClient };
}

function mockReadyResponse(order: OrderDto) {
  server.use(http.post('*/admin/orders/:id/ready', () => HttpResponse.json(order)));
}

function mockQueueResponse(orders: OrderDto[]) {
  server.use(http.get('*/admin/orders', () => HttpResponse.json(orders)));
}

describe('useOrderAction', () => {
  it('parchea la caché con el pedido que devolvió el backend', async () => {
    const seed = buildOrder({ status: 'accepted' });
    const updated = { ...seed, status: 'ready' as const };
    mockReadyResponse(updated);

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, [seed]);

    await act(async () => {
      await result.current.run(() => Promise.resolve(updated), seed.id);
    });

    expect(queryClient.getQueryData(KITCHEN_QUEUE_KEY)).toEqual([updated]);
    expect(result.current.error).toBeNull();
  });

  it('refetchea la cola entera cuando la acción devuelve void', async () => {
    const fresh = buildOrder({ id: 'fresh', status: 'on_the_way' });
    mockQueueResponse([fresh]);

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, []);

    await act(async () => {
      await result.current.run(() => Promise.resolve(undefined), fresh.id);
    });

    expect(queryClient.getQueryData(KITCHEN_QUEUE_KEY)).toEqual([fresh]);
  });

  it('deshabilita la acción mientras está en vuelo', async () => {
    const order = buildOrder();
    let resolveAction: (value: OrderDto) => void = () => {};
    const pending = new Promise<OrderDto>((resolve) => {
      resolveAction = resolve;
    });

    const { result } = renderWithClient(TOKEN);
    expect(result.current.pendingOrderId).toBeNull();

    let runPromise!: Promise<void>;
    act(() => {
      runPromise = result.current.run(() => pending, order.id);
    });

    await waitFor(() => expect(result.current.pendingOrderId).toBe(order.id));

    await act(async () => {
      resolveAction(order);
      await runPromise;
    });

    expect(result.current.pendingOrderId).toBeNull();
  });

  it('no deja pendiente a una tarjeta distinta de la que está en vuelo', async () => {
    const orderA = buildOrder({ id: 'order-a' });
    let resolveAction: (value: OrderDto) => void = () => {};
    const pending = new Promise<OrderDto>((resolve) => {
      resolveAction = resolve;
    });

    const { result: cardA } = renderWithClient(TOKEN);
    const { result: cardB } = renderWithClient(TOKEN);

    let runPromise!: Promise<void>;
    act(() => {
      runPromise = cardA.current.run(() => pending, orderA.id);
    });

    await waitFor(() => expect(cardA.current.pendingOrderId).toBe(orderA.id));
    // `cardB` es otra instancia del hook (otra tarjeta): su propio
    // `pendingOrderId` nunca se contamina con lo que pasa en `cardA`.
    expect(cardB.current.pendingOrderId).toBeNull();

    await act(async () => {
      resolveAction(orderA);
      await runPromise;
    });
  });

  it('ante un 409 muestra el mensaje del backend y refresca el pedido', async () => {
    // Review Focus 1: markReady devuelve 409 'No se puede pasar de "ready" a "ready"';
    // el mensaje queda visible y la cola se refetchea (el estado real gana).
    const stale = buildOrder({ id: 'order-1', status: 'ready' });
    const real = buildOrder({ id: 'order-1', status: 'ready' });
    const message = 'No se puede pasar de "ready" a "ready"';
    server.use(
      http.post('*/admin/orders/:id/ready', () => HttpResponse.json({ message }, { status: 409 })),
    );
    mockQueueResponse([real]);

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, [stale]);

    await act(async () => {
      await result.current.run(() => markReady(TOKEN, stale.id), stale.id);
    });

    expect(result.current.error?.message).toBe(message);
    expect(queryClient.getQueryData(KITCHEN_QUEUE_KEY)).toEqual([real]);
  });

  it('ante un error que no es 409 solo expone el mensaje, sin refetchear', async () => {
    const order = buildOrder();
    let queueCalls = 0;
    server.use(
      http.post('*/admin/orders/:id/ready', () =>
        HttpResponse.json({ message: 'Error de servidor' }, { status: 500 }),
      ),
      http.get('*/admin/orders', () => {
        queueCalls += 1;
        return HttpResponse.json([]);
      }),
    );

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, [order]);

    await act(async () => {
      await result.current.run(() => markReady(TOKEN, order.id), order.id);
    });

    expect(result.current.error?.message).toBe('Error de servidor');
    expect(queueCalls).toBe(0);
    expect(queryClient.getQueryData(KITCHEN_QUEUE_KEY)).toEqual([order]);
  });

  it('dismissError limpia el mensaje expuesto', async () => {
    const order = buildOrder();
    server.use(
      http.post('*/admin/orders/:id/ready', () =>
        HttpResponse.json({ message: 'Falló' }, { status: 500 }),
      ),
    );

    const { result } = renderWithClient(TOKEN);

    await act(async () => {
      await result.current.run(() => markReady(TOKEN, order.id), order.id);
    });
    expect(result.current.error).not.toBeNull();

    act(() => {
      result.current.dismissError();
    });
    expect(result.current.error).toBeNull();
  });
});
