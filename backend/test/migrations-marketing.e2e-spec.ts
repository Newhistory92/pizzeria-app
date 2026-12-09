import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

describe('Migración de esquema de marketing (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('agrega free_delivery a los dos enums de descuento', async () => {
    const rows = await dataSource.query(
      `select t.typname, e.enumlabel
         from pg_type t join pg_enum e on e.enumtypid = t.oid
        where t.typname in ('promotion_discount_type','coupon_discount_type')
          and e.enumlabel = 'free_delivery'`,
    );
    expect(rows).toHaveLength(2);
  });

  it('crea order_discounts con el enum de origen', async () => {
    const cols = await dataSource.query(
      `select column_name, is_nullable from information_schema.columns
        where table_name = 'order_discounts'`,
    );
    expect(cols.map((c: { column_name: string }) => c.column_name).sort()).toEqual(
      ['amount_cents', 'created_at', 'id', 'label_snapshot', 'order_id', 'origin', 'source_id'],
    );
    expect(
      cols.find((c: { column_name: string }) => c.column_name === 'source_id').is_nullable,
    ).toBe('YES');
    expect(
      cols.find((c: { column_name: string }) => c.column_name === 'label_snapshot').is_nullable,
    ).toBe('NO');

    const [enumType] = await dataSource.query(
      `select data_type, udt_name from information_schema.columns
        where table_name = 'order_discounts' and column_name = 'origin'`,
    );
    expect(enumType.udt_name).toBe('discount_origin');

    const idx = await dataSource.query(
      `select indexname from pg_indexes where tablename = 'order_discounts'`,
    );
    expect(idx.map((i: { indexname: string }) => i.indexname)).toContain('IDX_order_discounts_order');
  });

  it('agrega las columnas nullable de liberación y de snapshot', async () => {
    const rows = await dataSource.query(
      `select table_name, column_name, is_nullable from information_schema.columns
        where (table_name = 'coupon_redemptions' and column_name = 'released_at')
           or (table_name = 'loyalty_redemptions' and column_name = 'released_at')
           or (table_name = 'order_items' and column_name = 'combo_name_snapshot')`,
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.is_nullable).toBe('YES');
    }
  });

  it('agrega el premio concreto a loyalty_rewards', async () => {
    const rows = await dataSource.query(
      `select column_name, is_nullable from information_schema.columns
        where table_name = 'loyalty_rewards'
          and column_name in ('product_id', 'size_id', 'crust_id')`,
    );
    expect(rows.map((r: { column_name: string }) => r.column_name).sort()).toEqual(['crust_id', 'product_id', 'size_id']);
    for (const row of rows) {
      expect(row.is_nullable).toBe('YES');
    }
  });

  it('hace combo_items.crust_id NOT NULL y mueve el índice único', async () => {
    const [crust] = await dataSource.query(
      `select is_nullable from information_schema.columns
        where table_name = 'combo_items' and column_name = 'crust_id'`,
    );
    expect(crust.is_nullable).toBe('NO');
    const idx = await dataSource.query(
      `select indexname from pg_indexes where tablename = 'combo_items'`,
    );
    expect(idx.map((i: { indexname: string }) => i.indexname)).toContain('UQ_combo_items_combo_product_size_crust');
    expect(idx.map((i: { indexname: string }) => i.indexname)).not.toContain('UQ_combo_items_combo_product_size');
  });
});
