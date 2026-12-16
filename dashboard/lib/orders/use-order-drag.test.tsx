import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { useOrderDrag } from './use-order-drag';
import { OrderActionProvider } from './order-action-context';
import { useSharedOrderAction } from './order-action-context';
import { acceptOrder, assignRider, markOnTheWay, markReady } from './api';
import { ApiError } from '../api/errors';
import type { OrderDto, OrderStatus, RiderDto } from './types';

const TOKEN = 't0k3n';

// Mockea el módulo entero: `use-order-action.ts` importa de este mismo
// `./api` (misma ruta resuelta, ya que ambos archivos viven en
// `lib/orders/`), así que el `run()` compartido también usa estas mismas
// funciones mockeadas — no hace falta levantar MSW para este hook: todo lo
// que le interesa a estos tests es QUÉ función de la API se llamó, con qué
// argumentos, y en qué orden.
vi.mock('./api', () => ({
  acceptOrder: vi.fn(),
  rejectOrder: vi.fn(),
  markReady: vi.fn(),
  markOnTheWay: vi.fn(),
  markDelivered: vi.fn(),
  cancelOrder: vi.fn(),
  assignRider: vi.fn(),
  markCashCollected: vi.fn(),
  fetchRiders: vi.fn(),
  // Nunca se llama desde este hook, pero `useOrderAction.run()` SÍ la llama
  // sola ante un 409 (camino que el test del fallo de auto-asignación
  // ejercita) — resuelta siempre para que ese refetch interno no dispare una
  // request de red real.
  fetchKitchenQueue: vi.fn().mockResolvedValue([]),
  fetchOrder: vi.fn(),
  fetchOrderHistory: vi.fn(),
  fetchStoreStatus: vi.fn(),
  pauseOrders: vi.fn(),
  resumeOrders: vi.fn(),
}));

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'a',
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

function buildRider(overrides: Partial<RiderDto> = {}): RiderDto {
  return {
    userId: 'r1',
    name: 'Juan Pérez',
    email: 'juan@example.com',
    vehicleType: 'moto',
    available: true,
    ...overrides,
  };
}

/** Evento sintético mínimo — la nota de diseño del brief aclara que estos tests no simulan el gesto real de dnd-kit (necesita geometría que jsdom no da), sólo llaman `onDragEnd` a mano. */
function dragEvent(activeId: string, overId: string): DragEndEvent {
  return {
    active: { id: activeId, data: { current: undefined }, rect: { current: { initial: null, translated: null } } },
    over: { id: overId, disabled: false, data: { current: undefined }, rect: {} },
    collisions: null,
    delta: { x: 0, y: 0 },
    activatorEvent: {},
  } as unknown as DragEndEvent;
}

/** Mismo criterio que `dragEvent` para `onDragStart` — sólo el `active.id` importa acá. */
function dragStartEvent(activeId: string): DragStartEvent {
  return {
    active: { id: activeId, data: { current: undefined }, rect: { current: { initial: null, translated: null } } },
    activatorEvent: {},
  } as unknown as DragStartEvent;
}

/** Monta `useOrderDrag` junto con `useSharedOrderAction` bajo el MISMO `OrderActionProvider` — así los tests pueden leer `isPending`/`errorFor` del mismo dueño de acciones que el hook usa internamente, igual que pasaría en la pantalla real. */
function renderDrag(orders: OrderDto[], token = TOKEN) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const { result } = renderHook(
    () => {
      const drag = useOrderDrag({ orders, token });
      const action = useSharedOrderAction();
      return {
        ...drag,
        errorFor: (orderId: string) => action?.errorFor(orderId) ?? null,
        isPending: (orderId: string) => action?.isPending(orderId) ?? false,
      };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <OrderActionProvider token={token}>{children}</OrderActionProvider>
        </QueryClientProvider>
      ),
    },
  );
  return { result, queryClient };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.mocked(acceptOrder).mockReset();
  vi.mocked(markReady).mockReset();
  vi.mocked(assignRider).mockReset();
  vi.mocked(markOnTheWay).mockReset();
});

describe('useOrderDrag', () => {
  it('soltar en la columna siguiente dispara la acción y marca el viaje', async () => {
    const order = buildOrder({ id: 'a', status: 'pending_acceptance' });
    const accepted: OrderDto = { ...order, status: 'accepted' as OrderStatus };
    vi.mocked(acceptOrder).mockResolvedValueOnce(accepted);

    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });

    expect(result.current.pendingMove).toEqual(new Map([['a', 'accepted']]));
    expect(acceptOrder).toHaveBeenCalledWith(TOKEN, 'a');

    await waitFor(() => expect(result.current.isPending('a')).toBe(false));
  });

  it('la marca se borra cuando la acción termina', async () => {
    const order = buildOrder({ id: 'a', status: 'pending_acceptance' });
    const accepted: OrderDto = { ...order, status: 'accepted' as OrderStatus };
    vi.mocked(acceptOrder).mockResolvedValueOnce(accepted);

    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });
    expect(result.current.pendingMove.has('a')).toBe(true);

    await waitFor(() => expect(result.current.pendingMove).toEqual(new Map()));
  });

  it('soltar EN COCINA sobre LISTOS dispara markReady', async () => {
    const order = buildOrder({ id: 'a', status: 'accepted' });
    const ready: OrderDto = { ...order, status: 'ready' as OrderStatus };
    vi.mocked(markReady).mockResolvedValueOnce(ready);

    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'ready'));
    });

    expect(result.current.pendingMove).toEqual(new Map([['a', 'ready']]));
    expect(markReady).toHaveBeenCalledWith(TOKEN, 'a');
    expect(acceptOrder).not.toHaveBeenCalled();

    await waitFor(() => expect(result.current.pendingMove).toEqual(new Map()));
  });

  it('un soltado inválido no llama al backend y muestra el mensaje en la tarjeta', async () => {
    const order = buildOrder({ id: 'a', status: 'ready' });

    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });

    expect(acceptOrder).not.toHaveBeenCalled();
    expect(markReady).not.toHaveBeenCalled();
    expect(result.current.errorFor('a')?.message).toBe('No se puede pasar de LISTOS a EN COCINA.');
    expect(result.current.pendingMove).toEqual(new Map());
  });

  it('ignora el soltado de un pedido que ya tiene una acción en vuelo', async () => {
    const order = buildOrder({ id: 'a', status: 'pending_acceptance' });
    let resolveAccept: (value: OrderDto) => void = () => {};
    const pending = new Promise<OrderDto>((resolve) => {
      resolveAccept = resolve;
    });
    vi.mocked(acceptOrder).mockReturnValueOnce(pending);

    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });
    await waitFor(() => expect(result.current.isPending('a')).toBe(true));

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });

    expect(acceptOrder).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAccept({ ...order, status: 'accepted' as OrderStatus });
      await pending;
    });
  });

  it('ignora el soltado de un pedido que ya no está en la cola', () => {
    const { result } = renderDrag([]);

    expect(() => {
      act(() => {
        result.current.onDragEnd(dragEvent('z', 'accepted'));
      });
    }).not.toThrow();

    expect(acceptOrder).not.toHaveBeenCalled();
    expect(markReady).not.toHaveBeenCalled();
    expect(assignRider).not.toHaveBeenCalled();
    expect(markOnTheWay).not.toHaveBeenCalled();
  });

  it('con un solo repartidor disponible asigna sin preguntar', async () => {
    const order = buildOrder({ id: 'a', status: 'ready' });
    vi.mocked(assignRider).mockResolvedValueOnce(undefined);
    const movedOrder: OrderDto = { ...order, status: 'on_the_way' as OrderStatus };
    vi.mocked(markOnTheWay).mockResolvedValueOnce(movedOrder);

    const { result, queryClient } = renderDrag([order]);
    queryClient.setQueryData(['riders'], [buildRider({ userId: 'r1', available: true })]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'on_the_way'));
    });

    await waitFor(() => expect(markOnTheWay).toHaveBeenCalledWith(TOKEN, 'a'));
    expect(assignRider).toHaveBeenCalledWith(TOKEN, 'a', 'r1');
    expect(result.current.riderPrompt).toBeNull();
    await waitFor(() => expect(result.current.pendingMove).toEqual(new Map()));
  });

  it('sin la lista de repartidores todavía cargada, pregunta en vez de arriesgarse', () => {
    // `decideRider(undefined)` es 'unknown' (Task 5): sin datos en la caché
    // de `['riders']` todavía (nadie la pobló, p. ej. porque el diálogo de
    // repartidor nunca se abrió esta sesión), el hook no puede saber si hay
    // uno, varios o ninguno disponible — mejor preguntar (que dispara su
    // propia carga) que asignar a ciegas.
    const order = buildOrder({ id: 'a', status: 'ready' });
    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'on_the_way'));
    });

    expect(result.current.riderPrompt).toEqual(order);
    expect(assignRider).not.toHaveBeenCalled();
    expect(result.current.pendingMove).toEqual(new Map());
  });

  it('con dos repartidores disponibles abre el diálogo y no llama al backend', () => {
    const order = buildOrder({ id: 'a', status: 'ready' });
    const { result, queryClient } = renderDrag([order]);
    queryClient.setQueryData(
      ['riders'],
      [buildRider({ userId: 'r1', available: true }), buildRider({ userId: 'r2', available: true })],
    );

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'on_the_way'));
    });

    expect(result.current.riderPrompt).toEqual(order);
    expect(assignRider).not.toHaveBeenCalled();
    expect(result.current.pendingMove).toEqual(new Map());
  });

  it('sin repartidores disponibles devuelve la tarjeta con el aviso', () => {
    const order = buildOrder({ id: 'a', status: 'ready' });
    const { result, queryClient } = renderDrag([order]);
    queryClient.setQueryData(['riders'], []);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'on_the_way'));
    });

    expect(result.current.errorFor('a')?.message).toBe('No hay repartidores disponibles.');
    expect(result.current.pendingMove).toEqual(new Map());
    expect(assignRider).not.toHaveBeenCalled();
  });

  it('si la asignación automática falla, refresca la lista de repartidores', async () => {
    const order = buildOrder({ id: 'a', status: 'ready' });
    const message = 'El repartidor ya no está disponible';
    vi.mocked(assignRider).mockRejectedValueOnce(new ApiError(409, message));

    const { result, queryClient } = renderDrag([order]);
    queryClient.setQueryData(['riders'], [buildRider({ userId: 'r1', available: true })]);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'on_the_way'));
    });

    await waitFor(() => expect(result.current.errorFor('a')?.message).toBe(message));
    expect(markOnTheWay).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['riders'] });
    await waitFor(() => expect(result.current.pendingMove).toEqual(new Map()));
  });

  it('activeOrder sigue al arrastre: se prende en onDragStart y se apaga en onDragEnd', async () => {
    const order = buildOrder({ id: 'a', status: 'pending_acceptance' });
    const accepted: OrderDto = { ...order, status: 'accepted' as OrderStatus };
    vi.mocked(acceptOrder).mockResolvedValueOnce(accepted);

    const { result } = renderDrag([order]);
    expect(result.current.activeOrder).toBeNull();

    act(() => {
      result.current.onDragStart(dragStartEvent('a'));
    });
    expect(result.current.activeOrder).toEqual(order);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });
    expect(result.current.activeOrder).toBeNull();

    await waitFor(() => expect(result.current.pendingMove).toEqual(new Map()));
  });

  it('activeOrder también se apaga al cancelar el arrastre', () => {
    const order = buildOrder({ id: 'a', status: 'ready' });
    const { result } = renderDrag([order]);

    act(() => {
      result.current.onDragStart(dragStartEvent('a'));
    });
    expect(result.current.activeOrder).toEqual(order);

    act(() => {
      result.current.onDragCancel();
    });
    expect(result.current.activeOrder).toBeNull();
  });

  /**
   * Revisión final (Important 3): dos pedidos distintos con una acción en
   * vuelo A LA VEZ tienen que mostrar su propio destino de viaje
   * simultáneamente, y ninguno puede borrar la entrada del otro al resolver.
   * Antes de este fix, `pendingMove` era un único valor: soltar B mientras A
   * seguía en vuelo pisaba la marca de A (que "saltaba hacia atrás" a su
   * columna de origen mientras su propia request seguía en el aire).
   */
  it('dos pedidos distintos pueden viajar a la vez sin pisarse', async () => {
    const orderA = buildOrder({ id: 'a', status: 'pending_acceptance' });
    const orderB = buildOrder({ id: 'b', status: 'accepted' });

    let resolveAccept: (value: OrderDto) => void = () => {};
    const acceptPending = new Promise<OrderDto>((resolve) => {
      resolveAccept = resolve;
    });
    vi.mocked(acceptOrder).mockReturnValueOnce(acceptPending);

    let resolveReady: (value: OrderDto) => void = () => {};
    const readyPending = new Promise<OrderDto>((resolve) => {
      resolveReady = resolve;
    });
    vi.mocked(markReady).mockReturnValueOnce(readyPending);

    const { result } = renderDrag([orderA, orderB]);

    act(() => {
      result.current.onDragEnd(dragEvent('a', 'accepted'));
    });
    act(() => {
      result.current.onDragEnd(dragEvent('b', 'ready'));
    });

    expect(result.current.pendingMove).toEqual(
      new Map([
        ['a', 'accepted'],
        ['b', 'ready'],
      ]),
    );

    await act(async () => {
      resolveAccept({ ...orderA, status: 'accepted' as OrderStatus });
      await acceptPending;
    });

    // A ya resolvió y se borró su propia entrada — la de B, todavía en
    // vuelo, tiene que seguir intacta: ni se borró de más, ni A "revivió"
    // la de B.
    await waitFor(() => expect(result.current.pendingMove.has('a')).toBe(false));
    expect(result.current.pendingMove.get('b')).toBe('ready');

    await act(async () => {
      resolveReady({ ...orderB, status: 'ready' as OrderStatus });
      await readyPending;
    });

    await waitFor(() => expect(result.current.pendingMove).toEqual(new Map()));
  });
});
