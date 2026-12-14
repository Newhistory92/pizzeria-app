const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_THRESHOLD_MINUTES = 90;

/**
 * Formatea el tiempo transcurrido entre `from` y `now` como texto relativo,
 * en español: "recién" bajo un minuto, "hace N'" en minutos, y "hace N h" a
 * partir de 90 minutos.
 */
export function formatRelativeMinutes(from: Date, now: Date): string {
  const elapsedMs = Math.max(0, now.getTime() - from.getTime());
  const minutes = Math.floor(elapsedMs / MS_PER_MINUTE);

  if (minutes < 1) {
    return 'recién';
  }

  if (minutes > HOURS_THRESHOLD_MINUTES) {
    const hours = Math.round(minutes / MINUTES_PER_HOUR);
    return `hace ${hours} h`;
  }

  return `hace ${minutes}'`;
}
