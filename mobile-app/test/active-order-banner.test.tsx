import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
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
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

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

    render(<HomeScreen />);

    await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
  });

  it('no anuncia un pedido cuyo pago fue rechazado', async () => {
    conPedidos([{ ...ORDER, status: 'pending_payment', paymentStatus: 'rejected' }]);

    render(<HomeScreen />);

    await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
  });

  it('no anuncia nada con todos los pedidos terminados', async () => {
    conPedidos([{ ...ORDER, status: 'delivered' }]);

    render(<HomeScreen />);

    await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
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
});
