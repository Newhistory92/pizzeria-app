import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

describe('Migración de pedidos y pagos (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('la migración crea las tablas de pedidos y pagos', async () => {
    const names = (
      await dataSource.query(
        `select table_name from information_schema.tables where table_schema='public'`,
      )
    ).map((t: any) => t.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        'orders',
        'order_items',
        'order_item_halves',
        'order_item_modifiers',
        'order_status_history',
        'payments',
        'payment_events',
        'refunds',
      ]),
    );
  });

  it('todas las columnas de dinero son enteros en centavos', async () => {
    const cols = await dataSource.query(
      `select table_name, column_name, data_type from information_schema.columns
       where table_schema='public' and column_name like '%_cents'`,
    );
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(c.data_type).toBe('integer');
  });

  it('order_status tiene los nueve estados del plan', async () => {
    const labels = (
      await dataSource.query(
        `select unnest(enum_range(null::order_status))::text as label`,
      )
    ).map((r: any) => r.label);
    expect(labels.sort()).toEqual([
      'accepted',
      'cancelled',
      'delivered',
      'expired',
      'on_the_way',
      'pending_acceptance',
      'pending_payment',
      'ready',
      'rejected',
    ]);
  });

  it('orders.idempotency_key y refunds.idempotency_key son únicos', async () => {
    const idx = await dataSource.query(
      `select indexdef from pg_indexes where tablename in ('orders','refunds')`,
    );
    const defs = idx.map((i: any) => i.indexdef).join('\n');
    expect(defs).toMatch(/UNIQUE.*orders.*idempotency_key/is);
    expect(defs).toMatch(/UNIQUE.*refunds.*idempotency_key/is);
  });

  it('un modificador cuelga de una mitad, no del ítem', async () => {
    const cols = (
      await dataSource.query(
        `select column_name from information_schema.columns
         where table_name='order_item_modifiers'`,
      )
    ).map((c: any) => c.column_name);
    expect(cols).toContain('order_item_half_id');
    expect(cols).toContain('kind');
    expect(cols).not.toContain('order_item_id');
  });
});
