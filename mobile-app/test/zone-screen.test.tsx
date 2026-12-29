import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { formatPriceARS } from '@/components/ui/price';
import type { PublicZoneDto, ResolveZoneResponse } from '@/types/api';

import { server } from './server';

const mockBack = jest.fn();
const mockReplace = jest.fn();
// `mockSearchParams` queda configurable por test (default: sin `returnTo`,
// el caso de siempre — "Cambiar zona" desde el inicio).
const mockSearchParams = jest.fn(() => ({}) as { returnTo?: string });
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, replace: mockReplace }),
  useLocalSearchParams: () => mockSearchParams(),
}));

const mockSetZoneId = jest.fn();
// `mockUseCart` queda configurable por test (default: hidratado, sin zona
// guardada) — necesario para simular la hidratación asíncrona real de
// `useCart()` (ver el test de "preselecciona la zona ya guardada…" abajo).
const mockUseCart = jest.fn();
jest.mock('@/store/cart', () => ({
  useCart: () => mockUseCart(),
}));

const mockRequestForegroundPermissionsAsync = jest.fn();
const mockGetCurrentPositionAsync = jest.fn();
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: () => mockRequestForegroundPermissionsAsync(),
  getCurrentPositionAsync: () => mockGetCurrentPositionAsync(),
}));

// Importado después de los jest.mock de arriba — la pantalla depende de
// expo-router/store/cart/expo-location, todos interceptados.
// eslint-disable-next-line import/first
import ZoneScreen from '@/app/(customer)/zone';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const ZONE_CENTRO: PublicZoneDto = {
  id: 'zone-centro',
  name: 'Centro',
  deliveryFeeCents: 50000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const ZONE_NORTE: PublicZoneDto = {
  id: 'zone-norte',
  name: 'Norte',
  deliveryFeeCents: 80000,
  etaMinMinutes: 30,
  etaMaxMinutes: 45,
};

function mockZonesList(zones: PublicZoneDto[] = [ZONE_CENTRO, ZONE_NORTE]) {
  server.use(http.get(url('/zones'), () => HttpResponse.json(zones)));
}

beforeEach(() => {
  mockBack.mockClear();
  mockReplace.mockClear();
  mockSearchParams.mockReset().mockReturnValue({});
  mockSetZoneId.mockClear();
  mockRequestForegroundPermissionsAsync.mockReset();
  mockGetCurrentPositionAsync.mockReset();
  mockUseCart.mockReset().mockReturnValue({
    cart: { items: [], comboIds: [], zoneId: null },
    isHydrated: true,
    setZoneId: mockSetZoneId,
  });
});

describe('ZoneScreen', () => {
  it('lista las zonas con su nombre y su costo de envío', async () => {
    mockZonesList();

    const { getByText } = await render(<ZoneScreen />);

    await waitFor(() => {
      expect(getByText('Centro')).toBeOnTheScreen();
      expect(getByText('Norte')).toBeOnTheScreen();
    });
    expect(getByText(formatPriceARS(ZONE_CENTRO.deliveryFeeCents))).toBeOnTheScreen();
    expect(getByText(formatPriceARS(ZONE_NORTE.deliveryFeeCents))).toBeOnTheScreen();
  });

  it('preselecciona la zona ya guardada en el carrito en cuanto termina de hidratar, sin que el usuario toque nada', async () => {
    mockZonesList();
    // Arranca sin hidratar, como `useCart()` real al montar: carrito vacío
    // y `isHydrated: false` — todavía no se sabe si había una zona guardada.
    mockUseCart.mockReturnValue({
      cart: { items: [], comboIds: [], zoneId: null },
      isHydrated: false,
      setZoneId: mockSetZoneId,
    });

    const { getByText, getByTestId, rerender } = await render(<ZoneScreen />);
    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    // Termina de hidratar: resulta que en una sesión anterior ya se había
    // elegido "Norte".
    mockUseCart.mockReturnValue({
      cart: { items: [], comboIds: [], zoneId: 'zone-norte' },
      isHydrated: true,
      setZoneId: mockSetZoneId,
    });
    await rerender(<ZoneScreen />);

    // Sin tocar ninguna fila a mano, confirmar ya debe mandar la zona
    // preseleccionada por la hidratación.
    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-norte');
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('una selección manual hecha antes de terminar de hidratar no se pisa con la zona guardada en el storage', async () => {
    mockZonesList();
    // Igual que arriba: arranca sin hidratar.
    mockUseCart.mockReturnValue({
      cart: { items: [], comboIds: [], zoneId: null },
      isHydrated: false,
      setZoneId: mockSetZoneId,
    });

    const { getByText, getByTestId, rerender } = await render(<ZoneScreen />);
    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    // El usuario elige "Centro" a mano ANTES de que termine de hidratar —
    // hay una ventana real ahí porque la hidratación es asíncrona.
    await fireEvent.press(getByTestId('zone-option-zone-centro'));

    // Recién ahora termina de hidratar, y resulta que el storage traía
    // guardada una zona distinta ("Norte") de una sesión anterior.
    mockUseCart.mockReturnValue({
      cart: { items: [], comboIds: [], zoneId: 'zone-norte' },
      isHydrated: true,
      setZoneId: mockSetZoneId,
    });
    await rerender(<ZoneScreen />);

    // La elección manual del usuario debe ganar — no la pisa el valor que
    // vino del storage.
    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-centro');
    expect(mockSetZoneId).not.toHaveBeenCalledWith('zone-norte');
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('elegir una zona a mano la guarda en el carrito y vuelve atrás', async () => {
    mockZonesList();

    const { getByText, getByTestId } = await render(<ZoneScreen />);

    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    await fireEvent.press(getByTestId('zone-option-zone-centro'));
    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-centro');
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('con returnTo, confirmar reemplaza por ese destino en vez de volver atrás', async () => {
    mockZonesList();
    mockSearchParams.mockReturnValue({ returnTo: '/(customer)/product/prod-1/customize' });

    const { getByText, getByTestId } = await render(<ZoneScreen />);

    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    await fireEvent.press(getByTestId('zone-option-zone-centro'));
    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-centro');
    expect(mockReplace).toHaveBeenCalledWith('/(customer)/product/prod-1/customize');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('el botón "usar mi ubicación" no pide permiso al montar la pantalla', async () => {
    mockZonesList();

    await render(<ZoneScreen />);

    await waitFor(() => expect(mockRequestForegroundPermissionsAsync).not.toHaveBeenCalled());
  });

  it('permiso concedido: resuelve con resolveZone y preselecciona la zona', async () => {
    mockZonesList();
    const resolved: ResolveZoneResponse = {
      zoneId: 'zone-norte',
      name: 'Norte',
      deliveryFeeCents: 80000,
      etaMinMinutes: 30,
      etaMaxMinutes: 45,
    };
    mockRequestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockGetCurrentPositionAsync.mockResolvedValue({ coords: { latitude: -34.6, longitude: -58.4 } });
    server.use(http.get(url('/zones/resolve'), () => HttpResponse.json(resolved)));

    const { getByText, getByTestId } = await render(<ZoneScreen />);

    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    await fireEvent.press(getByTestId('zone-use-location-button'));

    await waitFor(() => expect(mockGetCurrentPositionAsync).toHaveBeenCalledTimes(1));

    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-norte');
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('permiso denegado: se puede seguir eligiendo la zona a mano, sin bloquear', async () => {
    mockZonesList();
    mockRequestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' });

    const { getByText, getByTestId, findByText } = await render(<ZoneScreen />);

    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    await fireEvent.press(getByTestId('zone-use-location-button'));

    await findByText(/no se pudo acceder a tu ubicación/i);
    expect(mockGetCurrentPositionAsync).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('zone-option-zone-centro'));
    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-centro');
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('punto fuera de toda zona: avisa que está fuera del área de reparto y deja elegir a mano', async () => {
    mockZonesList();
    mockRequestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockGetCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 0, longitude: 0 } });
    server.use(
      http.get(url('/zones/resolve'), () =>
        HttpResponse.json({ statusCode: 404, message: 'Ninguna zona de entrega cubre ese punto' }, { status: 404 }),
      ),
    );

    const { getByText, getByTestId, findByText } = await render(<ZoneScreen />);

    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());

    await fireEvent.press(getByTestId('zone-use-location-button'));

    await findByText(/fuera del área de reparto/i);

    await fireEvent.press(getByTestId('zone-option-zone-norte'));
    await fireEvent.press(getByTestId('zone-confirm-button'));

    expect(mockSetZoneId).toHaveBeenCalledWith('zone-norte');
  });

  it('mientras carga las zonas hay estado de carga, y un fallo ofrece reintentar', async () => {
    // Respuesta diferida a propósito: mientras no se llama a `respondWithError`,
    // `api.zones()` sigue pendiente, así el render queda en el estado de carga
    // el tiempo suficiente para poder verificarlo antes de que falle.
    let respondWithError: (() => void) | undefined;
    server.use(
      http.get(
        url('/zones'),
        () =>
          new Promise((resolve) => {
            respondWithError = () =>
              resolve(HttpResponse.json({ statusCode: 500, message: 'Error interno' }, { status: 500 }));
          }),
      ),
    );

    const { getByText, getByTestId, findByText } = await render(<ZoneScreen />);

    expect(getByText(/cargando/i)).toBeOnTheScreen();

    respondWithError?.();
    await findByText(/no se pudieron cargar/i);

    mockZonesList();
    await fireEvent.press(getByTestId('zone-retry-button'));

    await waitFor(() => expect(getByText('Centro')).toBeOnTheScreen());
  });
});
