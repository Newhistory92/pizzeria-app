import { describe, expect, it } from 'vitest';
import { parseCostToCents } from './cost';

describe('parseCostToCents', () => {
  it.each([
    ['0', 0], // Finding 2 (ronda final): a diferencia de parsePriceToCents, 0 es válido
    ['4500', 450000],
    ['4.500', 450000], // separador de miles
    ['4500,50', 450050], // coma decimal, dos decimales
    ['4.500,5', 450050], // un solo decimal
  ])('parsea "%s" como %i centavos', (input, expected) => {
    expect(parseCostToCents(input)).toBe(expected);
  });

  it.each([
    [''],
    ['abc'],
    ['-100'],
    ['-0'], // negativo sigue rechazado aunque el valor absoluto sea 0
    ['4500,555'], // más de dos decimales no se redondea en silencio
    ['4500.50'], // punto decimal tipeado, no separador de miles real
    ['12.5'], // ambigüedad miles/decimal — se rechaza, no se adivina
    ['4.5'], // grupo de un solo dígito tras el punto no es miles
  ])('rechaza "%s" devolviendo null', (input) => {
    expect(parseCostToCents(input)).toBeNull();
  });
});
