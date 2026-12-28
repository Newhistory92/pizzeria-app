/**
 * Helpers puros para el editor de horario de atención (Task 10).
 *
 * El backend guarda `openTime`/`closeTime` como columnas `time` de Postgres:
 * `GET /admin/business-hours` devuelve `"HH:MM:SS"`, pero `PUT
 * /admin/business-hours` también acepta `"HH:MM"`. Estos helpers normalizan
 * siempre a `"HH:MM"` para los inputs `<input type="time">` del editor, y
 * detectan correctamente las franjas que cruzan la medianoche (`close <=
 * open`), sin tratar `close === open` como "abierto 24h" — ese caso es
 * inválido y se rechaza explícitamente.
 *
 * Sin React, sin `fetch`, sin DOM: solo transformaciones de datos.
 */

import type { BusinessHoursEntry, BusinessHoursInput } from './types';

export interface WeekDay {
  dayOfWeek: number;
  label: string;
}

/**
 * Orden de la semana para la UI: lunes(1) … sábado(6), domingo(0) al final.
 * Única fuente del orden — todo lo demás en este módulo itera sobre esto.
 */
export const WEEK_DAYS: readonly WeekDay[] = [
  { dayOfWeek: 1, label: 'lunes' },
  { dayOfWeek: 2, label: 'martes' },
  { dayOfWeek: 3, label: 'miércoles' },
  { dayOfWeek: 4, label: 'jueves' },
  { dayOfWeek: 5, label: 'viernes' },
  { dayOfWeek: 6, label: 'sábado' },
  { dayOfWeek: 0, label: 'domingo' },
];

/** `dayOfWeek` (convención del backend: 0=domingo…6=sábado) → label en minúscula. */
const DAY_LABELS_BY_NUMBER: readonly string[] = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

export interface HoursRowDraft {
  dayOfWeek: number;
  open: boolean;
  openTime: string;
  closeTime: string;
}

/** Normaliza `"HH:MM:SS"` a `"HH:MM"`; deja `"HH:MM"` (o vacío) igual. */
export function toInputTime(value: string): string {
  if (!value) return value;
  const [hours, minutes] = value.split(':');
  return `${hours}:${minutes}`;
}

/**
 * `true` cuando la franja cruza la medianoche, es decir cuando el cierre no
 * es estrictamente posterior a la apertura (`close <= open`). `close ===
 * open` también cuenta como cruce — nunca se interpreta como "abierto 24h".
 */
export function crossesMidnight(openTime: string, closeTime: string): boolean {
  return closeTime <= openTime;
}

/** Label (minúscula) del día siguiente a `dayOfWeek` (convención 0=domingo…6=sábado). */
export function nextDayLabel(dayOfWeek: number): string {
  const next = (dayOfWeek + 1) % 7;
  return DAY_LABELS_BY_NUMBER[next];
}

/**
 * Arma las 7 filas del draft, en el orden de `WEEK_DAYS`, completando con
 * los datos de `entries` cuando existan (normalizando las horas a
 * `"HH:MM"`) y dejando el resto cerradas con horas vacías.
 */
export function draftFromEntries(entries: BusinessHoursEntry[]): HoursRowDraft[] {
  const byDay = new Map(entries.map((entry) => [entry.dayOfWeek, entry]));
  return WEEK_DAYS.map(({ dayOfWeek }) => {
    const entry = byDay.get(dayOfWeek);
    if (!entry) {
      return { dayOfWeek, open: false, openTime: '', closeTime: '' };
    }
    return {
      dayOfWeek,
      open: true,
      openTime: toInputTime(entry.openTime),
      closeTime: toInputTime(entry.closeTime),
    };
  });
}

/**
 * Valida el draft. Devuelve un mapa `dayOfWeek → mensaje` con solo los días
 * abiertos que tienen un problema; `{}` si está todo bien. Un día cerrado
 * nunca se marca, sin importar qué tenga en sus horas. Cruzar la medianoche
 * (`close < open`) es válido y no se marca; `close === open` sí, porque no
 * es una franja de 24h válida.
 */
export function validateHoursDraft(rows: HoursRowDraft[]): Record<number, string> {
  const errors: Record<number, string> = {};
  for (const row of rows) {
    if (!row.open) continue;
    if (!row.openTime) {
      errors[row.dayOfWeek] = 'Falta la hora de apertura';
      continue;
    }
    if (!row.closeTime) {
      errors[row.dayOfWeek] = 'Falta la hora de cierre';
      continue;
    }
    if (row.closeTime === row.openTime) {
      errors[row.dayOfWeek] = 'La hora de cierre no puede ser igual a la de apertura';
    }
  }
  return errors;
}

/**
 * Convierte el draft a los `BusinessHoursInput` que espera el PUT del
 * backend: solo los días abiertos, en el mismo orden del draft, con las
 * horas ya en `"HH:MM"`.
 */
export function hoursInputFromDraft(rows: HoursRowDraft[]): BusinessHoursInput[] {
  return rows
    .filter((row) => row.open)
    .map((row) => ({
      dayOfWeek: row.dayOfWeek,
      openTime: toInputTime(row.openTime),
      closeTime: toInputTime(row.closeTime),
    }));
}
