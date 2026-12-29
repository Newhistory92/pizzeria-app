import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockRouterReplace = jest.fn();
const mockRouterPush = jest.fn();
// Hallazgo I2 de la revisión final: `login.tsx`/`dev-login.tsx` ahora leen
// `addressId` de la URL (para volver derecho al checkout después de
// loguearse, si un 401 a mitad del checkout fue lo que mandó acá) — por
// defecto, sin ningún test que lo pise, no hay ninguno.
let mockSearchParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    replace: (...args: unknown[]) => mockRouterReplace(...args),
    push: (...args: unknown[]) => mockRouterPush(...args),
  },
  useLocalSearchParams: () => mockSearchParams,
}));

const mockSignIn = jest.fn();
jest.mock('@/store/session', () => ({
  useSession: () => ({ signIn: mockSignIn }),
}));

// El hook de Google es lo único que de verdad toca algo nativo (PKCE vía
// `expo-crypto`, `AsyncStorage`/redirect de `expo-auth-session`) — se mockea
// acá mismo patrón que `expo-location` en `zone-screen.test.tsx`, así estos
// tests no dependen de que haya una implementación nativa disponible bajo
// Jest. Ningún test de este archivo ejercita el login real con Google (hoy,
// en este proyecto, el client ID nunca está definido — ver Step 3 del brief).
const mockPromptAsync = jest.fn();
const mockUseIdTokenAuthRequest = jest.fn();
jest.mock('expo-auth-session/providers/google', () => ({
  useIdTokenAuthRequest: (...args: unknown[]) => mockUseIdTokenAuthRequest(...args),
}));

// Importados después de los jest.mock de arriba.
// eslint-disable-next-line import/first
import LoginScreen from '@/app/(customer)/login';
// eslint-disable-next-line import/first
import DevLoginScreen from '@/app/(customer)/dev-login';

beforeEach(() => {
  mockRouterReplace.mockClear();
  mockRouterPush.mockClear();
  mockSignIn.mockReset().mockResolvedValue(undefined);
  mockPromptAsync.mockReset();
  mockUseIdTokenAuthRequest.mockReset().mockReturnValue([{}, null, mockPromptAsync]);
  mockSearchParams = {};
});

afterEach(() => {
  // Ningún test deja `__DEV__` en `false` para el que sigue.
  (globalThis as { __DEV__?: boolean }).__DEV__ = true;
});

describe('LoginScreen', () => {
  test('muestra el logo de marca arriba de todo', async () => {
    await render(<LoginScreen />);

    expect(screen.getByTestId('login-brand-logo-image')).toBeOnTheScreen();
  });

  test('explica por qué se pide el login recién ahora', async () => {
    await render(<LoginScreen />);

    expect(screen.getByText(/para mandarte el pedido/i)).toBeOnTheScreen();
  });

  // Test agregado (no está en los 3 del brief): hoy, en este proyecto, la
  // variable `EXPO_PUBLIC_GOOGLE_CLIENT_ID` no está definida en ningún
  // entorno (no hay `.env`/`.env.example` que la fije en `mobile-app/`) — así
  // que este es el camino que de hecho se renderiza siempre que alguien abra
  // la app hoy. El botón tiene que mostrarse deshabilitado, con el motivo
  // visible, y no debe reventar al tocarlo.
  test('sin client ID de Google configurado, el botón de Google aparece deshabilitado con el motivo a la vista', async () => {
    await render(<LoginScreen />);

    const googleButton = screen.getByTestId('login-google-button');
    expect(googleButton).toBeDisabled();
    expect(
      screen.getByText(/google.*no está disponible|no está disponible.*google/i),
    ).toBeOnTheScreen();

    // Tocarlo no debe romper nada ni disparar el flujo de Google.
    await fireEvent.press(googleButton);
    expect(mockPromptAsync).not.toHaveBeenCalled();
  });

  test('hallazgo I2: con addressId en la URL, el camino de desarrollo lo reenvía', async () => {
    mockSearchParams = { addressId: 'addr-1' };

    await render(<LoginScreen />);

    await fireEvent.press(screen.getByTestId('login-dev-path-button'));

    expect(mockRouterPush).toHaveBeenCalledWith('/(customer)/dev-login?addressId=addr-1');
  });

  test('con returnTo en la URL, el camino de desarrollo lo reenvía', async () => {
    mockSearchParams = { returnTo: '/(customer)/account' };

    await render(<LoginScreen />);

    await fireEvent.press(screen.getByTestId('login-dev-path-button'));

    expect(mockRouterPush).toHaveBeenCalledWith(
      `/(customer)/dev-login?returnTo=${encodeURIComponent('/(customer)/account')}`,
    );
  });
});

describe('DevLoginScreen', () => {
  test('el camino de desarrollo abre sesión con un token pegado y va a la dirección', async () => {
    await render(<DevLoginScreen />);

    await fireEvent.changeText(screen.getByTestId('dev-token-input'), 'jwt-de-prueba');
    await fireEvent.press(screen.getByText('Entrar como cliente de prueba'));

    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith('/(customer)/address'));
    expect(mockSignIn).toHaveBeenCalledWith('jwt-de-prueba');
  });

  test('hallazgo I2: con addressId en la URL, vuelve derecho al checkout en vez de a la dirección', async () => {
    mockSearchParams = { addressId: 'addr-1' };

    await render(<DevLoginScreen />);

    await fireEvent.changeText(screen.getByTestId('dev-token-input'), 'jwt-de-prueba');
    await fireEvent.press(screen.getByText('Entrar como cliente de prueba'));

    await waitFor(() =>
      expect(mockRouterReplace).toHaveBeenCalledWith('/(customer)/checkout?addressId=addr-1'),
    );
  });

  test('con returnTo en la URL, vuelve a ese destino en vez de a la dirección', async () => {
    mockSearchParams = { returnTo: '/(customer)/account' };

    await render(<DevLoginScreen />);

    await fireEvent.changeText(screen.getByTestId('dev-token-input'), 'jwt-de-prueba');
    await fireEvent.press(screen.getByText('Entrar como cliente de prueba'));

    await waitFor(() => expect(mockRouterReplace).toHaveBeenCalledWith('/(customer)/account'));
  });

  test('la entrada de desarrollo no existe fuera de __DEV__', async () => {
    // Doble resguardo a propósito: esta pantalla evita el login real, así
    // que tiene que negarse a mostrar el formulario por su cuenta, incluso
    // si alguien llega a la ruta directamente (no sólo porque `login.tsx` no
    // enlace hacia acá).
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;

    await render(<DevLoginScreen />);

    expect(screen.queryByText('Entrar como cliente de prueba')).toBeNull();
    expect(screen.queryByTestId('dev-token-input')).toBeNull();
  });
});
