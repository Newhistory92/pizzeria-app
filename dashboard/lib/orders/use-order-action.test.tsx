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
    expect(result.current.errorFor(seed.id)).toBeNull();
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
    expect(result.current.isPending(order.id)).toBe(false);

    let runPromise!: Promise<void>;
    act(() => {
      runPromise = result.current.run(() => pending, order.id);
    });

    await waitFor(() => expect(result.current.isPending(order.id)).toBe(true));

    await act(async () => {
      resolveAction(order);
      await runPromise;
    });

    expect(result.current.isPending(order.id)).toBe(false);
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

    await waitFor(() => expect(cardA.current.isPending(orderA.id)).toBe(true));
    // `cardB` es otra instancia del hook (otra tarjeta): su propio estado
    // nunca se contamina con lo que pasa en `cardA`.
    expect(cardB.current.isPending(orderA.id)).toBe(false);

    await act(async () => {
      resolveAction(orderA);
      await runPromise;
    });
  });

  /**
   * Revisión de la Task 4 (Important): con el hook compartido entre varias
   * tarjetas de un mismo tablero, dos pedidos DISTINTOS tienen que poder
   * tener acciones en vuelo genuinamente en simultáneo, sin que uno pise el
   * `isPending`/error del otro — ni al arrancar, ni al terminar uno antes
   * que el otro. Antes de este fix, `run()` usaba un único
   * `pendingOrderId`/`error` escalares: arrancar la acción de B pisaba el
   * `pendingOrderId` de A (reactivando sus botones antes de tiempo, con
   * riesgo de doble submit) y borraba el error que A tenía a la vista sin
   * que nadie hubiera tocado A.
   */
  it('dos pedidos distintos pueden tener acciones en vuelo a la vez, sin pisarse pendientes ni errores', async () => {
    const orderA = buildOrder({ id: 'a' });
    const orderB = buildOrder({ id: 'b' });

    let resolveA: (value: OrderDto) => void = () => {};
    const pendingA = new Promise<OrderDto>((resolve) => {
      resolveA = resolve;
    });
    let rejectB: (reason: unknown) => void = () => {};
    const pendingB = new Promise<OrderDto>((_resolve, reject) => {
      rejectB = reject;
    });

    const { result } = renderWithClient(TOKEN);

    let runAPromise!: Promise<void>;
    let runBPromise!: Promise<void>;

    act(() => {
      runAPromise = result.current.run(() => pendingA, orderA.id);
    });
    await waitFor(() => expect(result.current.isPending(orderA.id)).toBe(true));

    act(() => {
      runBPromise = result.current.run(() => pendingB, orderB.id);
    });
    await waitFor(() => expect(result.current.isPending(orderB.id)).toBe(true));

    // Arrancar la acción de B no desalojó a A: los dos siguen en vuelo a la vez.
    expect(result.current.isPending(orderA.id)).toBe(true);
    expect(result.current.isPending(orderB.id)).toBe(true);

    // B falla primero. Su error queda asociado SOLO a B.
    await act(async () => {
      rejectB(new Error('Error de B'));
      await runBPromise;
    });

    expect(result.current.isPending(orderB.id)).toBe(false);
    // A sigue en vuelo: que B haya terminado no lo reactivó antes de tiempo.
    expect(result.current.isPending(orderA.id)).toBe(true);
    expect(result.current.errorFor(orderB.id)?.message).toBe('Error de B');
    // El error de B no se filtró a A.
    expect(result.current.errorFor(orderA.id)).toBeNull();

    // A termina bien después. Nada de esto debería tocar el error de B,
    // que todavía no fue descartado.
    await act(async () => {
      resolveA(orderA);
      await runAPromise;
    });

    expect(result.current.isPending(orderA.id)).toBe(false);
    expect(result.current.errorFor(orderA.id)).toBeNull();
    expect(result.current.errorFor(orderB.id)?.message).toBe('Error de B');
  });

  it('ante un 409 muestra el mensaje del backend y refresca el pedido', async () => {
    // Review Focus 1: dos personas tocan el mismo pedido. Este cliente todavía
    // cree que el pedido sigue en 'accepted' (no se enteró del cambio ajeno)
    // y manda 'ready' igual; el backend ya lo tiene en 'ready' por la otra
    // persona y devuelve 409. `stale` y `real` difieren a propósito en
    // `status` (y en `totalCents`, por las dudas) para que este test NO
    // pueda pasar si se borrara el refetch: si el código no refetcheara, la
    // caché seguiría siendo `[stale]`, no `[real]`.
    const stale = buildOrder({ id: 'order-1', status: 'accepted', totalCents: 1200 });
    const real = buildOrder({ id: 'order-1', status: 'ready', totalCents: 1500 });
    const message = 'No se puede pasar de "ready" a "ready"';
    let queueCalls = 0;
    server.use(
      http.post('*/admin/orders/:id/ready', () => HttpResponse.json({ message }, { status: 409 })),
      http.get('*/admin/orders', () => {
        queueCalls += 1;
        return HttpResponse.json([real]);
      }),
    );

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, [stale]);

    await act(async () => {
      await result.current.run(() => markReady(TOKEN, stale.id), stale.id);
    });

    expect(result.current.errorFor(stale.id)?.message).toBe(message);
    // Prueba POSITIVA de que el refetch ocurrió (no solo que el resultado
    // final coincide con `real` por casualidad).
    expect(queueCalls).toBe(1);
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

    expect(result.current.errorFor(order.id)?.message).toBe('Error de servidor');
    expect(queueCalls).toBe(0);
    expect(queryClient.getQueryData(KITCHEN_QUEUE_KEY)).toEqual([order]);
  });

  /**
   * Revisión final (Important, finding 4b): antes de este fix, `run()`
   * solo reconciliaba `KITCHEN_QUEUE_KEY` — ni la consulta propia de
   * `OrderDetail` (`['order', orderId]`) ni las de `OrderHistory`
   * (`['order-history', ...]`) se enteraban de que el backend acababa de
   * cambiar. Prueba que las dos quedan marcadas `stale` (que es lo que
   * dispara su refetch en cualquier consulta activa) tras un éxito.
   */
  it('invalida las consultas de order y order-history ante un éxito', async () => {
    const seed = buildOrder({ status: 'accepted' });
    const updated = { ...seed, status: 'ready' as const };
    mockReadyResponse(updated);

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, [seed]);
    queryClient.setQueryData(['order', seed.id], seed);
    queryClient.setQueryData(['order-history', TOKEN, { limit: 50, offset: 0 }], { orders: [seed], total: 1 });

    await act(async () => {
      await result.current.run(() => Promise.resolve(updated), seed.id);
    });

    expect(queryClient.getQueryState(['order', seed.id])?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryState(['order-history', TOKEN, { limit: 50, offset: 0 }])?.isInvalidated,
    ).toBe(true);
  });

  /** Mismo invariante que arriba, pero por el camino del 409 (Review Focus 1): el estado real del servidor también tiene que alcanzar al detalle y al historial, no solo a la cola. */
  it('invalida las consultas de order y order-history ante un 409', async () => {
    const stale = buildOrder({ id: 'order-1', status: 'accepted' });
    const real = buildOrder({ id: 'order-1', status: 'ready' });
    const message = 'No se puede pasar de "ready" a "ready"';
    server.use(
      http.post('*/admin/orders/:id/ready', () => HttpResponse.json({ message }, { status: 409 })),
      http.get('*/admin/orders', () => HttpResponse.json([real])),
    );

    const { result, queryClient } = renderWithClient(TOKEN);
    queryClient.setQueryData(KITCHEN_QUEUE_KEY, [stale]);
    queryClient.setQueryData(['order', stale.id], stale);
    queryClient.setQueryData(['order-history', TOKEN, { limit: 50, offset: 0 }], { orders: [stale], total: 1 });

    await act(async () => {
      await result.current.run(() => markReady(TOKEN, stale.id), stale.id);
    });

    expect(result.current.errorFor(stale.id)?.message).toBe(message);
    expect(queryClient.getQueryState(['order', stale.id])?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryState(['order-history', TOKEN, { limit: 50, offset: 0 }])?.isInvalidated,
    ).toBe(true);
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
    expect(result.current.errorFor(order.id)).not.toBeNull();

    act(() => {
      result.current.dismissError(order.id);
    });
    expect(result.current.errorFor(order.id)).toBeNull();
  });

  it('el error recuerda de qué pedido fue', async () => {
    const order = buildOrder({ id: 'a' });
    const message = 'No se puede pasar de "ready" a "ready"';
    server.use(
      http.post('*/admin/orders/:id/ready', () => HttpResponse.json({ message }, { status: 409 })),
      http.get('*/admin/orders', () => HttpResponse.json([order])),
    );

    const { result } = renderWithClient(TOKEN);

    await act(async () => {
      await result.current.run(() => markReady(TOKEN, order.id), order.id);
    });

    expect(result.current.errorFor('a')).not.toBeNull();
    // Ningún otro pedido se enteró de este error.
    expect(result.current.errorFor('b')).toBeNull();
  });

  it('showError expone un error propio del cliente para un pedido', () => {
    const { result } = renderWithClient(TOKEN);

    act(() => {
      result.current.showError('b', 'No se puede pasar de LISTOS a EN COCINA.');
    });

    expect(result.current.errorFor('b')?.message).toBe('No se puede pasar de LISTOS a EN COCINA.');
    expect(result.current.errorFor('a')).toBeNull();
  });

  it('dismissError también limpia el pedido del error', () => {
    const { result } = renderWithClient(TOKEN);

    act(() => {
      result.current.showError('b', 'No se puede pasar de LISTOS a EN COCINA.');
    });
    act(() => {
      result.current.dismissError('b');
    });

    expect(result.current.errorFor('b')).toBeNull();
  });
});
