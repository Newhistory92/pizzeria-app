import { describe, expect, it } from 'vitest';
import { formatRelativeMinutes } from './time';

/** Construye un Date de hoy a partir de "HH:mm" o "HH:mm:ss". */
function at(time: string): Date {
  const [hours, minutes, seconds = '0'] = time.split(':');
  const date = new Date(2026, 11, 14, 0, 0, 0, 0);
  date.setHours(Number(hours), Number(minutes), Number(seconds), 0);
  return date;
}

describe('formatRelativeMinutes', () => {
  it('dice "recién" abajo de un minuto', () => {
    expect(formatRelativeMinutes(at('20:00:30'), at('20:01:00'))).toBe('recién');
  });

  it('cuenta los minutos', () => {
    expect(formatRelativeMinutes(at('19:52'), at('20:00'))).toBe("hace 8'");
  });

  it('pasa a horas arriba de 90 minutos', () => {
    expect(formatRelativeMinutes(at('18:00'), at('20:00'))).toBe('hace 2 h');
  });
});
