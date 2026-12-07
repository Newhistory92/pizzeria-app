/**
 * El día comercial de la pizzería no corta a medianoche: corta a una hora
 * local configurable (`cutoffHour`, 6 por defecto) porque un pedido de la
 * madrugada pertenece lógicamente al día anterior. Las ventanas de reporte
 * (diaria/semanal/mensual) se construyen sobre ese día ya desplazado.
 *
 * Sin dependencias de manipulación de fechas: la resolución de zona horaria
 * usa `Intl.DateTimeFormat`/`timeZone` (lo único que necesita conocer la
 * zona); el resto es aritmética pura sobre partes `YYYY-MM-DD` con
 * `Date.UTC`, sin zonas ni horario de verano.
 */

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';

export interface BusinessDayWindow {
  kind: ReportPeriod;
  from: string; // 'YYYY-MM-DD', inclusive
  to: string; // 'YYYY-MM-DD', inclusive
}

interface DateParts {
  year: number;
  month: number; // 1-12
  day: number;
}

function parseIsoDate(iso: string): DateParts {
  const [year, month, day] = iso.split('-').map(Number);
  return { year, month, day };
}

function toIsoDate({ year, month, day }: DateParts): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function utcDateFromParts({ year, month, day }: DateParts): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function partsFromUtcDate(date: Date): DateParts {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function shiftDays(iso: string, days: number): string {
  const date = utcDateFromParts(parseIsoDate(iso));
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(partsFromUtcDate(date));
}

/** 1 (lunes) .. 7 (domingo), como ISO 8601. */
function isoWeekday(iso: string): number {
  const weekday = utcDateFromParts(parseIsoDate(iso)).getUTCDay(); // 0=domingo..6=sábado
  return weekday === 0 ? 7 : weekday;
}

function lastDayOfMonth(year: number, month: number): number {
  // Día 0 del mes siguiente == último día de este mes.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Resuelve el día comercial local para `now`: si la hora local (en
 * `timezone`) es anterior a `cutoffHour`, el día comercial es el día
 * calendario anterior; si no, es el día en curso.
 */
export function currentBusinessDate(
  now: Date,
  timezone: string,
  cutoffHour: number,
): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const lookup: Record<string, string> = {};
  for (const part of formatter.formatToParts(now)) {
    lookup[part.type] = part.value;
  }

  const year = Number(lookup.year);
  const month = Number(lookup.month);
  const day = Number(lookup.day);
  // Algunas implementaciones de ICU representan la medianoche como "24"
  // en vez de "00" cuando se pide hour12: false.
  const hour = Number(lookup.hour) % 24;

  const localDate = toIsoDate({ year, month, day });
  return hour < cutoffHour ? shiftDays(localDate, -1) : localDate;
}

/** Construye la ventana del período que contiene a `businessDate`. */
export function resolveWindow(
  kind: ReportPeriod,
  businessDate: string,
): BusinessDayWindow {
  if (kind === 'daily') {
    return { kind, from: businessDate, to: businessDate };
  }

  if (kind === 'weekly') {
    const weekday = isoWeekday(businessDate); // 1 (lunes) .. 7 (domingo)
    return {
      kind,
      from: shiftDays(businessDate, -(weekday - 1)),
      to: shiftDays(businessDate, 7 - weekday),
    };
  }

  const { year, month } = parseIsoDate(businessDate);
  return {
    kind,
    from: toIsoDate({ year, month, day: 1 }),
    to: toIsoDate({ year, month, day: lastDayOfMonth(year, month) }),
  };
}

/**
 * La ventana inmediatamente anterior, desplazada según `kind`: un día
 * comercial, una semana ISO o un mes calendario — nunca restando una
 * cantidad fija de días, que rompe en los bordes de mes/año.
 */
export function previousWindow(window: BusinessDayWindow): BusinessDayWindow {
  const { kind, from, to } = window;

  if (kind === 'daily') {
    return { kind, from: shiftDays(from, -1), to: shiftDays(to, -1) };
  }

  if (kind === 'weekly') {
    // Una semana ISO tiene siempre 7 días: desplazar ambos extremos 7 días
    // atrás es "una semana ISO atrás", no un recorte de tamaño fijo.
    return { kind, from: shiftDays(from, -7), to: shiftDays(to, -7) };
  }

  const { year, month } = parseIsoDate(from);
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  return {
    kind,
    from: toIsoDate({ year: prevYear, month: prevMonth, day: 1 }),
    to: toIsoDate({
      year: prevYear,
      month: prevMonth,
      day: lastDayOfMonth(prevYear, prevMonth),
    }),
  };
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `true` si `raw` tiene el formato estricto `YYYY-MM-DD` y nombra una fecha
 * que existe en el calendario. No valida ningún significado de negocio:
 * la reutilizan tanto una fecha de reporte como una fecha de gasto.
 */
export function isIsoDate(raw: string): boolean {
  const match = ISO_DATE_RE.exec(raw);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const date = utcDateFromParts({ year, month, day });
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
