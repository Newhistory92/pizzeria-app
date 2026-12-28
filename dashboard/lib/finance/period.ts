/**
 * Lógica de período de Finanzas — pura, sin React ni llamadas a red.
 * Acá viven los cuatro puntos más delicados del Review Focus del feature:
 * el cálculo de "ayer" a partir del día comercial del servidor (nunca de
 * `new Date()`), qué significa que un período esté "en curso" (parcial),
 * la variación honesta contra un período anterior (incluido el caso en
 * cero y el de un margen negativo), y el conteo de días sin gastos.
 */
import type { BusinessDayWindow, FinanceSeriesDay, ReportPeriod } from './types';

export type PeriodChoice = 'ayer' | 'semana' | 'mes';

const PERIOD_KIND: Record<PeriodChoice, ReportPeriod> = {
  ayer: 'daily',
  semana: 'weekly',
  mes: 'monthly',
};

/**
 * El `date` que hay que mandarle al backend, derivado del día comercial DEL
 * SERVIDOR (`currentBusinessDate`, un string `YYYY-MM-DD`), nunca del reloj
 * del navegador.
 *
 * - `'ayer'`: resta exactamente un día calendario a `currentBusinessDate`
 *   usando aritmética UTC (`Date.UTC`), para no sufrir corrimientos de huso
 *   horario al cruzar un fin de mes o de año.
 * - `'semana'` / `'mes'`: devuelve `currentBusinessDate` sin tocar — el
 *   backend (`resolveWindow`) es quien resuelve la ventana de la semana o
 *   el mes que contiene ese día.
 */
export function reportDateFor(choice: PeriodChoice, currentBusinessDate: string): string {
  if (choice !== 'ayer') {
    return currentBusinessDate;
  }

  const [year, month, day] = currentBusinessDate.split('-').map(Number);
  const yesterdayMs = Date.UTC(year, month - 1, day) - 24 * 60 * 60 * 1000;
  return new Date(yesterdayMs).toISOString().slice(0, 10);
}

/** El `ReportPeriod` que el backend espera para cada elección del selector. */
export function periodKindFor(choice: PeriodChoice): ReportPeriod {
  return PERIOD_KIND[choice];
}

/**
 * Un período en curso (semana/mes corrientes) es incompleto: todavía está
 * acumulando días, así que su comparación contra el período anterior no es
 * pareja y su margen es, por definición, provisional.
 *
 * "En curso" se detecta porque hoy (`currentBusinessDate`) cae DENTRO de la
 * ventana que devolvió el backend (`period.from <= hoy <= period.to`) — el
 * backend siempre manda la ventana COMPLETA de la semana/mes (lunes a
 * domingo, día 1 al último día), nunca cortada en el día de hoy, así que
 * comparar sólo `period.to === currentBusinessDate` (la versión vieja de
 * este chequeo) sólo daba `true` los domingos o el último día del mes:
 * cualquier otro día de una semana/mes en curso quedaba marcado como si ya
 * hubiera cerrado. Una ventana cuyo `to` quedó estrictamente antes de hoy ya
 * cerró y no es parcial, sea cual sea su `kind`. `'ayer'` es siempre un
 * único día ya completo, así que nunca es parcial.
 */
export function isPartialPeriod(
  choice: PeriodChoice,
  period: BusinessDayWindow,
  currentBusinessDate: string,
): boolean {
  if (choice === 'ayer') {
    return false;
  }

  return period.from <= currentBusinessDate && currentBusinessDate <= period.to;
}

/**
 * `null` cuando no se puede calcular una variación honesta (período
 * anterior en cero — no hay un porcentaje sensato contra cero).
 *
 * `direction` es una comparación numérica pura entre los dos valores, no un
 * juicio sobre si el cambio es "bueno" o "malo" para el negocio: un margen
 * que pasa de -50.000 a -10.000 es `'up'` porque -10.000 > -50.000, aunque
 * las dos cifras sean pérdidas.
 */
export function variation(
  currentCents: number,
  previousCents: number,
): { pct: number; direction: 'up' | 'down' } | null {
  if (previousCents === 0) {
    return null;
  }

  const pct = ((currentCents - previousCents) / Math.abs(previousCents)) * 100;
  const direction = currentCents > previousCents ? 'up' : 'down';
  return { pct, direction };
}

/**
 * Días SIN ningún gasto cargado, pero sólo los que caen dentro de
 * `[from, to]` (el rango del PERÍODO que se está mirando, no la ventana del
 * gráfico) — un conteo simple e independiente de si el período está en
 * curso o no (eso lo decide `isPartialPeriod`).
 *
 * `days` viene de la serie que alimenta a `TrendChart` (14/28/90 días según
 * el selector), que casi siempre es MÁS ANCHA que el período — contar todos
 * sus días de corrido incluiría días fuera del período (y, peor, "hoy",
 * que casi nunca tiene gastos cargados a esta hora) y dejaría el aviso de
 * "provisional" prendido todo el tiempo. `from`/`to` son `YYYY-MM-DD`:
 * comparables lexicográficamente sin parsear fechas, igual que el resto de
 * este archivo. Si hace falta acotar `to` contra el día comercial de hoy
 * (un período en curso puede traer un `to` futuro), eso es responsabilidad
 * de quien llama — ver `summary-tab.tsx`.
 */
export function daysWithoutExpenses(days: FinanceSeriesDay[], from: string, to: string): number {
  return days.filter((day) => day.date >= from && day.date <= to && day.tieneGastos === false).length;
}
