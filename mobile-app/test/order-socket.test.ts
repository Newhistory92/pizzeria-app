import { io } from 'socket.io-client';

import { API_BASE_URL, setAuthToken } from '@/lib/api/client';
import { subscribeToOrder } from '@/lib/realtime/order-socket';
import type { OrderDto } from '@/types/api';

/**
 * Task 5 de la rebanada 3 (seguimiento): wrapper fino sobre
 * `socket.io-client` que se conecta al gateway del backend
 * (`backend/src/modules/realtime/orders.gateway.ts`), se suscribe a la sala
 * de un pedido y entrega los `order:status` que lleguen. El gateway
 * autentica por `socket.handshake.auth.token`, no por header HTTP, y las
 * salas no sobreviven a una reconexión — por eso `subscribe:order` se
 * reemite en cada `connect`, primero incluido.
 *
 * `socket.io-client` está mockeado: ningún test de este archivo abre una
 * conexión de red real. `fakeSocket` imita el subconjunto de la API de
 * `Socket` que usa `order-socket.ts` (`on`/`emit`/`close`), más `fire` y
 * `ack`, dos helpers de este mock para disparar eventos y acks a mano.
 */
jest.mock('socket.io-client', () => ({
  io: jest.fn(),
}));

const mockedIo = io as jest.MockedFunction<typeof io>;

type Listener = (...args: unknown[]) => void;

interface FakeSocket {
  on: jest.Mock;
  emit: jest.Mock;
  close: jest.Mock;
  /** Dispara a mano los listeners registrados con `on(event, ...)`. */
  fire: (event: string, ...args: unknown[]) => void;
  /** Responde el ack de la última llamada a `emit('subscribe:order', ...)`. */
  ack: (response: { ok: boolean }) => void;
}

function createFakeSocket(): FakeSocket {
  const listeners = new Map<string, Listener[]>();

  const socket: FakeSocket = {
    on: jest.fn((event: string, listener: Listener) => {
      const existing = listeners.get(event) ?? [];
      listeners.set(event, [...existing, listener]);
      return socket;
    }),
    emit: jest.fn(),
    close: jest.fn(),
    fire(event: string, ...args: unknown[]) {
      for (const listener of listeners.get(event) ?? []) {
        listener(...args);
      }
    },
    ack(response: { ok: boolean }) {
      const call = socket.emit.mock.calls.find(([event]: [string]) => event === 'subscribe:order');
      const callback = call?.[2] as Listener | undefined;
      callback?.(response);
    },
  };

  return socket;
}

const ORDER = { id: 'ord-1' } as OrderDto;

describe('subscribeToOrder', () => {
  let fakeSocket: ReturnType<typeof createFakeSocket>;
  let onOrder: jest.Mock;

  beforeEach(() => {
    fakeSocket = createFakeSocket();
    mockedIo.mockReturnValue(fakeSocket as unknown as ReturnType<typeof io>);
    onOrder = jest.fn();
    setAuthToken('tok-1');
  });

  afterEach(() => {
    setAuthToken(null);
    jest.clearAllMocks();
  });

  it('conecta con el token en el handshake, no en un header', () => {
    subscribeToOrder('ord-1', { onOrder });

    expect(io).toHaveBeenCalledWith(
      API_BASE_URL,
      expect.objectContaining({
        auth: { token: 'tok-1' },
      }),
    );
  });

  it('se suscribe a la sala del pedido al conectar', () => {
    subscribeToOrder('ord-1', { onOrder });
    fakeSocket.fire('connect');

    expect(fakeSocket.emit).toHaveBeenCalledWith('subscribe:order', { orderId: 'ord-1' }, expect.any(Function));
  });

  it('vuelve a suscribirse en cada reconexión', () => {
    subscribeToOrder('ord-1', { onOrder });
    fakeSocket.fire('connect');
    fakeSocket.fire('disconnect');
    fakeSocket.fire('connect');

    expect(fakeSocket.emit.mock.calls.filter(([event]: [string]) => event === 'subscribe:order')).toHaveLength(2);
  });

  it('deja de escuchar si el servidor responde que la sala no es suya', () => {
    subscribeToOrder('ord-1', { onOrder });
    fakeSocket.fire('connect');
    fakeSocket.ack({ ok: false });

    expect(fakeSocket.close).toHaveBeenCalled();
  });

  it('entrega el pedido que llega por order:status', () => {
    subscribeToOrder('ord-1', { onOrder });
    fakeSocket.fire('connect');
    fakeSocket.ack({ ok: true });
    fakeSocket.fire('order:status', ORDER);

    expect(onOrder).toHaveBeenCalledWith(ORDER);
  });

  it('la función que devuelve cierra el socket', () => {
    subscribeToOrder('ord-1', { onOrder })();

    expect(fakeSocket.close).toHaveBeenCalled();
  });
});
