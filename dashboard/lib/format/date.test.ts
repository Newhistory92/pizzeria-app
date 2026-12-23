import { describe, expect, it } from 'vitest';
import { formatHistoryDate } from './date';

describe('formatHistoryDate', () => {
  it('formatea un ISO como fecha + hora de pared local, es-AR', () => {
    const formatted = formatHistoryDate('2026-12-22T10:00:00.000Z');
    const expected = new Date('2026-12-22T10:00:00.000Z');
    const expectedText = `${expected.toLocaleDateString('es-AR')} ${expected.toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;

    expect(formatted).toBe(expectedText);
  });
});
