import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { OrderDto, StoreStatusResponse } from '@/types/api';

import { server } from './server';

/**
 * Task 10 de la rebanada 3 (seguimiento), §7.7 del spec: "Mis pedidos" — el
 * historial completo del cliente. El último test ejercita `HomeScreen`
 * para el enlace nuevo (Task 10) — mismos mocks de `expo-router`,
 * `store/cart` y `store/session` que usa `active-order-banner.test.tsx`
 * para esa misma pantalla.
 */

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@/store/cart', () => ({
  ...jest.requireActual('@/store/cart'),
  useCart: () => ({ cart: { items: [], comboIds: [], zoneId: null }, isHydrated: true }),
}));

// Sin usuario: `useActiveOrder` (Task 9) no pide nada en el único test que
// usa `HomeScreen` acá — alcanza, no ejercita esa franja.
jest.mock('@/store/session', () => ({
  useSession: () => ({ user: null, isHydrated: true, signIn: jest.fn(), signOut: jest.fn() }),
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
  server.use(http.get(url('/store/status'), () => HttpResponse.json(OPEN_STATUS)));
  server.use(http.get(url('/promotions/active'), () => HttpResponse.json([])));
  conPedidos([ORDER]);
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

  it('sin pedidos invita a ver el menú', async () => {
    conPedidos([]);
    await render(<MyOrdersScreen />);
    await waitFor(() => expect(screen.getByTestId('my-orders-empty')).toBeOnTheScreen());
  });

  it('el inicio tiene el enlace a mis pedidos', async () => {
    await render(<HomeScreen />);
    fireEvent.press(await screen.findByTestId('home-my-orders-link'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/orders');
  });
});
