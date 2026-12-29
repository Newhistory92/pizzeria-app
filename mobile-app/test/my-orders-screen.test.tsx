import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { OrderDto, StoreStatusResponse } from '@/types/api';
import type { UseSessionResult } from '@/store/session';

import { server } from './server';

/**
 * Task 10 de la rebanada 3 (seguimiento), §7.7 del spec: "Mis pedidos" — el
 * historial completo del cliente. El último test ejercita `HomeScreen`
 * para el enlace nuevo (Task 10) — mismos mocks de `expo-router`,
 * `store/cart` y `store/session` que usa `active-order-banner.test.tsx`
 * para esa misma pantalla.
 */

const mockPush = jest.fn();
const mockReplace = jest.fn();
// Important 1 de la revisión final: `useMyOrders` ahora llama a
// `useFocusEffect` (re-exportado por `expo-router`) para volver a pedir el
// historial al volver el foco — mismo mock (y mismo motivo) que
// `active-order-banner.test.tsx` usa para `useActiveOrder`.
const mockUseFocusEffect = jest.fn((cb: () => void) => {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- mock, no es un componente de React
  require('react').useEffect(cb, [cb]);
});
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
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

// Hallazgo Important 4 de la revisión final: antes esta sesión quedaba fija
// en `user: null` para todo el archivo, y el test "lista los pedidos"
// esperaba igual que la lista apareciera — con el hook ahora gateado contra
// la sesión (mismo patrón que `useActiveOrder`), eso ya no puede pasar: sin
// sesión la pantalla redirige al login y no pide nada (ver el test nuevo más
// abajo). Se vuelve configurable por test, mismo patrón que
// `active-order-banner.test.tsx`.
const mockUseSession = jest.fn();
jest.mock('@/store/session', () => ({
  useSession: () => mockUseSession(),
}));

// Importados después de los jest.mock de arriba — ambas pantallas dependen
// de expo-router, store/cart y/o store/session, todos interceptados.
// eslint-disable-next-line import/first
import MyOrdersScreen from '@/app/(customer)/orders/index';
// eslint-disable-next-line import/first
import HomeScreen from '@/app/(customer)/index';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const SESSION_WITH_USER: UseSessionResult = {
  user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
  isHydrated: true,
  signIn: jest.fn(),
  signOut: jest.fn(),
};

const SESSION_WITHOUT_USER: UseSessionResult = {
  user: null,
  isHydrated: true,
  signIn: jest.fn(),
  signOut: jest.fn(),
};

const ORDER: OrderDto = {
  id: 'ord-1',
  orderNumber: 1043,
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
  statusHistory: [],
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
  mockReplace.mockClear();
  mockUseSession.mockReset();
  mockUseSession.mockReturnValue(SESSION_WITH_USER);
  server.use(http.get(url('/store/status'), () => HttpResponse.json(OPEN_STATUS)));
  server.use(http.get(url('/promotions/active'), () => HttpResponse.json([])));
  server.use(http.get(url('/zones'), () => HttpResponse.json([])));
  conPedidos([ORDER]);
});

afterEach(() => {
  // Varios tests espían `api.myOrders` — sin restaurarlo, los llamados se
  // acumulan de un test al siguiente (mismo motivo que
  // `active-order-banner.test.tsx`).
  jest.restoreAllMocks();
});

describe('MyOrdersScreen', () => {
  it('lista los pedidos, más nuevo primero, y entra al detalle', async () => {
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen());
    fireEvent.press(screen.getByTestId('my-orders-item-ord-1'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/order/ord-1');
  });

  it('marca los entregados que quedaron sin calificar', async () => {
    conPedidos([{ ...ORDER, status: 'delivered', rating: null }]);
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toHaveTextContent(/calific/i));
  });

  it('un pedido pending_payment muestra "esperando el pago" (Important 5 de la revisión final)', async () => {
    conPedidos([{ ...ORDER, status: 'pending_payment', paymentStatus: 'pending' }]);
    await render(<MyOrdersScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('my-orders-item-ord-1')).toHaveTextContent(/esperando el pago/i),
    );
  });

  it('un pedido con el pago rechazado muestra "pago rechazado" (Important 5 de la revisión final)', async () => {
    conPedidos([{ ...ORDER, status: 'pending_payment', paymentStatus: 'rejected' }]);
    await render(<MyOrdersScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('my-orders-item-ord-1')).toHaveTextContent(/pago rechazado/i),
    );
  });

  it('sin pedidos invita a ver el menú', async () => {
    conPedidos([]);
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-empty')).toBeOnTheScreen());
  });

  it('sin sesión redirige al login sin pedir el historial (Important 4 de la revisión final)', async () => {
    mockUseSession.mockReturnValue(SESSION_WITHOUT_USER);
    jest.spyOn(api, 'myOrders');

    await render(<MyOrdersScreen />);

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(customer)/login'));
    expect(api.myOrders).not.toHaveBeenCalled();
  });

  it('vuelve a pedir el historial al volver el foco a la pantalla (Important 1 de la revisión final)', async () => {
    const spy = jest.spyOn(api, 'myOrders');
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen());

    spy.mockClear();
    await act(async () => {
      volverAlFoco();
    });

    expect(api.myOrders).toHaveBeenCalled();
  });

  it('el inicio tiene el enlace a mis pedidos', async () => {
    await render(<HomeScreen />);
    fireEvent.press(await screen.findByTestId('home-my-orders-link'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/orders');
  });

  it('no muestra el estado vacío mientras la sesión todavía no está resuelta (Minor 5 de la re-revisión)', async () => {
    // Sin hidratar todavía (ni siquiera "sin sesión" confirmado) — antes el
    // hook resolvía igual a "cargado y vacío" en este instante, así que la
    // pantalla alcanzaba a mostrar "Todavía no hiciste ningún pedido." antes
    // de que `useRedirectOnSignOut` (que recién actúa con `isHydrated`)
    // pudiera mandar al login.
    mockUseSession.mockReturnValue({
      user: null,
      isHydrated: false,
      signIn: jest.fn(),
      signOut: jest.fn(),
    });
    jest.spyOn(api, 'myOrders');

    await render(<MyOrdersScreen />);

    expect(screen.queryByTestId('my-orders-empty')).toBeNull();
    expect(screen.queryByText(/todavía no hiciste ningún pedido/i)).toBeNull();
    expect(api.myOrders).not.toHaveBeenCalled();
  });

  it('un refetch de fondo que falla mantiene la lista ya cargada, sin tapar con un error ni con el spinner (Minor 4 de la re-revisión)', async () => {
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen());

    // El refetch disparado al volver el foco falla — pero la lista ya tenía
    // datos buenos un momento antes.
    let resolveRequest: (() => void) | null = null;
    server.use(
      http.get(
        url('/orders/mine'),
        () =>
          new Promise((resolve) => {
            resolveRequest = () => resolve(HttpResponse.error());
          }),
      ),
    );

    await act(async () => {
      volverAlFoco();
    });

    // Mientras el refetch de fondo sigue en vuelo: ni spinner ni error
    // reemplazan la lista ya buena.
    expect(screen.queryByText(/cargando tus pedidos/i)).toBeNull();
    expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen();

    await act(async () => {
      resolveRequest?.();
      // Dejar que el `catch` del hook termine de correr.
      await Promise.resolve();
    });

    // Tras la falla: la lista sigue ahí, sin spinner y sin tapar con un error.
    expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen();
    expect(screen.queryByText(/no pudimos cargar tus pedidos/i)).toBeNull();
    expect(screen.queryByText(/cargando tus pedidos/i)).toBeNull();
  });

  it('una recarga más nueva gana aunque la más vieja resuelva después (Minor 6 de la re-revisión)', async () => {
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen());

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

    await act(async () => {
      volverAlFoco();
      volverAlFoco();
    });

    expect(resolvers).toHaveLength(2);

    const OLD: OrderDto[] = [{ ...ORDER, id: 'ord-old-overlap', orderNumber: 999 }];
    const NEW: OrderDto[] = [{ ...ORDER, id: 'ord-new-overlap', orderNumber: 555 }];

    await act(async () => {
      resolvers[1]?.(NEW);
    });
    await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-new-overlap')).toBeOnTheScreen());

    await act(async () => {
      resolvers[0]?.(OLD);
    });

    expect(screen.getByTestId('my-orders-item-ord-new-overlap')).toBeOnTheScreen();
    expect(screen.queryByTestId('my-orders-item-ord-old-overlap')).toBeNull();
  });
});
