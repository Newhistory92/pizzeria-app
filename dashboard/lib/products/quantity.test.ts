import { describe, expect, it } from 'vitest';
import { formatThousandthsForInput, parseQuantityToThousandths } from './quantity';

describe('parseQuantityToThousandths', () => {
  it.each([
    ['200', 200000],
    ['0,2', 200],
    ['0,200', 200],
    ['1,5', 1500],
    ['1.200', 1200000],
    ['0,001', 1],
  ])('acepta %s', (input, expected) => {
    expect(parseQuantityToThousandths(input)).toBe(expected);
  });

  it.each([
    ['0.200'], // punto decimal: el punto es separador de MILES
    ['1.5'],
    ['12.5'],
    [''],
    ['-1'],
    ['0'],
    ['0,0001'], // más de 3 decimales
    ['abc'],
    ['1,2,3'],
  ])('rechaza %s', (input) => {
    expect(parseQuantityToThousandths(input)).toBeNull();
  });
});

describe('formatThousandthsForInput', () => {
  it.each([
    [200000, '200'],
    [200, '0,2'],
    [1500, '1,5'],
    [1200000, '1.200'],
    [1, '0,001'],
  ])('%s → %s', (input, expected) => {
    expect(formatThousandthsForInput(input)).toBe(expected);
  });
});
