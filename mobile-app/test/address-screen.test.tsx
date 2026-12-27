import { fireEvent, render, screen } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import type { AddressDto } from '@/types/api';

import { lastRequest } from './request-log';
import { server } from './server';

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockSearchParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useLocalSearchParams: () => mockSearchParams,
}));

const mockRequestForegroundPermissionsAsync = jest.fn();
const mockGetCurrentPositionAsync = jest.fn();
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: () => mockRequestForegroundPermissionsAsync(),
  getCurrentPositionAsync: () => mockGetCurrentPositionAsync(),
}));

// react-native-webview no corre en el entorno de test (ver test/osm-map.test.tsx)
// — acá además reemplazamos OsmMap entero por algo que expone `center` como
// prop inspeccionable y dispara `onPinMove` con una coordenada fija al tocarlo,
// simulando que el cliente soltó el pin en otra posición.
jest.mock('@/components/address/osm-map', () => {
  const { Pressable } = require('react-native');
  return {
    OsmMap: ({ center, onPinMove }: { center: unknown; onPinMove: (point: { lat: number; lng: number }) => void }) => (
      <Pressable testID="osm-map" center={center} onPress={() => onPinMove({ lat: -31.54, lng: -68.53 })} />
    ),
  };
});

// Importado después de los jest.mock de arriba.
// eslint-disable-next-line import/first
import AddressScreen from '@/app/(customer)/address';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const SAVED_ADDRESS: AddressDto = {
  id: 'addr-saved-1',
  label: 'Casa',
  lat: -31.5,
  lng: -68.5,
  formattedAddress: 'Av. Siempre Viva 742',
  referenceNote: null,
  deliveryZoneId: 'zone-1',
  deliveryFeeCents: 50000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

function mockSavedAddresses(addresses: AddressDto[] = [SAVED_ADDRESS]) {
  server.use(http.get(url('/addresses'), () => HttpResponse.json(addresses)));
}

async function fillForm({
  label = 'Casa',
  formattedAddress = 'Av. Libertador 1234',
  referenceNote = 'portón verde',
}: { label?: string; formattedAddress?: string; referenceNote?: string } = {}) {
  await fireEvent.changeText(screen.getByTestId('address-label-input'), label);
  await fireEvent.changeText(screen.getByTestId('address-formatted-input'), formattedAddress);
  if (referenceNote) {
    await fireEvent.changeText(screen.getByTestId('address-reference-input'), referenceNote);
  }
}

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockSearchParams = {};
  mockRequestForegroundPermissionsAsync.mockReset().mockResolvedValue({ status: 'denied' });
  mockGetCurrentPositionAsync.mockReset();
  mockSavedAddresses([]);
});

describe('AddressScreen', () => {
  it('sin permiso de ubicación el pin arranca en el centro de San Juan', async () => {
    await render(<AddressScreen />);

    expect(screen.getByTestId('osm-map').props.center).toEqual({ lat: -31.5375, lng: -68.5364 });
  });

  it('guarda la dirección con la coordenada del pin y el texto escrito', async () => {
    await render(<AddressScreen />);

    await fireEvent.press(screen.getByTestId('osm-map'));
    await fillForm();
    await fireEvent.press(screen.getByTestId('address-continue-button'));

    expect(await lastRequest().json()).toEqual({
      label: 'Casa',
      lat: -31.54,
      lng: -68.53,
      formattedAddress: 'Av. Libertador 1234',
      referenceNote: 'portón verde',
    });
    expect(mockPush).toHaveBeenCalledWith('/(customer)/checkout?addressId=addr-1');
  });

  it('una dirección fuera del área lo dice con sus palabras', async () => {
    server.use(
      http.post(url('/addresses'), () =>
        HttpResponse.json({ statusCode: 400, message: 'La dirección está fuera del área de reparto' }, { status: 400 }),
      ),
    );

    await render(<AddressScreen />);

    await fireEvent.press(screen.getByTestId('osm-map'));
    await fillForm();
    await fireEvent.press(screen.getByTestId('address-continue-button'));

    expect(await screen.findByText(/queda fuera de nuestra zona de reparto/i)).toBeOnTheScreen();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('lista las direcciones guardadas para elegir una sin volver a marcarla', async () => {
    mockSavedAddresses([SAVED_ADDRESS]);

    await render(<AddressScreen />);

    const savedRow = await screen.findByTestId(`saved-address-${SAVED_ADDRESS.id}`);
    await fireEvent.press(savedRow);

    expect(mockPush).toHaveBeenCalledWith(`/(customer)/checkout?addressId=${SAVED_ADDRESS.id}`);
  });

  it('una dirección que ya no sirve manda de vuelta a este paso con el motivo', async () => {
    mockSearchParams = { invalidAddress: '1' };

    await render(<AddressScreen />);

    expect(screen.getByText(/esa dirección ya no está disponible/i)).toBeOnTheScreen();
  });
});
