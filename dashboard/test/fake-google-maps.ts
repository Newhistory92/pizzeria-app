import { vi } from 'vitest';
import type { LatLng } from '../lib/config/types';

/**
 * Doble CON ESTADO de lo poco de Google Maps que usa `zone-map.tsx`, para
 * tests que montan el `ZoneMap` REAL (a diferencia de `zone-editor.test.tsx`
 * y `page.test.tsx`, que lo mockean entero). Los caminos avisan
 * `set_at`/`insert_at` como la API real, así que se puede simular un arrastre
 * de vértice o un click sobre el mapa y ver qué hace el componente con eso.
 *
 * Uso: `vi.mock('@googlemaps/js-api-loader', async () =>
 * (await import('<ruta>/test/fake-google-maps')).fakeLoaderModule)`.
 */
type Handler = (event?: unknown) => void;

class FakeEventTarget {
  private handlers: Array<{ name: string; handler: Handler }> = [];

  addListener(name: string, handler: Handler) {
    const entry = { name, handler };
    this.handlers.push(entry);
    return {
      remove: () => {
        this.handlers = this.handlers.filter((candidate) => candidate !== entry);
      },
    };
  }

  trigger(name: string, event?: unknown) {
    this.handlers
      .filter((entry) => entry.name === name)
      .forEach((entry) => entry.handler(event));
  }
}

class FakePath extends FakeEventTarget {
  constructor(private points: LatLng[]) {
    super();
  }

  getLength() {
    return this.points.length;
  }

  getAt(index: number) {
    const point = this.points[index];
    return { lat: () => point.lat, lng: () => point.lng };
  }

  setAt(index: number, point: LatLng) {
    this.points[index] = point;
    this.trigger('set_at', index);
  }
}

export class FakePolygon {
  static instances: FakePolygon[] = [];

  readonly editable: boolean;
  readonly setMap = vi.fn();
  readonly setPath = vi.fn((points: LatLng[]) => {
    this.path = new FakePath([...points]);
  });
  private path: FakePath;

  constructor(options: { paths: LatLng[]; editable?: boolean }) {
    this.editable = options.editable ?? false;
    this.path = new FakePath([...options.paths]);
    FakePolygon.instances.push(this);
  }

  getPath() {
    return this.path;
  }

  /** El admin arrastra el vértice `index` hasta `point`. */
  dragVertex(index: number, point: LatLng) {
    this.path.setAt(index, point);
  }
}

class FakeLatLngBounds {
  readonly points: LatLng[] = [];

  extend(point: LatLng) {
    this.points.push(point);
    return this;
  }
}

export class FakeMap extends FakeEventTarget {
  static instances: FakeMap[] = [];

  readonly setCenter = vi.fn();
  readonly setZoom = vi.fn();
  readonly fitBounds = vi.fn();

  constructor() {
    super();
    FakeMap.instances.push(this);
  }

  /** Los puntos de cada `fitBounds`, en orden de llamada. */
  framedPoints(): LatLng[][] {
    return this.fitBounds.mock.calls.map(([bounds]) => (bounds as FakeLatLngBounds).points);
  }

  /** El admin clickea el mapa en `point`. */
  clickAt(point: LatLng) {
    this.trigger('click', { latLng: { lat: () => point.lat, lng: () => point.lng } });
  }
}

class FakeLoader {
  importLibrary(name: string) {
    return Promise.resolve(
      name === 'maps' ? { Map: FakeMap, Polygon: FakePolygon } : { LatLngBounds: FakeLatLngBounds },
    );
  }
}

export const fakeLoaderModule = { Loader: FakeLoader };

export function resetFakeGoogleMaps() {
  FakeMap.instances = [];
  FakePolygon.instances = [];
}

export function lastMap(): FakeMap {
  return FakeMap.instances[FakeMap.instances.length - 1];
}

export function draftPolygons(): FakePolygon[] {
  return FakePolygon.instances.filter((polygon) => polygon.editable);
}
