import { describe, expect, it } from 'vitest';
import { formatCentsForInput, parsePriceToCents } from './price';

describe('parsePriceToCents', () => {
  it.each([
    ['4500', 450000],
    ['4.500', 450000], // separador de miles
    ['4500,50', 450050], // coma decimal, dos decimales
    ['4.500,5', 450050], // un solo decimal
  ])('parsea "%s" como %i centavos', (input, expected) => {
    expect(parsePriceToCents(input)).toBe(expected);
  });

  it.each([
    ['0'], // tiene que ser mayor a cero
    [''],
    ['abc'],
    ['-100'],
    ['4500,555'], // más de dos decimales no se redondea en silencio
    ['4500.50'], // Finding 2: punto decimal tipeado, no separador de miles real
    ['12.5'], // Finding 2: ambigüedad miles/decimal — se rechaza, no se adivina
    ['4.5'], // Finding 2: grupo de un solo dígito tras el punto no es miles
  ])('rechaza "%s" devolviendo null', (input) => {
    expect(parsePriceToCents(input)).toBeNull();
  });
});

describe('formatCentsForInput', () => {
  it('formatea centavos enteros sin el "$"', () => {
    expect(formatCentsForInput(450000)).toBe('4.500');
    expect(formatCentsForInput(450050)).toBe('4.500,50');
  });
});
