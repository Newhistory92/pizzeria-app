import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

describe('Migración de marketing, stock y finanzas (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('crea las tablas de marketing, stock y finanzas', async () => {
    const names = (
      await dataSource.query(
        `select table_name from information_schema.tables where table_schema='public'`,
      )
    ).map((t: any) => t.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        'promotions',
        'coupons',
        'coupon_redemptions',
        'loyalty_stamp_events',
        'loyalty_rewards',
        'loyalty_redemptions',
        'stock_movements',
        'expenses',
      ]),
    );
  });

  it('las ventanas de promoción son time, para poder cruzar medianoche', async () => {
    const cols = await dataSource.query(
      `select column_name, data_type from information_schema.columns
       where table_name='promotions' and column_name in ('start_time','end_time')`,
    );
    expect(cols).toHaveLength(2);
    for (const c of cols) expect(c.data_type).toBe('time without time zone');
  });

  it('el dinero de cupones, premios y gastos también va en centavos enteros', async () => {
    const cols = await dataSource.query(
      `select table_name, column_name, data_type from information_schema.columns
       where table_schema='public' and column_name like '%_cents'
         and table_name in ('coupons','expenses','loyalty_rewards')`,
    );
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(c.data_type).toBe('integer');
  });
});
