import {
  currentBusinessDate,
  resolveWindow,
  previousWindow,
  isIsoDate,
} from '../src/modules/finance/business-day';

const TZ = 'America/Argentina/Buenos_Aires';

describe('business-day', () => {
  // Review Focus 4
  it.each([
    ['05:59 local pertenece al día anterior', '2026-12-06T08:59:00Z', '2026-12-05'],
    ['06:01 local pertenece al día en curso', '2026-12-06T09:01:00Z', '2026-12-06'],
  ])('%s', (_caso, iso, esperado) => {
    expect(currentBusinessDate(new Date(iso), TZ, 6)).toBe(esperado);
  });

  it('la semana es ISO: arranca lunes y termina domingo', () => {
    expect(resolveWindow('weekly', '2026-12-06')).toEqual(
      { kind: 'weekly', from: '2026-11-30', to: '2026-12-06' });
  });

  it('el mes es el mes calendario completo', () => {
    expect(resolveWindow('monthly', '2026-12-06')).toEqual(
      { kind: 'monthly', from: '2026-12-01', to: '2026-12-31' });
  });

  it('el día es un solo día comercial', () => {
    expect(resolveWindow('daily', '2026-12-06')).toEqual(
      { kind: 'daily', from: '2026-12-06', to: '2026-12-06' });
  });

  // Review Focus 5
  it.each([
    ['la semana anterior cruza el año', { kind: 'weekly', from: '2026-12-28', to: '2027-01-03' },
      { kind: 'weekly', from: '2026-12-21', to: '2026-12-27' }],
    ['el mes anterior cruza el año', { kind: 'monthly', from: '2027-01-01', to: '2027-01-31' },
      { kind: 'monthly', from: '2026-12-01', to: '2026-12-31' }],
    ['el mes anterior respeta febrero', { kind: 'monthly', from: '2027-03-01', to: '2027-03-31' },
      { kind: 'monthly', from: '2027-02-01', to: '2027-02-28' }],
    ['febrero bisiesto', { kind: 'monthly', from: '2028-03-01', to: '2028-03-31' },
      { kind: 'monthly', from: '2028-02-01', to: '2028-02-29' }],
    ['el día anterior cruza el mes', { kind: 'daily', from: '2027-03-01', to: '2027-03-01' },
      { kind: 'daily', from: '2027-02-28', to: '2027-02-28' }],
  ] as const)('%s', (_caso, actual, esperado) => {
    expect(previousWindow(actual)).toEqual(esperado);
  });

  it.each(['2026-13-45', '2026-02-30', 'abc', '2026-12-6', '', '2026-12-06T00:00:00Z'])(
    'isIsoDate rechaza %p', (raw) => expect(isIsoDate(raw)).toBe(false));

  it('isIsoDate acepta una fecha válida', () =>
    expect(isIsoDate('2026-12-06')).toBe(true));
});
