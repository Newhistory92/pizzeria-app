import { describe, expect, it } from 'vitest';
import { periodKindFor, reportDateFor, usageLabel } from './period';

describe('periodKindFor', () => {
  it('mapea cada elección a su período del backend', () => {
    expect(periodKindFor('ayer')).toBe('daily');
    expect(periodKindFor('semana')).toBe('weekly');
    expect(periodKindFor('mes')).toBe('monthly');
  });
});

describe('reportDateFor', () => {
  it('ayer resta un día comercial, cruzando el fin de mes', () => {
    expect(reportDateFor('ayer', '2026-03-01')).toBe('2026-02-28');
  });

  it('ayer cruza el fin de año', () => {
    expect(reportDateFor('ayer', '2027-01-01')).toBe('2026-12-31');
  });

  it('ayer en año bisiesto retrocede al 29 de febrero', () => {
    expect(reportDateFor('ayer', '2028-03-01')).toBe('2028-02-29');
  });

  it('semana y mes usan el día comercial en curso', () => {
    expect(reportDateFor('semana', '2026-12-23')).toBe('2026-12-23');
    expect(reportDateFor('mes', '2026-12-23')).toBe('2026-12-23');
  });
});

describe('usageLabel', () => {
  it('muestra el consumido contra el límite', () => {
    expect(usageLabel(87, 100)).toBe('87 de 100');
  });

  it('sin límite muestra sólo el consumido, sin denominador ni cero', () => {
    expect(usageLabel(3, null)).toBe('3');
  });
});
