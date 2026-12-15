import { describe, expect, it } from 'vitest';
import { formatMoneyFromCents } from './money';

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
