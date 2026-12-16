import { renderToStaticMarkup } from 'react-dom/server';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { clearSession, saveSession } from '../../lib/auth/session';
import type { Session } from '../../lib/auth/session';
import type { OrderDto } from '../../lib/orders/types';
import type { KitchenSocketHandlers } from '../../lib/realtime/socket';
import CocinaPage from './page';

/**
 * El socket real se reemplaza por un espía, igual que en
 * `use-kitchen-queue.test.tsx`: lo que le interesa a esta página es cómo
 * reacciona a los estados/eventos que `connectKitchenSocket` reporta, no
 * cómo ese módulo arma la conexión.
 */
const connectKitchenSocketMock = vi.fn();

vi.mock('../../lib/realtime/socket', () => ({
  connectKitchenSocket: (...args: unknown[]) => connectKitchenSocketMock(...args),
}));

/**
 * El player de audio real se reemplaza por un espía: necesitamos poder
 * afirmar, con certeza, que un `stock:low` nunca lo toca (spec: "importante
 * pero no urgente", a diferencia de la alerta sonora de pedido nuevo).
 */
const { mockPlayer } = vi.hoisted(() => ({
  mockPlayer: {
    unlock: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    isBlocked: vi.fn(() => false),
  },
}));

vi.mock('../../lib/audio/alert', () => ({
  createAlertPlayer: vi.fn(() => mockPlayer),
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

function minutes(n: number): number {
  return Date.now() + n * 60_000;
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

/** Handlers que la página le pasó a la última llamada de `connectKitchenSocket`. */
function latestHandlers(): KitchenSocketHandlers {
  const call = connectKitchenSocketMock.mock.calls.at(-1) as [string, KitchenSocketHandlers] | undefined;
  if (!call) {
    throw new Error('connectKitchenSocket no fue llamado todavía');
  }
  return call[1];
}

function mockQueue(orders: OrderDto[]) {
  server.use(http.get('*/admin/orders', () => HttpResponse.json(orders)));
}

function mockStoreStatus() {
  server.use(
    http.get('*/store/status', () =>
      HttpResponse.json({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 }),
    ),
  );
}

let authMeCallCount = 0;

function mockAuthMe(status: 200 | 401 | 403) {
  server.use(
    http.get('*/auth/me', () => {
      authMeCallCount += 1;
      if (status === 200) {
        return HttpResponse.json({ ok: true });
      }
      return new HttpResponse(null, { status });
    }),
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CocinaPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
  authMeCallCount = 0;
  connectKitchenSocketMock.mockReset();
  connectKitchenSocketMock.mockImplementation(() => vi.fn());
  mockPlayer.unlock.mockReset();
  mockPlayer.start.mockReset();
  mockPlayer.stop.mockReset();
  mockPlayer.isBlocked.mockReset();
  mockPlayer.isBlocked.mockReturnValue(false);
  mockStoreStatus();
});

afterEach(() => {
  clearSession();
  vi.useRealTimers();
});

describe('/cocina', () => {
  it('renderiza las cuatro columnas con la cola', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'a', status: 'pending_acceptance' }),
      buildOrder({ id: 'b', status: 'accepted' }),
      buildOrder({ id: 'c', status: 'ready' }),
      buildOrder({ id: 'd', status: 'on_the_way' }),
    ]);

    renderPage();

    expect(await screen.findByText('NUEVOS')).toBeInTheDocument();
    expect(screen.getByText('EN COCINA')).toBeInTheDocument();
    expect(screen.getByText('LISTOS')).toBeInTheDocument();
    expect(screen.getByText('EN CAMINO')).toBeInTheDocument();

    const nuevos = screen.getByTestId('kitchen-column-pending_acceptance');
    expect(await within(nuevos).findByText('#1043')).toBeInTheDocument();
  });

  it('muestra el banner mientras está desconectado y lo saca al reconectar', async () => {
    saveSession(aSession());
    mockQueue([]);
    renderPage();

    await screen.findByText('NUEVOS');

    act(() => {
      latestHandlers().onConnectionChange('disconnected');
    });
    expect(await screen.findByText('Sin conexión — reintentando')).toBeInTheDocument();

    act(() => {
      latestHandlers().onConnectionChange('connected');
    });
    await waitFor(() => expect(screen.queryByText('Sin conexión — reintentando')).not.toBeInTheDocument());
  });

  it('bloquea la pantalla entera cuando la sesión vence', async () => {
    saveSession(aSession({ expiresAt: minutes(-1) }));
    mockQueue([]);
    renderPage();

    expect(await screen.findByText(/sesión vencida/i)).toBeInTheDocument();
    expect(screen.queryByText('NUEVOS')).not.toBeInTheDocument();
  });

  it('ante un rechazo del socket, reconcilia contra /auth/me antes de bloquear', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockAuthMe(200);
    renderPage();

    await screen.findByText('NUEVOS');

    act(() => {
      latestHandlers().onConnectionChange('rejected');
    });

    await waitFor(() => expect(authMeCallCount).toBe(1));

    // 200: no fue una revocación real — la pantalla sigue viva, nunca bloqueada.
    expect(screen.queryByText(/sesión vencida/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/ya no tenés acceso/i)).not.toBeInTheDocument();
    expect(screen.getByText('NUEVOS')).toBeInTheDocument();
  });

  /**
   * Revisión post-entrega (Critical): el test de arriba solo probaba que la
   * pantalla no se bloqueaba, nunca que el feed en vivo seguía vivo de
   * verdad. `socket.io-client` destruye el socket ante un
   * `disconnect(true)` del servidor y NO lo reconecta solo (a diferencia de
   * una caída de red común) — sin `reconnectSocket()`, un 200 de
   * `/auth/me` dejaba la pantalla "viva pero muerta": sin bloqueo, pero
   * también sin ningún evento más por el resto del turno. Acá se verifica
   * el round-trip completo: tras el 200, `connectKitchenSocket` se llama
   * una SEGUNDA vez (conexión nueva, no una resurrección de la vieja) y un
   * `onOrderNew` de ESA conexión nueva sí actualiza la cola en pantalla.
   */
  it('tras un 200 de /auth/me, reabre el socket y el feed vuelve a recibir pedidos', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockAuthMe(200);
    renderPage();

    await screen.findByText('NUEVOS');
    expect(connectKitchenSocketMock).toHaveBeenCalledTimes(1);

    act(() => {
      latestHandlers().onConnectionChange('rejected');
    });
    await waitFor(() => expect(authMeCallCount).toBe(1));

    // La reconexión tiene una pausa mínima a propósito (no es un loop
    // síncrono) — hay que esperarla con timers reales.
    await waitFor(() => expect(connectKitchenSocketMock).toHaveBeenCalledTimes(2), { timeout: 3_000 });

    act(() => {
      latestHandlers().onOrderNew(buildOrder({ id: 'tras-reconexion', orderNumber: 2050 }));
    });

    const nuevos = screen.getByTestId('kitchen-column-pending_acceptance');
    expect(await within(nuevos).findByText('#2050')).toBeInTheDocument();
  }, 10_000);

  it('bloquea cuando /auth/me confirma el rechazo', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockAuthMe(403);
    renderPage();

    await screen.findByText('NUEVOS');

    act(() => {
      latestHandlers().onConnectionChange('rejected');
    });

    expect(await screen.findByText(/ya no tenés acceso/i)).toBeInTheDocument();
    expect(screen.queryByText('NUEVOS')).not.toBeInTheDocument();
  });

  it('bloquea con el mensaje de sesión vencida cuando /auth/me responde 401 ante un rechazo', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockAuthMe(401);
    renderPage();

    await screen.findByText('NUEVOS');

    act(() => {
      latestHandlers().onConnectionChange('rejected');
    });

    expect(await screen.findByText(/sesión vencida/i)).toBeInTheDocument();
  });

  it('avisa 30 minutos antes de que venza el token sin tapar el tablero', async () => {
    saveSession(aSession({ expiresAt: minutes(20) }));
    mockQueue([]);
    renderPage();

    expect(await screen.findByText('NUEVOS')).toBeInTheDocument();
    expect(screen.getByText(/vence en menos de 30 minutos/i)).toBeInTheDocument();
  });

  it('muestra el stock bajo como aviso visual y sin sonido', async () => {
    saveSession(aSession());
    mockQueue([]);
    renderPage();

    await screen.findByText('NUEVOS');

    act(() => {
      latestHandlers().onStockLow({
        ingredientId: 'ing-1',
        name: 'Muzzarella',
        stockQuantity: '1.500',
        minStock: '2.000',
      });
    });

    expect(await screen.findByText(/Muzzarella/)).toBeInTheDocument();
    expect(mockPlayer.start).not.toHaveBeenCalled();
    expect(mockPlayer.unlock).not.toHaveBeenCalled();
  });

  it('pulsa NUEVOS mientras haya un pedido sin acusar y deja de pulsar al acusar recibo', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockPlayer.unlock.mockResolvedValue(true);
    renderPage();

    await screen.findByText('NUEVOS');
    const columna = screen.getByTestId('kitchen-column-pending_acceptance');
    expect(columna.className).not.toMatch(/animate-pulse/);

    // La alerta sonora exige un toque previo (bloqueo de autoplay de los
    // navegadores, Task 6) antes de ofrecer "Acusar recibo" — sin este
    // toque la pulsación de la columna igual tiene que activarse, pero acá
    // se lo da para poder ejercer el botón de "ya lo vi" como lo haría cocina.
    const activar = await screen.findByRole('button', { name: 'Activar sonido' });
    await act(async () => {
      activar.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      latestHandlers().onOrderNew(buildOrder({ id: 'fresh', status: 'pending_acceptance' }));
    });

    await waitFor(() => expect(columna.className).toMatch(/animate-pulse/));

    const acusar = await screen.findByRole('button', { name: 'Acusar recibo' });
    act(() => {
      acusar.click();
    });

    await waitFor(() => expect(columna.className).not.toMatch(/animate-pulse/));
  });

  /**
   * Revisión final (Critical): antes de este fix, "sin acusar" se derivaba
   * de `lastNewOrderId` (solo lo fija el handler `onOrderNew` del socket) —
   * un pedido pendiente que llega por CUALQUIER otro camino (el refetch
   * completo al reconectar, el polling de respaldo cada 10s, o uno que ya
   * estaba pendiente al montar la página) nunca encendía el sonido ni el
   * pulso. Este test fuerza ese otro camino: el pedido nuevo entra a la
   * caché vía el refetch de reconexión (`connection` pasando a
   * `'connected'`), nunca vía `onOrderNew`.
   */
  it('un pedido pendiente que llega por un refetch de la cola (no por kitchen:order-new) también enciende la alerta', async () => {
    saveSession(aSession());
    mockQueue([]);
    mockPlayer.unlock.mockResolvedValue(true);
    renderPage();

    await screen.findByText('NUEVOS');
    const columna = screen.getByTestId('kitchen-column-pending_acceptance');

    const activar = await screen.findByRole('button', { name: 'Activar sonido' });
    await act(async () => {
      activar.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(columna.className).not.toMatch(/animate-pulse/);

    // El servidor ahora tiene un pedido pendiente nuevo — se entera por el
    // refetch completo que dispara una transición a 'connected', nunca por
    // `onOrderNew`.
    mockQueue([buildOrder({ id: 'via-refetch', status: 'pending_acceptance' })]);
    act(() => {
      latestHandlers().onConnectionChange('disconnected');
    });
    act(() => {
      latestHandlers().onConnectionChange('connected');
    });

    await within(columna).findByText('#1043');
    await waitFor(() => expect(columna.className).toMatch(/animate-pulse/));
    expect(await screen.findByRole('button', { name: 'Acusar recibo' })).toBeInTheDocument();
  });

  /**
   * Revisión final, hallazgo plegado (Minor 1 del reviewer): el spec pide
   * que la alerta calle "hasta que alguien toca la tarjeta O la acepta" —
   * tocar una tarjeta tiene que acusar recibo de ESE pedido puntual, sin
   * tocar el estado de las demás tarjetas pendientes que siguen sin abrirse.
   */
  it('abrir una tarjeta acusa recibo de ese pedido sin silenciar a los demás pendientes', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'a', orderNumber: 2001, status: 'pending_acceptance' }),
      buildOrder({ id: 'b', orderNumber: 2002, status: 'pending_acceptance' }),
    ]);
    mockPlayer.unlock.mockResolvedValue(true);
    server.use(
      http.get('*/orders/a', () =>
        HttpResponse.json(buildOrder({ id: 'a', orderNumber: 2001, status: 'pending_acceptance' })),
      ),
    );
    renderPage();

    const columna = screen.getByTestId('kitchen-column-pending_acceptance');
    const tarjetaA = await screen.findByRole('button', { name: 'Pedido #2001' });

    const activar = await screen.findByRole('button', { name: 'Activar sonido' });
    await act(async () => {
      activar.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Los dos pedidos ya estaban pendientes al montar la página — los dos empiezan sin acusar.
    await waitFor(() => expect(columna.className).toMatch(/animate-pulse/));
    expect(await screen.findByRole('button', { name: 'Acusar recibo' })).toBeInTheDocument();

    act(() => {
      tarjetaA.click();
    });

    // El pedido 'b' sigue sin acusar: ni el pulso ni "Acusar recibo" desaparecen.
    expect(await screen.findByText('Pedido #2001')).toBeInTheDocument();
    expect(columna.className).toMatch(/animate-pulse/);
    expect(screen.getByRole('button', { name: 'Acusar recibo' })).toBeInTheDocument();
  });

  it('"Acusar recibo" silencia de una vez a todos los pedidos pendientes actuales', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'a', orderNumber: 3101, status: 'pending_acceptance' }),
      buildOrder({ id: 'b', orderNumber: 3102, status: 'pending_acceptance' }),
    ]);
    mockPlayer.unlock.mockResolvedValue(true);
    renderPage();

    const columna = screen.getByTestId('kitchen-column-pending_acceptance');

    const activar = await screen.findByRole('button', { name: 'Activar sonido' });
    await act(async () => {
      activar.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(columna.className).toMatch(/animate-pulse/));

    const acusar = await screen.findByRole('button', { name: 'Acusar recibo' });
    act(() => {
      acusar.click();
    });

    await waitFor(() => expect(columna.className).not.toMatch(/animate-pulse/));
    expect(screen.queryByRole('button', { name: 'Acusar recibo' })).not.toBeInTheDocument();
  });

  it('abre el detalle del pedido correcto al tocar su tarjeta', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'a', orderNumber: 1001, status: 'pending_acceptance' }),
      buildOrder({ id: 'b', orderNumber: 1002, status: 'accepted' }),
    ]);
    server.use(
      http.get('*/orders/b', () =>
        HttpResponse.json(buildOrder({ id: 'b', orderNumber: 1002, status: 'accepted' })),
      ),
    );
    renderPage();

    const tarjetaB = await screen.findByRole('button', { name: 'Pedido #1002' });
    act(() => {
      tarjetaB.click();
    });

    // El detalle muestra el pedido tocado, no el otro que también está en pantalla.
    expect(await screen.findByText('Pedido #1002')).toBeInTheDocument();
    expect(screen.queryByText('Pedido #1001')).not.toBeInTheDocument();
  });

  it('abre el diálogo de asignar repartidor para el pedido correcto, no para el primero de la columna', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'r1', orderNumber: 3001, status: 'ready' }),
      buildOrder({ id: 'r2', orderNumber: 3002, status: 'ready' }),
    ]);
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
   * Task 7, Step 1: la precarga de repartidores (`useQuery` sin `enabled` en
   * `CocinaBoardTablero`) tiene que dispararse al MONTAR el tablero, sin que
   * nadie haya abierto `AssignRiderDialog` todavía — así, cuando alguien
   * suelta una tarjeta sobre EN CAMINO, `decideRider` ya tiene datos.
   */
  it('precarga los repartidores al montar el tablero', async () => {
    saveSession(aSession());
    mockQueue([]);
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
   * Task 7, Step 1: el tablero tiene que quedar montado dentro de un
   * `DndContext` real. El `data-droppable-id` de cada columna por sí solo no
   * alcanza para probarlo (`OrderColumns`/Task 6 ya lo expone siempre,
   * incluso sin ningún `DndContext` alrededor) — lo que sí distingue "hay
   * arrastre de verdad montado" es que las tarjetas queden arrastrables:
   * dnd-kit marca el cuerpo clickeable con `aria-roledescription` sólo
   * cuando `OrderColumns` recibe `draggable` — en español
   * (`'tarjeta arrastrable'`, revisión final Important 4), no el default en
   * inglés de dnd-kit.
   */
  it('el tablero queda dentro de un contexto de arrastre', async () => {
    saveSession(aSession());
    mockQueue([
      buildOrder({ id: 'a', orderNumber: 4001, status: 'pending_acceptance' }),
      buildOrder({ id: 'b', orderNumber: 4002, status: 'accepted' }),
      buildOrder({ id: 'c', orderNumber: 4003, status: 'ready' }),
      buildOrder({ id: 'd', orderNumber: 4004, status: 'on_the_way' }),
    ]);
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

  it('el primer render no depende de localStorage (equivalente a SSR vs. primer pintado del cliente)', () => {
    saveSession(aSession());
    const queryClientA = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const withSession = renderToStaticMarkup(
      <QueryClientProvider client={queryClientA}>
        <CocinaPage />
      </QueryClientProvider>,
    );

    clearSession();
    const queryClientB = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const withoutSession = renderToStaticMarkup(
      <QueryClientProvider client={queryClientB}>
        <CocinaPage />
      </QueryClientProvider>,
    );

    expect(withSession).toBe(withoutSession);
    expect(withSession).toBe('');
  });
});
