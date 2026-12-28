import { describe, expect, it } from 'vitest';
import type { LatLng } from './types';
import {
  isSelfIntersecting,
  pathToWkt,
  validateZoneShape,
  wktToPath,
} from './polygon';

/**
 * Triángulo con coordenadas reales de San Juan, Argentina
 * (lat ≈ -31.5, lng ≈ -68.5), elegidas a propósito con lat y lng negativas
 * y de magnitud distinta: si `pathToWkt` invirtiera el orden de los ejes,
 * esta aserción de cadena exacta fallaría (un cuadrado simétrico no lo
 * detectaría).
 */
const SAN_JUAN_TRIANGLE: LatLng[] = [
  { lat: -31.52, lng: -68.52 },
  { lat: -31.47, lng: -68.58 },
  { lat: -31.55, lng: -68.49 },
];

const SQUARE: LatLng[] = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 1 },
  { lat: 1, lng: 1 },
  { lat: 1, lng: 0 },
];

// Mismo cuadrado que SQUARE pero con el tercer y cuarto vértice cruzados,
// formando un "moño" (bowtie) autointersectado.
const BOWTIE: LatLng[] = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 1 },
  { lat: 1, lng: 0 },
  { lat: 1, lng: 1 },
];

describe('pathToWkt', () => {
  it('emite "POLYGON((lng lat, …))" con el anillo cerrado, lng antes que lat', () => {
    expect(pathToWkt(SAN_JUAN_TRIANGLE)).toBe(
      'POLYGON((-68.52 -31.52, -68.58 -31.47, -68.49 -31.55, -68.52 -31.52))',
    );
  });

  it('cierra el anillo repitiendo el primer punto al final', () => {
    const wkt = pathToWkt(SQUARE);
    const inner = wkt.slice('POLYGON(('.length, -'))'.length);
    const points = inner.split(', ');
    expect(points).toHaveLength(SQUARE.length + 1);
    expect(points[0]).toBe(points[points.length - 1]);
  });
});

describe('wktToPath', () => {
  it('parsea "POLYGON((lng lat, …))" devolviendo {lat, lng} en el orden correcto, sin repetir el primer punto', () => {
    const wkt =
      'POLYGON((-68.52 -31.52, -68.58 -31.47, -68.49 -31.55, -68.52 -31.52))';
    expect(wktToPath(wkt)).toEqual(SAN_JUAN_TRIANGLE);
  });

  it('tolera espacios extra y mayúsculas ("POLYGON ((…))")', () => {
    const wkt =
      'POLYGON (( -68.52  -31.52 ,  -68.58 -31.47 , -68.49  -31.55 , -68.52 -31.52 ))';
    expect(wktToPath(wkt)).toEqual(SAN_JUAN_TRIANGLE);
  });

  it('ida y vuelta: wktToPath(pathToWkt(p)) devuelve p sin el punto repetido', () => {
    expect(wktToPath(pathToWkt(SAN_JUAN_TRIANGLE))).toEqual(SAN_JUAN_TRIANGLE);
    expect(wktToPath(pathToWkt(SQUARE))).toEqual(SQUARE);
  });
});

describe('isSelfIntersecting', () => {
  it('es false para un cuadrado', () => {
    expect(isSelfIntersecting(SQUARE)).toBe(false);
  });

  it('es true para un "moño" (cuadrado con dos vértices cruzados)', () => {
    expect(isSelfIntersecting(BOWTIE)).toBe(true);
  });
});

describe('validateZoneShape', () => {
  it('devuelve un mensaje para 0 vértices', () => {
    expect(validateZoneShape([])).not.toBeNull();
  });

  it('devuelve un mensaje para 1 vértice', () => {
    expect(validateZoneShape([{ lat: 0, lng: 0 }])).not.toBeNull();
  });

  it('devuelve un mensaje para 2 vértices', () => {
    expect(
      validateZoneShape([
        { lat: 0, lng: 0 },
        { lat: 1, lng: 1 },
      ]),
    ).not.toBeNull();
  });

  it('devuelve un mensaje para un polígono con 3 vértices repetidos (todos iguales)', () => {
    const point = { lat: -31.5, lng: -68.5 };
    expect(validateZoneShape([point, point, point])).not.toBeNull();
  });

  it('devuelve un mensaje para un polígono autointersectado', () => {
    expect(validateZoneShape(BOWTIE)).not.toBeNull();
  });

  it('devuelve null para un cuadrado válido', () => {
    expect(validateZoneShape(SQUARE)).toBeNull();
  });
});
