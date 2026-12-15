import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { useKitchenQueue } from './use-kitchen-queue';
import type { OrderDto } from './types';
import type { KitchenSocketHandlers } from '../realtime/socket';

/**
 * El socket real (`socket.io-client`, timers de reconexión, etc.) se
 * reemplaza entero por un espía: lo que le interesa a este hook es cómo
 * reacciona a los handlers que `connectKitchenSocket` invoca, no cómo ese
 * módulo arma la conexión — eso ya lo prueba `socket.test.ts` (Task 3).
 */
const connectKitchenSocketMock = vi.fn();

vi.mock('../realtime/socket', () => ({
  connectKitchenSocket: (...args: unknown[]) => connectKitchenSocketMock(...args),
}));

const TOKEN = 't0k3n';

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'order-1',
    orderNumber: 1043,
    status: 'pending_acceptance',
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

/** Handlers que el hook le pasó a la última llamada de `connectKitchenSocket`. */
function latestHandlers(): KitchenSocketHandlers {
  const call = connectKitchenSocketMock.mock.calls.at(-1) as
    | [string, KitchenSocketHandlers]
    | undefined;
  if (!call) {
    throw new Error('connectKitchenSocket no fue llamado todavía');
  }
  return call[1];
}

/** Función de cleanup que devolvió la última llamada de `connectKitchenSocket`. */
function latestCleanup(): () => void {
  const result = connectKitchenSocketMock.mock.results.at(-1);
  if (!result || result.type !== 'return') {
    throw new Error('connectKitchenSocket no devolvió un cleanup todavía');
  }
  return result.value as () => void;
}

function renderQueue(token: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return renderHook(({ token: t }: { token: string }) => useKitchenQueue(t), {
    initialProps: { token },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

let fetchCount = 0;

function mockQueueResponse(orders: OrderDto[]) {
  server.use(
    http.get('*/admin/orders', () => {
      fetchCount += 1;
      return HttpResponse.json(orders);
    }),
  );
}

beforeEach(() => {
  fetchCount = 0;
  connectKitchenSocketMock.mockReset();
  connectKitchenSocketMock.mockImplementation(() => vi.fn());
});

afterEach(() => {
  // Red de seguridad: ningún test debe dejar timers falsos filtrados al
  // siguiente, incluso si una aserción falla antes de un `finally`.
  vi.useRealTimers();
});

describe('useKitchenQueue', () => {
  it('carga la cola inicial', async () => {
    const order = buildOrder();
    mockQueueResponse([order]);

    const { result } = renderQueue(TOKEN);

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.orders).toEqual([order]);
    expect(result.current.error).toBeNull();
    expect(fetchCount).toBe(1);
  });

  it('parchea la caché con kitchen:order-updated sin volver a pedir la cola', async () => {
    const order = buildOrder({ status: 'pending_acceptance' });
    mockQueueResponse([order]);

    const { result } = renderQueue(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(fetchCount).toBe(1);

    const updated = { ...order, status: 'accepted' as const };
    act(() => {
      latestHandlers().onOrderUpdated(updated);
    });

    await waitFor(() => expect(result.current.orders).toEqual([updated]));
    // El handler de MSW se llamó una sola vez: el parche fue vía caché, no un refetch.
    expect(fetchCount).toBe(1);
  });

  it('saca un pedido del tablero cuando order:status trae un estado terminal', async () => {
    const a = buildOrder({ id: 'a' });
    const b = buildOrder({ id: 'b', status: 'accepted' });
    mockQueueResponse([a, b]);

    const { result } = renderQueue(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      latestHandlers().onStatus({ ...b, status: 'delivered' });
    });

    await waitFor(() => expect(result.current.orders).toEqual([a]));
    expect(fetchCount).toBe(1);
  });

  it('expone el id del último pedido nuevo', async () => {
    mockQueueResponse([]);

    const { result } = renderQueue(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.lastNewOrderId).toBeNull();

    const fresh = buildOrder({ id: 'fresh-order' });
    act(() => {
      latestHandlers().onOrderNew(fresh);
    });

    await waitFor(() => expect(result.current.lastNewOrderId).toBe('fresh-order'));
    expect(result.current.orders).toEqual([fresh]);
  });

  it('acumula los avisos de stock bajo y los descarta con dismissStockAlerts', async () => {
    mockQueueResponse([]);

    const { result } = renderQueue(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const alert = {
      ingredientId: 'ing-1',
      name: 'Muzzarella',
      stockQuantity: '1.500',
      minStock: '2.000',
    };
    act(() => {
      latestHandlers().onStockLow(alert);
    });
    await waitFor(() => expect(result.current.stockAlerts).toEqual([alert]));

    act(() => {
      result.current.dismissStockAlerts();
    });
    await waitFor(() => expect(result.current.stockAlerts).toEqual([]));
  });

  it('consulta cada 10 segundos mientras está desconectado', async () => {
    mockQueueResponse([]);
    vi.useFakeTimers();
    try {
      const { result } = renderQueue(TOKEN);
      await vi.waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(fetchCount).toBe(1);

      act(() => {
        latestHandlers().onConnectionChange('disconnected');
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fetchCount).toBe(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fetchCount).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('deja de consultar cuando vuelve la conexión', async () => {
    mockQueueResponse([]);
    vi.useFakeTimers();
    try {
      const { result } = renderQueue(TOKEN);
      await vi.waitFor(() => expect(result.current.isLoading).toBe(false));

      act(() => {
        latestHandlers().onConnectionChange('disconnected');
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fetchCount).toBe(2);

      act(() => {
        latestHandlers().onConnectionChange('connected');
      });
      // La propia reconexión dispara UN refetch (ver test siguiente); se
      // descuenta acá para aislar lo que importa a este test: que el
      // polling de 10s ya no corre más allá de eso.
      await vi.waitFor(() => expect(fetchCount).toBe(3));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(fetchCount).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recarga la cola entera al reconectar, no la cola parcheada localmente', async () => {
    const stale = buildOrder({ id: 'stale', status: 'pending_acceptance' });
    mockQueueResponse([stale]);

    const { result } = renderQueue(TOKEN);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(fetchCount).toBe(1);

    // Mientras está desconectado, un evento de socket parchea la caché local.
    act(() => {
      latestHandlers().onConnectionChange('disconnected');
    });
    act(() => {
      latestHandlers().onOrderUpdated({ ...stale, status: 'accepted' });
    });
    await waitFor(() =>
      expect(result.current.orders).toEqual([{ ...stale, status: 'accepted' }]),
    );
    expect(fetchCount).toBe(1);

    // El servidor, mientras tanto, tiene un estado distinto (más fresco).
    const fresh = buildOrder({ id: 'fresh', status: 'ready' });
    mockQueueResponse([fresh]);

    act(() => {
      latestHandlers().onConnectionChange('connected');
    });

    await waitFor(() => expect(result.current.orders).toEqual([fresh]));
    // Un único refetch completo al reconectar: fetchCount subió en 1, no más.
    expect(fetchCount).toBe(2);
  });

  /**
   * Task 10, el hallazgo que motivó agregar `reconnectSocket`: tras un
   * `disconnect(true)` iniciado por el servidor (que es como llega un
   * `'rejected'`), `socket.io-client` destruye el socket y NO lo reconecta
   * solo — a diferencia de una caída de red común. Sin esta función, un
   * `'rejected'` que termina siendo un falso positivo (hiccup transitorio
   * de base de datos, Task 3) dejaría el feed en vivo muerto en silencio
   * por el resto del turno. Acá se verifica que llamarla tira el socket
   * viejo y abre uno nuevo — una conexión nueva, no una resurrección de la
   * anterior (`connectKitchenSocket` se llama una segunda vez).
   */
  it('reconnectSocket tira el socket actual y abre uno nuevo', async () => {
    mockQueueResponse([]);
    const { result } = renderQueue(TOKEN);
    await vi.waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(1));

    const firstCleanup = latestCleanup();

    act(() => {
      result.current.reconnectSocket();
    });

    expect(firstCleanup).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(2));
    // Mismo token, mismo tipo de llamada — es una conexión nueva, no un reintento con otros parámetros.
    expect(connectKitchenSocketMock.mock.calls[1][0]).toBe(TOKEN);
  });

  it('el feed vuelve a recibir eventos tras reconnectSocket', async () => {
    mockQueueResponse([]);
    const { result } = renderQueue(TOKEN);
    await vi.waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(1));

    act(() => {
      result.current.reconnectSocket();
    });
    await vi.waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(2));

    const fresh = buildOrder({ id: 'post-reconnect' });
    act(() => {
      latestHandlers().onOrderNew(fresh);
    });

    await waitFor(() => expect(result.current.orders).toEqual([fresh]));
  });

  it('limpia la conexión de socket cuando el token cambia', async () => {
    mockQueueResponse([]);
    const { rerender } = renderQueue(TOKEN);
    await vi.waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(1));

    const firstCleanup = latestCleanup();
    rerender({ token: 'otro-token' });

    expect(firstCleanup).toHaveBeenCalledTimes(1);
    expect(connectKitchenSocketMock).toHaveBeenCalledTimes(2);
    expect(connectKitchenSocketMock.mock.calls[1][0]).toBe('otro-token');
  });

  it('limpia la conexión de socket al desmontar', async () => {
    mockQueueResponse([]);
    const { unmount } = renderQueue(TOKEN);
    await vi.waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(1));

    const cleanup = latestCleanup();
    unmount();

    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
