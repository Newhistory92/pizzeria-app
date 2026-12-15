import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderDto } from '../orders/types';
import { connectKitchenSocket, type KitchenSocketHandlers, type StockLowEvent } from './socket';

/**
 * `socket.io-client` se mockea entero: el fake expone `on`/`off`/`emit`/
 * `disconnect` espiados y un registro de listeners propio, para poder
 * disparar los eventos que el backend mandaría (`connect`, `connect_error`,
 * `disconnect`, los eventos de cocina) sin red ni servidor real. `io` en sí
 * también es un spy, para poder revisar con qué args se lo llamó.
 *
 * `vi.hoisted` porque `vi.mock` se eleva por encima de los imports: sin
 * esto, las variables que el factory de `vi.mock` necesita (el socket
 * falso) todavía no existirían en ese punto de la ejecución.
 */
const { fakeSocket, ioMock, trigger, listeners } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  function on(event: string, cb: (...args: unknown[]) => void) {
    if (!listeners.has(event)) {
      listeners.set(event, new Set());
    }
    listeners.get(event)!.add(cb);
  }

  function off(event: string, cb: (...args: unknown[]) => void) {
    listeners.get(event)?.delete(cb);
  }

  const fakeSocket = {
    on: vi.fn(on),
    off: vi.fn(off),
    emit: vi.fn(),
    disconnect: vi.fn(),
  };

  function trigger(event: string, ...args: unknown[]) {
    for (const cb of listeners.get(event) ?? []) {
      cb(...args);
    }
  }

  const ioMock = vi.fn((_url?: string, _opts?: Record<string, unknown>) => fakeSocket);

  return { fakeSocket, ioMock, trigger, listeners };
});

vi.mock('socket.io-client', () => ({ io: ioMock }));

function makeHandlers(): KitchenSocketHandlers {
  return {
    onOrderNew: vi.fn(),
    onOrderUpdated: vi.fn(),
    onStatus: vi.fn(),
    onStockLow: vi.fn(),
    onConnectionChange: vi.fn(),
  };
}

const sampleOrder = { id: 'order-1' } as OrderDto;
const sampleStockEvent: StockLowEvent = {
  ingredientId: 'ing-1',
  name: 'Muzzarella',
  stockQuantity: '1.500',
  minStock: '2.000',
};

beforeEach(() => {
  ioMock.mockClear();
  fakeSocket.on.mockClear();
  fakeSocket.off.mockClear();
  fakeSocket.emit.mockClear();
  fakeSocket.disconnect.mockClear();
  listeners.clear();
});

describe('connectKitchenSocket', () => {
  it('conecta mandando el token en auth', () => {
    connectKitchenSocket('token-abc', makeHandlers());

    expect(ioMock).toHaveBeenCalledTimes(1);
    const [, options] = ioMock.mock.calls[0] as [string, { auth: { token: string } }];
    expect(options.auth).toEqual({ token: 'token-abc' });
  });

  it('reporta connecting al iniciar, antes de cualquier evento del socket', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('connecting');
  });

  it('se suscribe a la sala de cocina al conectar', () => {
    connectKitchenSocket('token-abc', makeHandlers());

    trigger('connect');

    expect(fakeSocket.emit).toHaveBeenCalledWith('subscribe:kitchen', expect.any(Function));
  });

  it('pasa a connected cuando el ack de subscribe:kitchen acepta', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    trigger('connect');
    const ack = fakeSocket.emit.mock.calls[0][1] as (res: { ok: boolean }) => void;
    ack({ ok: true });

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('connected');
  });

  it('reporta rejected cuando el ack de subscribe:kitchen rechaza (rol sin permiso)', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    trigger('connect');
    const ack = fakeSocket.emit.mock.calls[0][1] as (res: { ok: boolean }) => void;
    ack({ ok: false });

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('rejected');
  });

  it('mapea cada evento del backend a su handler', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    trigger('kitchen:order-new', sampleOrder);
    trigger('kitchen:order-updated', sampleOrder);
    trigger('order:status', sampleOrder);
    trigger('stock:low', sampleStockEvent);

    expect(handlers.onOrderNew).toHaveBeenCalledWith(sampleOrder);
    expect(handlers.onOrderUpdated).toHaveBeenCalledWith(sampleOrder);
    expect(handlers.onStatus).toHaveBeenCalledWith(sampleOrder);
    expect(handlers.onStockLow).toHaveBeenCalledWith(sampleStockEvent);
  });

  it('reporta rejected cuando el handshake falla por auth', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-vencido', handlers);

    trigger('connect_error', new Error('Authentication error: invalid token'));

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('rejected');
  });

  it('reporta disconnected cuando el connect_error no es de auth', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    trigger('connect_error', new Error('xhr poll error'));

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('disconnected');
  });

  it('reporta disconnected cuando se corta la conexión', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    trigger('disconnect', 'transport close');

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('disconnected');
  });

  // Ruling del controller: contra el backend real, un token vencido/
  // inválido/revocado nunca dispara `connect_error` — `handleConnection`
  // corre después de que el handshake ya completó y corta con
  // `socket.disconnect(true)`, que el cliente ve como `disconnect` con la
  // razón fija de Socket.IO `'io server disconnect'` (sólo se da cuando es
  // el SERVIDOR el que cuelga). Confirmado leyendo los cinco
  // `socket.disconnect(true)` del gateway (los tres de `handleConnection` y
  // el del sweep `disconnectRevokedStaff`): los cinco son rechazo de
  // auth/rol, ninguno benigno.
  it('reporta rejected cuando el disconnect viene del servidor (token/rol rechazado)', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-vencido', handlers);

    trigger('disconnect', 'io server disconnect');

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('rejected');
  });

  it('reporta disconnected cuando el disconnect NO viene del servidor', () => {
    const handlers = makeHandlers();
    connectKitchenSocket('token-abc', handlers);

    trigger('disconnect', 'ping timeout');

    expect(handlers.onConnectionChange).toHaveBeenCalledWith('disconnected');
  });

  it('desconecta y deja de notificar al limpiar', () => {
    const handlers = makeHandlers();
    const cleanup = connectKitchenSocket('token-abc', handlers);

    cleanup();

    expect(fakeSocket.disconnect).toHaveBeenCalledTimes(1);

    // Tras la limpieza, los listeners fueron removidos: disparar un evento
    // del backend ya no debería notificar a los handlers.
    (handlers.onOrderNew as ReturnType<typeof vi.fn>).mockClear();
    trigger('kitchen:order-new', sampleOrder);
    expect(handlers.onOrderNew).not.toHaveBeenCalled();
  });
});
