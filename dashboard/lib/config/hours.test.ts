import { describe, expect, it } from 'vitest';
import type { BusinessHoursEntry } from './types';
import {
  WEEK_DAYS,
  crossesMidnight,
  draftFromEntries,
  hoursInputFromDraft,
  nextDayLabel,
  toInputTime,
  validateHoursDraft,
} from './hours';

describe('toInputTime', () => {
  it('normaliza "HH:MM:SS" a "HH:MM"', () => {
    expect(toInputTime('20:00:00')).toBe('20:00');
  });

  it('deja "HH:MM" igual', () => {
    expect(toInputTime('20:00')).toBe('20:00');
  });
});

describe('crossesMidnight', () => {
  it('es true cuando el cierre es antes de la apertura', () => {
    expect(crossesMidnight('20:00', '01:00')).toBe(true);
  });

  it('es false cuando el cierre es después de la apertura, mismo día', () => {
    expect(crossesMidnight('19:00', '23:30')).toBe(false);
  });

  it('es true cuando el cierre es igual a la apertura (no es 24h abierto válido)', () => {
    expect(crossesMidnight('20:00', '20:00')).toBe(true);
  });
});

describe('nextDayLabel', () => {
  it('nextDayLabel(2) es "miércoles"', () => {
    expect(nextDayLabel(2)).toBe('miércoles');
  });

  it('nextDayLabel(6) es "domingo"', () => {
    expect(nextDayLabel(6)).toBe('domingo');
  });

  it('nextDayLabel(0) es "lunes"', () => {
    expect(nextDayLabel(0)).toBe('lunes');
  });
});

describe('WEEK_DAYS', () => {
  it('ordena lunes(1)…sábado(6), domingo(0) al final', () => {
    expect(WEEK_DAYS.map((d) => d.dayOfWeek)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it('tiene 7 días con label en minúscula', () => {
    expect(WEEK_DAYS).toHaveLength(7);
    expect(WEEK_DAYS.every((d) => d.label === d.label.toLowerCase())).toBe(true);
  });
});

describe('draftFromEntries', () => {
  it('con [] devuelve 7 filas, todas con open: false', () => {
    const draft = draftFromEntries([]);
    expect(draft).toHaveLength(7);
    expect(draft.every((row) => row.open === false)).toBe(true);
  });

  it('devuelve las filas en el orden de WEEK_DAYS', () => {
    const draft = draftFromEntries([]);
    expect(draft.map((row) => row.dayOfWeek)).toEqual(WEEK_DAYS.map((d) => d.dayOfWeek));
  });

  it('ubica una entrada de martes (dayOfWeek: 2) en su posición, abierta y con hora normalizada', () => {
    const entries: BusinessHoursEntry[] = [
      { id: 'abc', dayOfWeek: 2, openTime: '19:30:00', closeTime: '23:00:00' },
    ];
    const draft = draftFromEntries(entries);
    const martes = draft.find((row) => row.dayOfWeek === 2);
    expect(martes).toEqual({ dayOfWeek: 2, open: true, openTime: '19:30', closeTime: '23:00' });

    // El resto de los días sigue cerrado.
    const otros = draft.filter((row) => row.dayOfWeek !== 2);
    expect(otros.every((row) => row.open === false)).toBe(true);
  });
});

describe('validateHoursDraft', () => {
  it('marca un día abierto sin hora de apertura', () => {
    const rows = [{ dayOfWeek: 1, open: true, openTime: '', closeTime: '20:00' }];
    const errors = validateHoursDraft(rows);
    expect(errors[1]).toBeTruthy();
  });

  it('marca un día abierto sin hora de cierre', () => {
    const rows = [{ dayOfWeek: 1, open: true, openTime: '10:00', closeTime: '' }];
    const errors = validateHoursDraft(rows);
    expect(errors[1]).toBeTruthy();
  });

  it('marca cierre igual a apertura con el mensaje específico', () => {
    const rows = [{ dayOfWeek: 1, open: true, openTime: '20:00', closeTime: '20:00' }];
    const errors = validateHoursDraft(rows);
    expect(errors[1]).toBe('La hora de cierre no puede ser igual a la de apertura');
  });

  it('no marca un día cerrado con horas vacías', () => {
    const rows = [{ dayOfWeek: 1, open: false, openTime: '', closeTime: '' }];
    const errors = validateHoursDraft(rows);
    expect(errors[1]).toBeUndefined();
  });

  it('no marca cierre menor que apertura (cruza la medianoche, es válido)', () => {
    const rows = [{ dayOfWeek: 1, open: true, openTime: '20:00', closeTime: '01:00' }];
    const errors = validateHoursDraft(rows);
    expect(errors[1]).toBeUndefined();
  });

  it('devuelve {} cuando todo está bien', () => {
    const rows = [
      { dayOfWeek: 1, open: true, openTime: '10:00', closeTime: '22:00' },
      { dayOfWeek: 2, open: false, openTime: '', closeTime: '' },
    ];
    expect(validateHoursDraft(rows)).toEqual({});
  });
});

describe('hoursInputFromDraft', () => {
  it('omite los días cerrados, conserva el orden y emite horas HH:MM', () => {
    const rows = [
      { dayOfWeek: 1, open: true, openTime: '10:00', closeTime: '22:00' },
      { dayOfWeek: 2, open: false, openTime: '', closeTime: '' },
      { dayOfWeek: 3, open: true, openTime: '20:00:00', closeTime: '01:00:00' },
    ];
    expect(hoursInputFromDraft(rows)).toEqual([
      { dayOfWeek: 1, openTime: '10:00', closeTime: '22:00' },
      { dayOfWeek: 3, openTime: '20:00', closeTime: '01:00' },
    ]);
  });
});
