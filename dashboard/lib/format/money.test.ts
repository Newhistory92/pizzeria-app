import { describe, expect, it } from 'vitest';
import { formatAmountForInput, formatMoneyFromCents, parseAmountToCents } from './money';

describe('formatMoneyFromCents', () => {
  it('formatea centavos como pesos argentinos', () => {
    expect(formatMoneyFromCents(1840000)).toBe('$ 18.400');
  });

  it('muestra los centavos solo cuando no son cero', () => {
    expect(formatMoneyFromCents(1840050)).toBe('$ 18.400,50');
  });

  it('formatea el cero', () => {
    expect(formatMoneyFromCents(0)).toBe('$ 0');
  });
});

/**
 * `parseAmountToCents` es un sibling de `parsePriceToCents`
 * (`lib/products/price.ts`), NO una variante suya: a diferencia de los
 * precios de producto, un monto mínimo de pedido de `0` es válido y
 * significativo ("sin mínimo"). Misma gramática es-AR (punto de miles, coma
 * decimal) que `parsePriceToCents`, pero sin el piso `> 0`.
 */
describe('parseAmountToCents', () => {
  it.each([
    ['0', 0], // a diferencia de `parsePriceToCents`, 0 es válido acá
    ['1.250', 125000],
    ['1.250,00', 125000],
    ['2.000,50', 200050],
    ['4500,5', 450050], // un solo decimal
  ])('parsea "%s" como %i centavos', (input, expected) => {
    expect(parseAmountToCents(input)).toBe(expected);
  });

  it.each([
    [''],
    ['abc'],
    ['-100'],
    ['1.250,555'], // más de dos decimales no se redondea en silencio
    ['1250.50'], // punto decimal tipeado, no separador de miles real
  ])('rechaza "%s" devolviendo null', (input) => {
    expect(parseAmountToCents(input)).toBeNull();
  });
});

describe('formatAmountForInput', () => {
  it('formatea centavos enteros sin el "$", para precargar el input editable', () => {
    expect(formatAmountForInput(125000)).toBe('1.250,00');
    expect(formatAmountForInput(200050)).toBe('2.000,50');
    expect(formatAmountForInput(0)).toBe('0,00');
  });
});
