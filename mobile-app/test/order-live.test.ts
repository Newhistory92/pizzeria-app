import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useOrder } from '@/hooks/use-order';
import { NetworkError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { OrderSocketHandlers } from '@/lib/realtime/order-socket';
import { subscribeToOrder } from '@/lib/realtime/order-socket';
import type { UseSessionResult } from '@/store/session';
import { useSession } from '@/store/session';
import type { OrderDto } from '@/types/api';

/**
 * Task 6 de la rebanada 3 (seguimiento): agrega al hook de pedido (Task 15,
 * `order-screen.test.tsx`) el canal en vivo (Task 5), la recarga periódica y
 * la frescura (§7.4/§8 del spec). Mockeamos `api` y
 * `lib/realtime/order-socket` directo — mismo motivo que ese archivo: avanzar
 * el reloj simulado mientras una petición de red real está en vuelo es
 * frágil, y acá además hace falta controlar a mano cuándo "llega" algo por
 * el canal o la app "vuelve al frente". `renderHook` en esta versión de
 * `@testing-library/react-native` devuelve una promesa (mismo motivo que
 * `await render(...)` en `order-screen.test.tsx`) — hay que esperarla para
 * que la carga inicial (`api.order`) ya haya resuelto antes de interactuar.
 */

jest.mock('@/lib/realtime/order-socket', () => ({
  subscribeToOrder: jest.fn(),
}));

jest.mock('@/store/session', () => ({
  useSession: jest.fn(),
}));

const mockedSubscribeToOrder = subscribeToOrder as jest.MockedFunction<typeof subscribeToOrder>;
const mockedUseSession = useSession as jest.MockedFunction<typeof useSession>;

const ORDER: OrderDto = {
  id: 'ord-1',
  orderNumber: 1043,
  status: 'accepted',
  paymentMethod: 'cash',
  paymentStatus: 'pending',
  subtotalCents: 572000,
  deliveryFeeCents: 160000,
  discountTotalCents: 0,
  totalCents: 632000,
  etaMinMinutes: 35,
  etaMaxMinutes: 50,
  address: { formattedAddress: 'Av. Siempre Viva 742', referenceNote: null },
  discounts: [],
  createdAt: new Date().toISOString(),
  deliveryCode: 'AB12',
  statusHistory: [],
  rating: null,
};

const DEFAULT_SESSION: UseSessionResult = {
  user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
  isHydrated: true,
  signIn: jest.fn(),
  signOut: jest.fn(),
};

/**
 * Monta `useOrder('ord-1')` con `api.order` resuelto a `ORDER` (más los
 * overrides) y la sesión ya hidratada (más los overrides). Devuelve lo mismo
 * que `renderHook` — ya con el pedido inicial cargado (incluido el efecto
 * del canal en vivo, si corresponde), para que las pruebas puedan emitir
 * eventos o avanzar el reloj de entrada.
 */
async function renderUseOrder(orderOverrides: Partial<OrderDto> = {}, sessionOverrides: Partial<UseSessionResult> = {}) {
  mockedUseSession.mockReturnValue({ ...DEFAULT_SESSION, ...sessionOverrides });
  (api.order as jest.Mock).mockResolvedValue({ ...ORDER, ...orderOverrides });
  mockedSubscribeToOrder.mockReturnValue(jest.fn());

  return await renderHook(() => useOrder('ord-1'));
}

/** Entrega el `order:status` que llegaría por el canal — la suscripción más reciente. */
function emitirPorElCanal(order: OrderDto) {
  const lastCall = mockedSubscribeToOrder.mock.calls.at(-1);
  const handlers = lastCall?.[1] as OrderSocketHandlers | undefined;
  handlers?.onOrder(order);
}

/** Dispara el listener de `AppState` que el hook registró, como si la app volviera al frente. */
function volverAlFrente() {
  const calls = (AppState.addEventListener as jest.Mock).mock.calls;
  const call = calls.find(([event]: [string]) => event === 'change');
  const handler = call?.[1] as ((state: string) => void) | undefined;
  handler?.('active');
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(api, 'order');
  // El pedido `pending_payment` de este archivo dispara el lazo de
  // verificación de pago ya existente (Task 15) — sin mockear `syncPayment`
  // acá, ese `POST /orders/:id/payment/sync` pasaría por MSW y traería el
  // `fakeOrder` de `test/handlers.ts`, que está en `pending_acceptance` (un
  // estado vivo), ensuciando exactamente lo que este archivo prueba que NO
  // pasa para `pending_payment`.
  jest.spyOn(api, 'syncPayment').mockResolvedValue({ ...ORDER, status: 'pending_payment' });
  mockedSubscribeToOrder.mockClear();
  mockedUseSession.mockClear();
  (AppState.addEventListener as jest.Mock).mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useOrder — pedido en vivo', () => {
  it('actualiza el pedido cuando llega uno por el canal', async () => {
    const { result } = await renderUseOrder();

    await act(async () => emitirPorElCanal({ ...ORDER, status: 'on_the_way' }));

    expect(result.current.order?.status).toBe('on_the_way');
  });

  it('ignora un pedido de otro id', async () => {
    const { result } = await renderUseOrder();

    await act(async () => emitirPorElCanal({ ...ORDER, id: 'otro', status: 'delivered' }));

    expect(result.current.order?.status).toBe('accepted');
  });

  it('recarga cada 20 segundos mientras el pedido está vivo', async () => {
    await renderUseOrder();

    await act(async () => {
      jest.advanceTimersByTime(20_000);
    });

    expect(api.order).toHaveBeenCalledTimes(2);
  });

  it('no recarga un pedido entregado', async () => {
    await renderUseOrder({ status: 'delivered' });

    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });

    expect(api.order).toHaveBeenCalledTimes(1);
  });

  it('no abre el canal ni recarga mientras se verifica el pago', async () => {
    await renderUseOrder({ status: 'pending_payment' });

    expect(subscribeToOrder).not.toHaveBeenCalled();
  });

  it('no conecta antes de que la sesión esté hidratada', async () => {
    await renderUseOrder({}, { isHydrated: false });

    expect(subscribeToOrder).not.toHaveBeenCalled();
  });

  it('recarga al volver la app al frente', async () => {
    await renderUseOrder();

    await act(async () => volverAlFrente());

    expect(api.order).toHaveBeenCalledTimes(2);
  });

  it('se marca viejo aunque el pedido en vuelo nunca resuelva (Important 3 de la revisión final)', async () => {
    const { result } = await renderUseOrder();

    // `api.order` nunca resuelve ni rechaza — simula un túnel medio muerto,
    // justo el caso que el `catch` de `reload` no puede ver por su cuenta.
    (api.order as jest.Mock).mockReturnValue(new Promise(() => {}));

    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });

    expect(result.current.isStale).toBe(true);
  });

  it('se marca viejo cuando no se puede actualizar, y se recupera al lograrlo', async () => {
    const { result } = await renderUseOrder();

    (api.order as jest.Mock).mockRejectedValue(new NetworkError('sin red'));
    await act(async () => {
      jest.advanceTimersByTime(90_000);
    });

    expect(result.current.isStale).toBe(true);
    expect(result.current.lastUpdatedLabel).toMatch(/^\d{2}:\d{2}$/);

    (api.order as jest.Mock).mockResolvedValue(ORDER);
    await act(async () => {
      jest.advanceTimersByTime(20_000);
    });

    expect(result.current.isStale).toBe(false);
  });
});
