/**
 * Helpers puros de polígonos para las zonas de delivery (Task 7).
 *
 * El backend guarda `delivery_zones.polygon` como WKT (`ST_AsText`), con la
 * convención `lng lat` (SRID 4326, anillo cerrado) — ver
 * `backend/src/modules/zones/...` y el comentario de `AdminZone.polygon` en
 * `./types.ts`. Google Maps (Task 12) trabaja con `{lat, lng}` en el orden
 * contrario. Este módulo es el ÚNICO lugar del dashboard donde se traduce
 * entre ambas convenciones — Review Focus 3 del plan: invertir el orden acá
 * pondría cada zona de San Juan en un punto sin sentido del mapa, sin
 * ningún error ni crash.
 *
 * Sin React, sin `fetch`, sin DOM, sin tipos de Google Maps: solo
 * transformaciones de datos puras.
 */

import type { LatLng } from './types';

/**
 * Convierte un camino (abierto, sin repetir el primer punto) a WKT de
 * polígono: `POLYGON((lng lat, lng lat, …))`, cerrando el anillo (repite el
 * primer punto al final). `lng` va ANTES que `lat` en cada par — es la
 * convención del backend, no la de Google Maps.
 */
export function pathToWkt(path: LatLng[]): string {
  const closedRing = [...path, path[0]];
  const coords = closedRing.map((point) => `${point.lng} ${point.lat}`).join(', ');
  return `POLYGON((${coords}))`;
}

/**
 * Parsea `POLYGON((lng lat, lng lat, …))` (tolerante a espacios extra y a
 * mayúsculas/minúsculas) y devuelve el camino ABIERTO, es decir sin el
 * último punto cuando duplica al primero (anillo cerrado). Cada par se lee
 * como `lng lat` — el primer número es `lng`, el segundo es `lat`.
 */
export function wktToPath(wkt: string): LatLng[] {
  const match = /POLYGON\s*\(\s*\(([^)]*)\)\s*\)/i.exec(wkt.trim());
  if (!match) {
    throw new Error(`WKT de polígono inválido: ${wkt}`);
  }

  const points = match[1]
    .split(',')
    .map((pair) => pair.trim())
    .filter((pair) => pair.length > 0)
    .map((pair) => {
      const [lngText, latText] = pair.split(/\s+/);
      return { lat: Number(latText), lng: Number(lngText) };
    });

  if (points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first.lat === last.lat && first.lng === last.lng) {
      points.pop();
    }
  }

  return points;
}

/** Signo del producto cruzado `(b - a) x (c - a)`: >0, <0 o 0 (colineales). */
function orientation(a: LatLng, b: LatLng, c: LatLng): number {
  const value = (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
  if (value === 0) return 0;
  return value > 0 ? 1 : 2;
}

/** `true` si `point`, colineal con `a` y `c`, cae dentro del segmento `a-c`. */
function onSegment(a: LatLng, point: LatLng, c: LatLng): boolean {
  return (
    Math.min(a.lng, c.lng) <= point.lng &&
    point.lng <= Math.max(a.lng, c.lng) &&
    Math.min(a.lat, c.lat) <= point.lat &&
    point.lat <= Math.max(a.lat, c.lat)
  );
}

/** Test clásico de intersección de segmentos por orientación (producto cruzado). */
function segmentsIntersect(p1: LatLng, p2: LatLng, p3: LatLng, p4: LatLng): boolean {
  const o1 = orientation(p1, p2, p3);
  const o2 = orientation(p1, p2, p4);
  const o3 = orientation(p3, p4, p1);
  const o4 = orientation(p3, p4, p2);

  if (o1 !== o2 && o3 !== o4) return true;

  if (o1 === 0 && onSegment(p1, p3, p2)) return true;
  if (o2 === 0 && onSegment(p1, p4, p2)) return true;
  if (o3 === 0 && onSegment(p3, p1, p4)) return true;
  if (o4 === 0 && onSegment(p3, p2, p4)) return true;

  return false;
}

/**
 * `true` si algún par de lados no adyacentes del polígono (cerrado
 * implícitamente, uniendo el último punto con el primero) se cruza.
 * O(n²) comparando cada par de segmentos no adyacentes — de sobra para los
 * ~10 vértices que tiene una zona de delivery.
 */
export function isSelfIntersecting(path: LatLng[]): boolean {
  const n = path.length;
  if (n < 4) return false;

  for (let i = 0; i < n; i++) {
    const a1 = path[i];
    const a2 = path[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      const isAdjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (isAdjacent) continue;

      const b1 = path[j];
      const b2 = path[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }

  return false;
}

/**
 * Valida la forma de una zona para el editor de polígonos. Devuelve `null`
 * cuando es válida, o un mensaje en castellano (para mostrarle al admin,
 * diciendo qué hacer) cuando no lo es.
 */
export function validateZoneShape(path: LatLng[]): string | null {
  if (path.length < 3) {
    return 'La zona necesita al menos 3 puntos';
  }

  const distinctPoints = new Set(path.map((point) => `${point.lat},${point.lng}`));
  if (distinctPoints.size < 3) {
    return 'La zona necesita al menos 3 puntos distintos';
  }

  if (isSelfIntersecting(path)) {
    return 'La zona se cruza a sí misma: corregí los puntos';
  }

  return null;
}
