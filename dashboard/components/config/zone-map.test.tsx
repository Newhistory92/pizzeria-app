import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminZone } from '../../lib/config/types';

// `@googlemaps/js-api-loader` es la única frontera con Google Maps — se
// mockea acá entero, tanto el camino feliz (el `Loader` resuelve las
// librerías pedidas) como el de falla (una de las tres promesas rechaza),
// sin tocar la API real ni necesitar una key. `vi.hoisted` porque
// `vi.mock` se eleva por encima de los `imports`: las variables que usa la
// factory tienen que existir para entonces.
const { LoaderMock, mockImportLibrary, MapMock, PolygonMock, LatLngBoundsMock } = vi.hoisted(() => {
  const mapInstance = { setCenter: vi.fn(), setZoom: vi.fn(), fitBounds: vi.fn() };
  const polygonInstance = {
    setMap: vi.fn(),
    setPath: vi.fn(),
    getPath: vi.fn(() => ({
      addListener: vi.fn(() => ({ remove: vi.fn() })),
      getLength: () => 0,
      getAt: vi.fn(),
    })),
  };
  const mockImportLibrary = vi.fn();
  // Todas estas se instancian con `new` en `zone-map.tsx` — hacen falta
  // funciones normales (no arrow) para que `mockImplementation` sea
  // "constructible".
  const MapMock = vi.fn().mockImplementation(function Map() {
    return mapInstance;
  });
  const PolygonMock = vi.fn().mockImplementation(function Polygon() {
    return polygonInstance;
  });
  const LatLngBoundsMock = vi.fn().mockImplementation(function LatLngBounds() {
    return { extend: vi.fn() };
  });
  // `mockImplementation` con una función normal (no arrow) para que
  // `new Loader(...)` funcione: una arrow function no es "constructible".
  const LoaderMock = vi.fn().mockImplementation(function Loader() {
    return { importLibrary: mockImportLibrary };
  });
  return { LoaderMock, mockImportLibrary, MapMock, PolygonMock, LatLngBoundsMock };
});

vi.mock('@googlemaps/js-api-loader', () => ({ Loader: LoaderMock }));

// Importa después del `vi.mock` de arriba (hoisted igual, pero así queda
// claro el orden de lectura).
import { MAP_UNAVAILABLE_MESSAGE, ZoneMap } from './zone-map';

function makeZone(overrides: Partial<AdminZone> = {}): AdminZone {
  return {
    id: 'zone-1',
    name: 'Zona centro',
    polygon: 'POLYGON((-68.54 -31.54, -68.53 -31.54, -68.53 -31.53, -68.54 -31.54))',
    deliveryFeeCents: 50000,
    etaMinMinutes: 20,
    etaMaxMinutes: 35,
    active: true,
    ...overrides,
  };
}

function mockMapsLoadSuccess() {
  mockImportLibrary.mockImplementation((name: string) => {
    if (name === 'maps') return Promise.resolve({ Map: MapMock, Polygon: PolygonMock });
    if (name === 'core') return Promise.resolve({ LatLngBounds: LatLngBoundsMock });
    return Promise.reject(new Error(`librería inesperada: ${name}`));
  });
}

function mockMapsLoadFailure() {
  mockImportLibrary.mockImplementation(() => Promise.reject(new Error('no se pudo cargar el script')));
}

beforeEach(() => {
  LoaderMock.mockClear();
  mockImportLibrary.mockReset();
  MapMock.mockClear();
  PolygonMock.mockClear();
  LatLngBoundsMock.mockClear();
});

describe('ZoneMap', () => {
  it('sin API key muestra el estado sin mapa y avisa', () => {
    const onUnavailable = vi.fn();

    render(<ZoneMap apiKey={undefined} zones={[]} onUnavailable={onUnavailable} />);

    expect(screen.getByText(MAP_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    expect(onUnavailable).toHaveBeenCalledWith(MAP_UNAVAILABLE_MESSAGE);
    expect(LoaderMock).not.toHaveBeenCalled();
  });

  it('si el script falla muestra el mismo estado', async () => {
    mockMapsLoadFailure();
    const onUnavailable = vi.fn();

    render(<ZoneMap apiKey="test-key" zones={[]} onUnavailable={onUnavailable} />);

    expect(await screen.findByText(MAP_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    await waitFor(() => expect(onUnavailable).toHaveBeenCalledWith(MAP_UNAVAILABLE_MESSAGE));
  });

  it('con API key carga el mapa una sola vez', async () => {
    mockMapsLoadSuccess();
    const zoneA = makeZone({ id: 'a' });

    const { rerender } = render(<ZoneMap apiKey="test-key" zones={[zoneA]} />);

    await waitFor(() => expect(MapMock).toHaveBeenCalledTimes(1));
    expect(LoaderMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(MAP_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();

    const zoneB = makeZone({ id: 'b', name: 'Zona norte' });
    rerender(<ZoneMap apiKey="test-key" zones={[zoneA, zoneB]} />);

    await waitFor(() => expect(PolygonMock.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(LoaderMock).toHaveBeenCalledTimes(1);
    expect(MapMock).toHaveBeenCalledTimes(1);
  });

  it('nunca muestra una caja de texto para pegar el polígono', () => {
    render(<ZoneMap apiKey={undefined} zones={[]} />);

    const textboxes = screen.queryAllByRole('textbox');
    const polygonTextbox = textboxes.find((element) => {
      const label = element.getAttribute('aria-label') ?? '';
      const value = (element as HTMLInputElement).value ?? '';
      return /polygon/i.test(label) || /polygon/i.test(value);
    });

    expect(polygonTextbox).toBeUndefined();
    expect(textboxes).toHaveLength(0);
  });
});
