/**
 * Entorno `node`, mismo motivo que `lib/finance/api.test.ts`: lógica pura,
 * sin DOM.
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import {
  daysWithoutExpenses,
  isPartialPeriod,
  periodKindFor,
  reportDateFor,
  variation,
} from './period';
import type { BusinessDayWindow, FinanceSeriesDay } from './types';

describe('reportDateFor', () => {
  // Review Focus 4: el día comercial lo dice el servidor
  it('reportDateFor("ayer") resta un día al día comercial del servidor, no a new Date()', () => {
    expect(reportDateFor('ayer', '2026-12-23')).toBe('2026-12-22');
  });

  it('reportDateFor cruza bien el fin de mes', () => {
    expect(reportDateFor('ayer', '2027-01-01')).toBe('2026-12-31');
  });

  it('reportDateFor("semana") y ("mes") usan el día comercial en curso', () => {
    expect(reportDateFor('semana', '2026-12-23')).toBe('2026-12-23');
    expect(reportDateFor('mes', '2026-12-23')).toBe('2026-12-23');
  });
});

describe('periodKindFor', () => {
  it('mapea cada elección al ReportPeriod correspondiente', () => {
    expect(periodKindFor('ayer')).toBe('daily');
    expect(periodKindFor('semana')).toBe('weekly');
    expect(periodKindFor('mes')).toBe('monthly');
  });
});

describe('isPartialPeriod', () => {
  // Review Focus 1: período en curso. El backend manda la ventana COMPLETA
  // de la semana/mes (lunes a domingo, día 1 al último día) — nunca cortada
  // en "hoy" — así que estos fixtures usan ventanas reales, no un `to`
  // igual a `currentBusinessDate` (eso sólo pasa, de casualidad, los
  // domingos o el último día del mes).
  it('la semana en curso es parcial', () => {
    const period: BusinessDayWindow = {
      kind: 'weekly',
      from: '2026-12-21',
      to: '2026-12-27',
    };
    expect(isPartialPeriod('semana', period, '2026-12-23')).toBe(true);
  });

  it('el mes en curso es parcial', () => {
    const period: BusinessDayWindow = {
      kind: 'monthly',
      from: '2026-12-01',
      to: '2026-12-31',
    };
    expect(isPartialPeriod('mes', period, '2026-12-23')).toBe(true);
  });

  // Caso explícito del bug: un día a mitad de semana/mes (no el último día
  // de la ventana) también tiene que dar parcial — el fixture viejo, con
  // `to` igual a `currentBusinessDate`, nunca ejercitaba esto.
  it('un día a mitad de la ventana (no el último día) también es parcial', () => {
    const semana: BusinessDayWindow = { kind: 'weekly', from: '2026-12-21', to: '2026-12-27' };
    expect(isPartialPeriod('semana', semana, '2026-12-22')).toBe(true);

    const mes: BusinessDayWindow = { kind: 'monthly', from: '2026-12-01', to: '2026-12-31' };
    expect(isPartialPeriod('mes', mes, '2026-12-05')).toBe(true);
  });

  it('una semana ya terminada no es parcial', () => {
    const period: BusinessDayWindow = {
      kind: 'weekly',
      from: '2026-12-14',
      to: '2026-12-20',
    };
    expect(isPartialPeriod('semana', period, '2026-12-23')).toBe(false);
  });

  it('"ayer" nunca es parcial', () => {
    const period: BusinessDayWindow = {
      kind: 'daily',
      from: '2026-12-23',
      to: '2026-12-23',
    };
    expect(isPartialPeriod('ayer', period, '2026-12-23')).toBe(false);
  });
});

describe('variation', () => {
  // Review Focus 2: anterior en cero
  it('variation devuelve null si el período anterior fue cero', () => {
    expect(variation(50_000, 0)).toBeNull();
  });

  it('variation devuelve null si los dos son cero', () => {
    expect(variation(0, 0)).toBeNull();
  });

  it('variation marca "down" cuando bajó', () => {
    expect(variation(90_000, 100_000)).toEqual({ pct: -10, direction: 'down' });
  });

  // Review Focus 3: margen negativo
  it('variation trata bien un valor negativo: de -50.000 a -10.000 es "up"', () => {
    expect(variation(-10_000, -50_000)).toEqual({ pct: 80, direction: 'up' });
  });
});

describe('daysWithoutExpenses', () => {
  it('cuenta los días con tieneGastos en false dentro de [from, to]', () => {
    const days: FinanceSeriesDay[] = [
      {
        date: '2026-12-01',
        ventasCents: 100_000,
        costosCents: 40_000,
        margenCents: 60_000,
        tieneGastos: true,
      },
      {
        date: '2026-12-02',
        ventasCents: 100_000,
        costosCents: 40_000,
        margenCents: 60_000,
        tieneGastos: false,
      },
      {
        date: '2026-12-03',
        ventasCents: 100_000,
        costosCents: 40_000,
        margenCents: 60_000,
        tieneGastos: false,
      },
    ];
    expect(daysWithoutExpenses(days, '2026-12-01', '2026-12-03')).toBe(2);
  });

  it('devuelve 0 cuando ningún día está sin gastos', () => {
    const days: FinanceSeriesDay[] = [
      {
        date: '2026-12-01',
        ventasCents: 100_000,
        costosCents: 40_000,
        margenCents: 60_000,
        tieneGastos: true,
      },
    ];
    expect(daysWithoutExpenses(days, '2026-12-01', '2026-12-01')).toBe(0);
  });

  // Review Focus (C2): `days` viene de la ventana del GRÁFICO (14/28/90
  // días), que casi siempre es más ancha que el PERÍODO que se está
  // mirando — un día sin gastos fuera de [from, to] no debe contarse.
  it('no cuenta días fuera de [from, to], aunque les falten gastos', () => {
    const días = (fechas: string[], tieneGastos: boolean): FinanceSeriesDay[] =>
      fechas.map((date) => ({
        date,
        ventasCents: 100_000,
        costosCents: 40_000,
        margenCents: 60_000,
        tieneGastos,
      }));

    // Serie de 14 días (como la que arma TrendChart para "ayer"/"semana"),
    // con días SIN gastos tanto fuera como dentro de un período semanal de
    // sólo 3 días ya transcurridos.
    const series: FinanceSeriesDay[] = [
      ...días(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'], false), // fuera, antes
      ...días(['2026-12-14'], false), // dentro, sin gastos
      ...días(['2026-12-15'], true), // dentro, con gastos
      ...días(['2026-12-16'], false), // dentro, sin gastos
      ...días(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], false), // fuera, después (incluye "hoy")
    ];

    expect(daysWithoutExpenses(series, '2026-12-14', '2026-12-16')).toBe(2);
  });
});
