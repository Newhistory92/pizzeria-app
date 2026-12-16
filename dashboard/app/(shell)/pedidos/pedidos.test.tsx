import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { Session } from '../../../lib/auth/session';
import type { OrderDto, OrderHistoryPage } from '../../../lib/orders/types';
import type { KitchenSocketHandlers } from '../../../lib/realtime/socket';
import PedidosPage from './page';

/**
 * Mismo reemplazo que `cocina.test.tsx`: lo que le interesa a esta página es
 * cómo reacciona a los eventos que `connectKitchenSocket` reporta, no cómo
 * ese módulo arma la conexión real.
 */
const connectKitchenSocketMock = vi.fn();

vi.mock('../../../lib/realtime/socket', () => ({
  connectKitchenSocket: (...args: unknown[]) => connectKitchenSocketMock(...args),
}));

/**
 * Espía del player de audio real — la Review Focus de esta tarea exige
 * probar que el tablero embebido JAMÁS lo toca (ni siquiera se importa
 * `NewOrderAlert`, el único consumidor de `createAlertPlayer`).
 */
const { mockPlayer } = vi.hoisted(() => ({
  mockPlayer: {
    unlock: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    isBlocked: vi.fn(() => false),
  },
}));

const { createAlertPlayerMock } = vi.hoisted(() => ({
  createAlertPlayerMock: vi.fn(() => mockPlayer),
}));

vi.mock('../../../lib/audio/alert', () => ({
  createAlertPlayer: createAlertPlayerMock,
  ALERT_INTERVAL_MS: 10_000,
}));

const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

const TOKEN = 't0k3n';

function aSession(overrides: Partial<Omit<Session, 'user'>> & { user?: Partial<Session['user']> } = {}): Session {
  const { user, ...rest } = overrides;
  return {
    accessToken: TOKEN,
    expiresAt: Date.now() + 60 * 60_000,
    ...rest,
    user: {
      id: 'u1',
      email: 'ana@pizzeria.com',
      name: 'Ana',
      role: 'admin',
      ...user,
    },
  };
}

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
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function mockQueue(orders: OrderDto[]) {
  server.use(http.get('*/admin/orders', () => HttpResponse.json(orders)));
}

function mockHistory(page: OrderHistoryPage) {
  server.use(http.get('*/admin/orders/history', () => HttpResponse.json(page)));
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <PedidosPage />
      </SessionGate>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
  connectKitchenSocketMock.mockReset();
  connectKitchenSocketMock.mockImplementation(() => vi.fn());
  createAlertPlayerMock.mockClear();
  mockPlayer.unlock.mockReset();
  mockPlayer.start.mockReset();
  mockPlayer.stop.mockReset();
  mockPlayer.isBlocked.mockReset();
  mockPlayer.isBlocked.mockReturnValue(false);
});

afterEach(() => {
  clearSession();
  vi.useRealTimers();
});

describe('/pedidos', () => {
  it('arranca en el tablero y cambia a historial', async () => {
    saveSession(aSession());
    mockQueue([buildOrder({ id: 'a', orderNumber: 1043, status: 'pending_acceptance' })]);
    mockHistory({ orders: [buildOrder({ id: 'b', orderNumber: 2050, status: 'delivered' })], total: 1 });

    renderPage();

    expect(await screen.findByText('NUEVOS')).toBeInTheDocument();
    expect(screen.queryByText('#2050')).not.toBeInTheDocument();

    screen.getByRole('tab', { name: 'Historial' }).click();

    expect(await screen.findByText('#2050')).toBeInTheDocument();
    expect(screen.queryByText('NUEVOS')).not.toBeInTheDocument();

    screen.getByRole('tab', { name: 'Tablero' }).click();

    expect(await screen.findByText('NUEVOS')).toBeInTheDocument();
  });

  it('no hace sonar la alerta en el tablero embebido', async () => {
    saveSession(aSession());
    mockQueue([buildOrder({ id: 'a', orderNumber: 1043, status: 'pending_acceptance' })]);
    mockHistory({ orders: [], total: 0 });

    renderPage();

    await screen.findByText('NUEVOS');

    const call = connectKitchenSocketMock.mock.calls.at(-1) as [string, KitchenSocketHandlers] | undefined;
    expect(call).toBeDefined();
    const handlers = call![1];

    handlers.onOrderNew(buildOrder({ id: 'fresh', orderNumber: 9999, status: 'pending_acceptance' }));

    await waitFor(() => expect(screen.getByText('#9999')).toBeInTheDocument());

    // El player de audio ni se construye: `NewOrderAlert` (su único consumidor) no está montado acá.
    expect(createAlertPlayerMock).not.toHaveBeenCalled();
    expect(mockPlayer.start).not.toHaveBeenCalled();
    expect(mockPlayer.unlock).not.toHaveBeenCalled();
    expect(screen.queryByText('Activar sonido')).not.toBeInTheDocument();
  });

  /**
   * Ruling del controller (el brief de la Task 11 se olvidó de listar
   * `AssignRiderDialog` en "Consumes", pero el plan, sección Architecture,
   * es explícito en que tarjeta/acciones/detalle/asignación de repartidor
   * son el mismo dominio en `/cocina` y en `/pedidos` — solo cambia el
   * layout). Mismo test que `cocina.test.tsx`: dos pedidos en LISTOS, el
   * botón "Asignar repartidor" de cada tarjeta tiene que abrir el diálogo
   * para SU pedido, no para el primero de la columna.
   */
  it('abre el diálogo de asignar repartidor para el pedido correcto, no para el primero de la columna', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'r1', orderNumber: 3001, status: 'ready' }),
      buildOrder({ id: 'r2', orderNumber: 3002, status: 'ready' }),
    ]);
    mockHistory({ orders: [], total: 0 });
    server.use(http.get('*/admin/riders', () => HttpResponse.json([])));

    renderPage();

    const asignarButtons = await screen.findAllByRole('button', { name: 'Asignar repartidor' });
    expect(asignarButtons).toHaveLength(2);

    act(() => {
      asignarButtons[1].click();
    });

    expect(await screen.findByText('Asignar repartidor al pedido #3002')).toBeInTheDocument();
    expect(screen.queryByText('Asignar repartidor al pedido #3001')).not.toBeInTheDocument();
  });

  /**
   * Revisión final (Important, finding 2): este tablero embebido usa el
   * mismo `useKitchenQueue` que `/cocina`, pero antes del fix no mostraba
   * ningún indicio de que el feed en vivo estaba caído — el mismo
   * hallazgo de la Task 10, reaparecido acá porque el primer fix solo
   * tocó `/cocina`. Prueba que `ConnectionBanner` aparece con la conexión
   * caída/rechazada y desaparece cuando el feed se recupera, igual que en
   * `cocina.test.tsx`.
   */
  it('muestra el banner de conexión y el feed se recupera tras un rejected reconciliado', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockHistory({ orders: [], total: 0 });
    server.use(
      http.get('*/auth/me', () => HttpResponse.json({ ok: true })),
    );
    renderPage();

    await screen.findByText('NUEVOS');

    const call = connectKitchenSocketMock.mock.calls.at(-1) as [string, KitchenSocketHandlers] | undefined;
    expect(call).toBeDefined();

    // Arranca 'conectado' (el estado real previo a la caída) para que la
    // franja que importa a este test sea la que dispara la desconexión de
    // abajo, no el `'connecting'` inicial del hook.
    act(() => {
      call![1].onConnectionChange('connected');
    });
    await waitFor(() => expect(screen.queryByText('Sin conexión — reintentando')).not.toBeInTheDocument());

    act(() => {
      call![1].onConnectionChange('disconnected');
    });
    expect(await screen.findByText('Sin conexión — reintentando')).toBeInTheDocument();

    // Un `rejected` reconciliado como falso positivo (200 de /auth/me)
    // reconecta el socket solo — la franja desaparece apenas la conexión
    // nueva confirma `'connected'`.
    act(() => {
      call![1].onConnectionChange('rejected');
    });

    await waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(2), { timeout: 3_000 });

    const newHandlers = connectKitchenSocketMock.mock.calls.at(-1)![1] as KitchenSocketHandlers;
    act(() => {
      newHandlers.onConnectionChange('connected');
    });

    await waitFor(() => expect(screen.queryByText('Sin conexión — reintentando')).not.toBeInTheDocument());
  }, 10_000);

  /**
   * Task 7, Step 1: mismo criterio que `cocina.test.tsx` — la precarga de
   * repartidores (`useQuery` sin `enabled` en `PedidosBoardTablero`) tiene
   * que dispararse al montar el tablero, sin que nadie haya abierto
   * `AssignRiderDialog` todavía.
   */
  it('precarga los repartidores al montar el tablero', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockHistory({ orders: [], total: 0 });
    const ridersSpy = vi.fn();
    server.use(
      http.get('*/admin/riders', () => {
        ridersSpy();
        return HttpResponse.json([]);
      }),
    );
    renderPage();

    await screen.findByText('NUEVOS');

    await waitFor(() => expect(ridersSpy).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  /**
   * Task 7, Step 1: mismo criterio que `cocina.test.tsx` — el `pending_move`/
   * `data-droppable-id` de cada columna ya existía desde la Task 6 sin
   * ningún `DndContext` alrededor, así que lo que de verdad distingue "este
   * tablero montó el arrastre" es que las tarjetas queden arrastrables
   * (`aria-roledescription`, que dnd-kit sólo agrega cuando `OrderColumns`
   * recibe `draggable`) — en español (`'tarjeta arrastrable'`, revisión
   * final Important 4), no el default en inglés de dnd-kit.
   */
  it('el tablero queda dentro de un contexto de arrastre', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'a', orderNumber: 4001, status: 'pending_acceptance' }),
      buildOrder({ id: 'b', orderNumber: 4002, status: 'accepted' }),
      buildOrder({ id: 'c', orderNumber: 4003, status: 'ready' }),
      buildOrder({ id: 'd', orderNumber: 4004, status: 'on_the_way' }),
    ]);
    mockHistory({ orders: [], total: 0 });
    renderPage();

    await screen.findByText('NUEVOS');

    expect(screen.getByTestId('kitchen-column-pending_acceptance')).toHaveAttribute(
      'data-droppable-id',
      'pending_acceptance',
    );
    expect(screen.getByTestId('kitchen-column-accepted')).toHaveAttribute('data-droppable-id', 'accepted');
    expect(screen.getByTestId('kitchen-column-ready')).toHaveAttribute('data-droppable-id', 'ready');
    expect(screen.getByTestId('kitchen-column-on_the_way')).toHaveAttribute('data-droppable-id', 'on_the_way');

    const tarjeta = await screen.findByRole('button', { name: 'Pedido #4001' });
    expect(tarjeta).toHaveAttribute('aria-roledescription', 'tarjeta arrastrable');
  });
});
