import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { OrderDto, StoreStatusResponse } from '@/types/api';
import type { UseSessionResult } from '@/store/session';

import { server } from './server';

/**
 * Task 9 de la rebanada 3 (seguimiento), §7.7 del spec: la franja del
 * pedido en curso en el inicio. Mockea `expo-router`/`store/cart` igual que
 * `home-screen.test.tsx`, y `store/session` con un `jest.fn()` reconfigurable
 * por test — mismo patrón que `order-live.test.ts` usa para `useSession()` y
 * que `order-screen.test.tsx` usa para no tirar "useSession() necesita un
 * <SessionProvider>".
 */

const mockPush = jest.fn();
// Important 1 de la revisión final: `useActiveOrder` ahora llama a
// `useFocusEffect` (re-exportado por `expo-router`) para volver a pedir el
// pedido activo al volver el foco a esta pantalla — sin esto en el mock, la
// pantalla ni siquiera montaría ("useFocusEffect is not a function"). El
// mock envuelve el callback en un `useEffect` real (mismo motivo que
// `AppState.addEventListener` ya está mockeado por el preset de RN): así
// dispara en el montaje, igual que el foco inicial de verdad, y
// `volverAlFoco()` puede disparar el mismo callback de nuevo para simular
// que la pantalla recupera el foco.
const mockUseFocusEffect = jest.fn((cb: () => void) => {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- mock, no es un componente de React
  require('react').useEffect(cb, [cb]);
});
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (cb: () => void) => mockUseFocusEffect(cb),
}));

function volverAlFoco() {
  const lastCall = mockUseFocusEffect.mock.calls.at(-1);
  const cb = lastCall?.[0] as (() => void) | undefined;
  cb?.();
}

jest.mock('@/store/cart', () => ({
  ...jest.requireActual('@/store/cart'),
  useCart: () => ({ cart: { items: [], comboIds: [], zoneId: null }, isHydrated: true }),
}));

const mockSignOut = jest.fn();
const mockUseSession = jest.fn();
jest.mock('@/store/session', () => ({
  useSession: () => mockUseSession(),
}));

// Importado después de los jest.mock de arriba — la pantalla depende de
// expo-router, store/cart y store/session, los tres interceptados.
// eslint-disable-next-line import/first
import HomeScreen from '@/app/(customer)/index';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const SESSION_WITH_USER: UseSessionResult = {
  user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
  isHydrated: true,
  signIn: jest.fn(),
  signOut: mockSignOut,
};

const SESSION_WITHOUT_USER: UseSessionResult = {
  user: null,
  isHydrated: true,
  signIn: jest.fn(),
  signOut: mockSignOut,
};

const ORDER: OrderDto = {
  id: 'ord-1',
  orderNumber: 24839,
  status: 'on_the_way',
  paymentMethod: 'cash',
  paymentStatus: 'approved',
  subtotalCents: 800000,
  deliveryFeeCents: 50000,
  discountTotalCents: 0,
  totalCents: 850000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
  address: { formattedAddress: 'Av. Siempre Viva 742', referenceNote: null },
  discounts: [],
  createdAt: '2026-12-28T19:00:00-03:00',
  deliveryCode: 'AB12',
  statusHistory: [{ status: 'accepted', at: '2026-12-28T19:00:00-03:00' }],
  rating: null,
};

const OPEN_STATUS: StoreStatusResponse = {
  open: true,
  acceptingOrders: true,
  minOrderAmountCents: 100000,
  closesAt: '23:00',
  opensAt: null,
};

function conPedidos(orders: OrderDto[]) {
  server.use(http.get(url('/orders/mine'), () => HttpResponse.json(orders)));
}

beforeEach(() => {
  mockPush.mockClear();
  mockSignOut.mockClear();
  mockUseSession.mockReset();
  mockUseSession.mockReturnValue(SESSION_WITH_USER);
  server.use(http.get(url('/store/status'), () => HttpResponse.json(OPEN_STATUS)));
  server.use(http.get(url('/promotions/active'), () => HttpResponse.json([])));
  server.use(http.get(url('/zones'), () => HttpResponse.json([])));
  conPedidos([ORDER]);
});

afterEach(() => {
  // Important 9 de la revisión final: varios tests de este archivo ahora
  // espían `api.myOrders` (`jest.spyOn`) — sin restaurarlo acá, los llamados
  // se acumulan de un test al siguiente y "sin sesión no pide nada" vería
  // llamados de tests anteriores, no los suyos.
  jest.restoreAllMocks();
});

describe('HomeScreen — franja del pedido en curso', () => {
  it('muestra el pedido en curso y lleva a su pantalla', async () => {
    render(<HomeScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent('#24839', { exact: false }),
    );

    fireEvent.press(screen.getByTestId('home-active-order'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/order/ord-1');
  });

  it('no anuncia un pedido que todavía está esperando el pago', async () => {
    conPedidos([{ ...ORDER, status: 'pending_payment' }]);
    const spy = jest.spyOn(api, 'myOrders');

    render(<HomeScreen />);

    // Important 9 de la revisión final: `waitFor` sobre la AUSENCIA de un
    // elemento pasa de entrada, antes de que la respuesta mockeada siquiera
    // resuelva — así que este chequeo pasaría igual aunque el filtro de
    // exclusión se borrara entero. Hay que esperar primero a que el pedido
    // en vuelo resuelva de verdad, y recién ahí afirmar la ausencia.
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await act(async () => {
      await spy.mock.results[0]?.value;
    });

    expect(screen.queryByTestId('home-active-order')).toBeNull();
  });

  it('no anuncia un pedido cuyo pago fue rechazado', async () => {
    conPedidos([{ ...ORDER, status: 'pending_payment', paymentStatus: 'rejected' }]);
    const spy = jest.spyOn(api, 'myOrders');

    render(<HomeScreen />);

    await waitFor(() => expect(spy).toHaveBeenCalled());
    await act(async () => {
      await spy.mock.results[0]?.value;
    });

    expect(screen.queryByTestId('home-active-order')).toBeNull();
  });

  it('no anuncia nada con todos los pedidos terminados', async () => {
    conPedidos([{ ...ORDER, status: 'delivered' }]);
    const spy = jest.spyOn(api, 'myOrders');

    render(<HomeScreen />);

    await waitFor(() => expect(spy).toHaveBeenCalled());
    await act(async () => {
      await spy.mock.results[0]?.value;
    });

    expect(screen.queryByTestId('home-active-order')).toBeNull();
  });

  it('toma el más nuevo cuando hay más de uno en curso', async () => {
    conPedidos([
      { ...ORDER, id: 'ord-old', orderNumber: 1, createdAt: '2026-12-28T10:00:00-03:00', status: 'accepted' },
      { ...ORDER, id: 'ord-new', orderNumber: 2, createdAt: '2026-12-28T12:00:00-03:00', status: 'on_the_way' },
    ]);

    render(<HomeScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent('#2', { exact: false }),
    );
    fireEvent.press(screen.getByTestId('home-active-order'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/order/ord-new');
  });

  it('sin sesión no pide nada ni cierra la sesión', async () => {
    // Review Focus 4 (§7.7 del spec): `apiFetch` dispara el `signOut` global
    // ante CUALQUIER 401 — pedir `/orders/mine` sin sesión real sería la
    // primera llamada autenticada que hace el inicio, y arriesgaría cerrar
    // la sesión con sólo abrir la app.
    mockUseSession.mockReturnValue(SESSION_WITHOUT_USER);
    jest.spyOn(api, 'myOrders');

    render(<HomeScreen />);

    await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
    expect(api.myOrders).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('vuelve a pedir el pedido activo al volver el foco a la pantalla (Important 1 de la revisión final)', async () => {
    const spy = jest.spyOn(api, 'myOrders');
    render(<HomeScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent('#24839', { exact: false }),
    );

    spy.mockClear();
    await act(async () => {
      volverAlFoco();
    });

    expect(api.myOrders).toHaveBeenCalled();
  });

  it('una falla de red transitoria en un refetch no borra la franja del pedido ya mostrado (Minor 3 de la re-revisión)', async () => {
    render(<HomeScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent('#24839', { exact: false }),
    );

    // Una falla de red (no un 401, no "no encontrado") en el refetch
    // disparado al volver el foco — simula justo el caso típico: la app
    // vuelve al frente y la conexión todavía se está restableciendo.
    server.use(http.get(url('/orders/mine'), () => HttpResponse.error()));

    await act(async () => {
      volverAlFoco();
    });

    // La franja sigue mostrando el último pedido bueno conocido, no
    // desaparece por un blip transitorio.
    expect(screen.getByTestId('home-active-order')).toHaveTextContent('#24839', { exact: false });
  });

  it('una recarga más nueva gana aunque la más vieja resuelva después (Minor 6 de la re-revisión)', async () => {
    render(<HomeScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent('#24839', { exact: false }),
    );

    const resolvers: Array<(orders: OrderDto[]) => void> = [];
    server.use(
      http.get(
        url('/orders/mine'),
        () =>
          new Promise((resolve) => {
            resolvers.push((orders) => resolve(HttpResponse.json(orders)));
          }),
      ),
    );

    // Dos focos encimados antes de que cualquiera de los dos resuelva —
    // mismo escenario que una recarga de `AppState` todavía en vuelo cuando
    // llega un foco nuevo.
    await act(async () => {
      volverAlFoco();
      volverAlFoco();
    });

    expect(resolvers).toHaveLength(2);

    const OLD: OrderDto[] = [{ ...ORDER, id: 'ord-old-overlap', orderNumber: 999, status: 'accepted' }];
    const NEW: OrderDto[] = [{ ...ORDER, id: 'ord-new-overlap', orderNumber: 555, status: 'on_the_way' }];

    // La más nueva (segunda) resuelve primero...
    await act(async () => {
      resolvers[1]?.(NEW);
    });
    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent('#555', { exact: false }),
    );

    // ...y la más vieja (primera) resuelve después: no debe pisar el
    // resultado ya aplicado de la más nueva.
    await act(async () => {
      resolvers[0]?.(OLD);
    });

    expect(screen.getByTestId('home-active-order')).toHaveTextContent('#555', { exact: false });
  });
});

describe('HomeScreen — franja: ventana vencida (Important 2 de la revisión final)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('con la ventana vencida, el aviso de demora reemplaza la hora (nunca las dos juntas)', async () => {
    // Antes esta franja usaba `estimatedWindow` directo, sin mirar
    // `isRunningLate` — a las 20:40 de una ventana 20:05–20:15 seguía
    // mostrando esa hora vencida (§7.5 del spec lo prohíbe explícitamente).
    jest.setSystemTime(new Date('2026-12-28T20:40:00-03:00'));
    conPedidos([
      {
        ...ORDER,
        status: 'on_the_way',
        statusHistory: [{ status: 'accepted', at: '2026-12-28T20:00:00-03:00' }],
        etaMinMinutes: 5,
        etaMaxMinutes: 10,
      },
    ]);

    render(<HomeScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('home-active-order')).toHaveTextContent(/demorando/i),
    );
    expect(screen.queryByText(/llega entre/i)).toBeNull();
  });
});
