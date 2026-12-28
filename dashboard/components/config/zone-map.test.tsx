import { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminZone, LatLng } from '../../lib/config/types';
import { FakePolygon } from '../../test/fake-google-maps';

// `@googlemaps/js-api-loader` es la única frontera con Google Maps — se
// mockea acá entero, tanto el camino feliz (el `Loader` resuelve las
// librerías pedidas) como el de falla (una de las tres promesas rechaza),
// sin tocar la API real ni necesitar una key. `vi.hoisted` porque
// `vi.mock` se eleva por encima de los `imports`: las variables que usa la
// factory tienen que existir para entonces.
const { LoaderMock, mockImportLibrary, MapMock, PolygonMock, LatLngBoundsMock } = vi.hoisted(() => {
  // `addListener` (usado por el modo "armar zona nueva a clicks" de
  // `zone-map.tsx`) está acá para que ese camino no explote con un
  // `TypeError` cuando un test lo alcanza sin querer (p. ej. una regresión
  // en el guard anti-eco de `draftPath` que caiga, sin que el test lo
  // busque, en la rama de "sin puntos todavía" — ver el test de la
  // regresión Critical más abajo) — ningún test de este archivo dispara un
  // click de verdad todavía, así que el `remove` nunca se ejerce, pero su
  // sola presencia evita que una regresión se enmascare como una excepción
  // no controlada en vez de una aserción que falla con un mensaje claro.
  const mapInstance = {
    setCenter: vi.fn(),
    setZoom: vi.fn(),
    fitBounds: vi.fn(),
    addListener: vi.fn(() => ({ remove: vi.fn() })),
  };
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

  // Revisión de la Task 16: el efecto que dibuja las zonas no liberaba los
  // `Polygon` ya creados al DESMONTAR `ZoneMap` — sólo los limpiaba antes
  // de un re-render con zonas nuevas. Una pantalla que monta y desmonta
  // este componente repetidamente (p. ej. `/configuracion`, abriendo y
  // cerrando el editor de una zona) acumulaba instancias huérfanas. Este
  // test desmonta el componente y confirma que el `Polygon` creado se
  // liberó (`setMap(null)`) en ese momento, no sólo en un re-render.
  it('al desmontar, libera los polígonos ya dibujados (no deja instancias huérfanas)', async () => {
    mockMapsLoadSuccess();
    const zoneA = makeZone({ id: 'a' });

    const { unmount } = render(<ZoneMap apiKey="test-key" zones={[zoneA]} />);

    await waitFor(() => expect(MapMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(PolygonMock).toHaveBeenCalled());

    // El mock de `Polygon` devuelve siempre la misma instancia compartida
    // (`polygonInstance`, ver el `vi.hoisted` de arriba) — alcanza con
    // limpiar sus llamadas previas y comprobar que el desmontaje dispara
    // una nueva.
    const polygonInstance = PolygonMock.mock.results[0].value as { setMap: ReturnType<typeof vi.fn> };
    polygonInstance.setMap.mockClear();

    unmount();

    expect(polygonInstance.setMap).toHaveBeenCalledWith(null);
  });

  // Regresión Critical de la re-revisión del fix de cleanup-al-desmontar de
  // arriba: devolver `teardownDraft` como cleanup de CADA corrida del
  // efecto que reconcilia `draftPath` (no sólo al desmontar) vaciaba
  // `lastEmittedPathRef.current` en cada re-render — rompiendo el guard
  // anti-eco (`samePath`) que evita reaccionar al propio `onDraftPathChange`
  // que el componente mismo acaba de emitir. Esto reproduce el patrón real
  // de `ZoneEditor.handleDraftPathChange` (`setPath(newPath)` sin ningún
  // guard de igualdad): un `Harness` que guarda el `draftPath` en estado y
  // se lo pasa de vuelta a `ZoneMap` tal cual lo recibe por
  // `onDraftPathChange`. Si el guard se rompe, el segundo render (con el
  // path recién emitido) no lo reconoce como un eco, destruye el polígono
  // recién creado y arma uno nuevo desde cero — que a su vez reemite,
  // encadenando un ciclo. El `Polygon` mockeado tiene que construirse UNA
  // sola vez pese a los dos renders (el inicial y el disparado por el eco).
  it('un eco de `onDraftPathChange` (mismo path que el componente ya emitió) no destruye el polígono vivo', async () => {
    mockMapsLoadSuccess();
    // Un polígono con estado: cargar un path existente no emite nada, así
    // que el eco lo tiene que disparar un arrastre de vértice de verdad.
    PolygonMock.mockImplementationOnce(function Polygon(options: { paths: LatLng[] }) {
      return new FakePolygon(options);
    } as never);
    const onEmit = vi.fn();
    const initialPath: LatLng[] = [
      { lat: 10, lng: 20 },
      { lat: 11, lng: 21 },
      { lat: 10, lng: 22 },
    ];

    // Reproduce fielmente el patrón real de
    // `ZoneEditor.handleDraftPathChange` (`setPath(newPath)` sin ningún
    // guard de igualdad): el `draftPath` que el padre le pasa a `ZoneMap`
    // es exactamente el que `ZoneMap` le acaba de emitir por
    // `onDraftPathChange`, en texto.
    function Harness() {
      const [path, setPath] = useState<LatLng[]>(initialPath);
      return (
        <ZoneMap
          apiKey="test-key"
          zones={[]}
          draftPath={path}
          onDraftPathChange={(next) => {
            onEmit(next);
            setPath(next);
          }}
        />
      );
    }

    render(<Harness />);

    await waitFor(() => expect(MapMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(PolygonMock).toHaveBeenCalledTimes(1));

    const polygonInstance = PolygonMock.mock.results[0].value as unknown as FakePolygon;
    expect(onEmit).not.toHaveBeenCalled();

    // `act` deja asentado el re-render con el eco de cada arrastre.
    act(() => polygonInstance.dragVertex(0, { lat: 9, lng: 19 }));
    act(() => polygonInstance.dragVertex(0, { lat: 8, lng: 18 }));
    expect(onEmit).toHaveBeenCalledTimes(2);

    // El polígono recién creado sigue siendo el MISMO: nunca se liberó
    // (`setMap(null)`) como efecto colateral de reconciliar el eco. Esta es
    // la aserción que de verdad distingue el fix de la regresión Critical:
    // bajo la regresión (devolver `teardownDraft` como cleanup de cada
    // corrida del efecto), este `setMap(null)` SÍ se dispara acá — destruye
    // el polígono vivo apenas llega el eco, aunque el admin no haya tocado
    // nada. También se confirma que ninguna construcción nueva reemplazó a
    // la original.
    expect(polygonInstance.setMap).not.toHaveBeenCalledWith(null);
    expect(polygonInstance.setPath).not.toHaveBeenCalled();
    expect(PolygonMock).toHaveBeenCalledTimes(1);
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
