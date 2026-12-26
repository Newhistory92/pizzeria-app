/**
 * Período y formato del dashboard de marketing: traduce la elección de la UI
 * a un período del backend, resuelve la fecha de referencia del reporte y
 * arma la etiqueta de consumo de cupones.
 *
 * Puro: sin librerías de fechas. La aritmética sobre `YYYY-MM-DD` es en UTC
 * con `Date.UTC`, igual que `backend/src/modules/finance/business-day.ts`.
 */

import type { PeriodChoice, ReportPeriod } from './types';

/** Mapea la elección de la UI al período del backend. */
export function periodKindFor(choice: PeriodChoice): ReportPeriod {
  switch (choice) {
    case 'ayer':
      return 'daily';
    case 'semana':
      return 'weekly';
    case 'mes':
      return 'monthly';
  }
}

/**
 * Fecha de referencia del reporte. Para `ayer` es el día comercial anterior
 * a `currentBusinessDate`; para `semana` y `mes` es el día comercial en curso
 * (el backend ya resuelve la ventana completa a partir de esa fecha).
 */
export function reportDateFor(
  choice: PeriodChoice,
  currentBusinessDate: string,
): string {
  if (choice !== 'ayer') return currentBusinessDate;

  const [year, month, day] = currentBusinessDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() - 1);
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Etiqueta de consumo de un cupón: `'87 de 100'` si tiene límite total; si
 * no tiene límite, sólo el consumido, sin inventar denominador.
 */
export function usageLabel(used: number, limit: number | null): string {
  return limit === null ? String(used) : `${used} de ${limit}`;
}
