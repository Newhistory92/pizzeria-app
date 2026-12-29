import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { LoyaltyBalanceDto, PublicZoneDto } from '@/types/api';
import type { UseSessionResult } from '@/store/session';

import { server } from './server';

/**
 * "Mi cuenta" — Task de seguimiento (ver el comentario grande de
 * `index.tsx`/`account.tsx`): único punto de entrada a zona, pedidos y
 * puntos, reemplazando los accesos sueltos que antes vivían en el inicio.
 */

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));

const mockSignOut = jest.fn();
const mockUseSession = jest.fn();
jest.mock('@/store/session', () => ({
  useSession: () => mockUseSession(),
}));

const mockUseCart = jest.fn();
jest.mock('@/store/cart', () => ({
  ...jest.requireActual('@/store/cart'),
  useCart: () => mockUseCart(),
}));

// Importado después de los jest.mock de arriba — la pantalla depende de
// expo-router, store/session y store/cart, todos interceptados.
// eslint-disable-next-line import/first
import AccountScreen from '@/app/(customer)/account';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const GUEST_SESSION: UseSessionResult = {
  user: null,
  isHydrated: true,
  signIn: jest.fn(),
  signOut: mockSignOut,
};

const LOGGED_IN_SESSION: UseSessionResult = {
  user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
  isHydrated: true,
  signIn: jest.fn(),
  signOut: mockSignOut,
};

const ZONE_CENTRO: PublicZoneDto = {
  id: 'zone-centro',
  name: 'Centro',
  deliveryFeeCents: 50000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const LOYALTY_BALANCE: LoyaltyBalanceDto = {
  stamps: 4,
  rewards: [],
};

function mockZonesList(zones: PublicZoneDto[] = [ZONE_CENTRO]) {
  server.use(http.get(url('/zones'), () => HttpResponse.json(zones)));
}

function mockLoyalty(balance: LoyaltyBalanceDto = LOYALTY_BALANCE) {
  server.use(http.get(url('/loyalty/me'), () => HttpResponse.json(balance)));
}

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockSignOut.mockClear();
  mockUseSession.mockReset();
  mockUseCart.mockReset().mockReturnValue({
    cart: { items: [], comboIds: [], zoneId: null },
    isHydrated: true,
  });
  mockZonesList();
  mockLoyalty();
});

describe('AccountScreen', () => {
  it('invitado: invita a iniciar sesión, y el botón manda a login con returnTo a esta pantalla', async () => {
    mockUseSession.mockReturnValue(GUEST_SESSION);

    const { getByTestId } = await render(<AccountScreen />);

    await fireEvent.press(getByTestId('account-login-button'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/login?returnTo=/(customer)/account');
  });

  it('logueado sin zona elegida: invita a elegir zona', async () => {
    mockUseSession.mockReturnValue(LOGGED_IN_SESSION);

    const { findByText, getByTestId } = await render(<AccountScreen />);

    await findByText('Todavía no elegiste una zona.');
    expect(getByTestId('account-change-zone-button')).toBeOnTheScreen();
  });

  it('logueado con zona elegida: muestra su nombre y permite cambiarla', async () => {
    mockUseSession.mockReturnValue(LOGGED_IN_SESSION);
    mockUseCart.mockReturnValue({
      cart: { items: [], comboIds: [], zoneId: 'zone-centro' },
      isHydrated: true,
    });

    const { findByText, getByTestId } = await render(<AccountScreen />);

    await findByText('Centro');
    await fireEvent.press(getByTestId('account-change-zone-button'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/zone');
  });

  it('logueado: muestra los sellos de fidelidad', async () => {
    mockUseSession.mockReturnValue(LOGGED_IN_SESSION);
    mockLoyalty({ stamps: 7, rewards: [] });

    const { findByText } = await render(<AccountScreen />);

    await findByText('7 sellos acumulados');
  });

  it('logueado: "Mis pedidos" lleva al historial', async () => {
    mockUseSession.mockReturnValue(LOGGED_IN_SESSION);

    const { getByTestId } = await render(<AccountScreen />);

    await fireEvent.press(getByTestId('account-my-orders-button'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/orders');
  });

  it('logueado: "Cerrar sesión" cierra la sesión y vuelve al inicio', async () => {
    mockUseSession.mockReturnValue(LOGGED_IN_SESSION);

    const { getByTestId } = await render(<AccountScreen />);

    await fireEvent.press(getByTestId('account-sign-out-button'));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalled());
    expect(mockReplace).toHaveBeenCalledWith('/(customer)/index');
  });
});
