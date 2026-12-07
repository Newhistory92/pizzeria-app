import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

describe('Migración de columnas de reportes financieros (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('payments tiene fee_cents y net_received_cents, nullables', async () => {
    const rows = await dataSource.query(
      `select column_name, data_type, is_nullable from information_schema.columns
       where table_name = 'payments' and column_name in ('fee_cents','net_received_cents')`,
    );
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ column_name: 'fee_cents', data_type: 'integer', is_nullable: 'YES' }),
      expect.objectContaining({ column_name: 'net_received_cents', data_type: 'integer', is_nullable: 'YES' }),
    ]));
  });

  it('stock_movements tiene unit_cost_cents, nullable', async () => {
    const [row] = await dataSource.query(
      `select data_type, is_nullable from information_schema.columns
       where table_name = 'stock_movements' and column_name = 'unit_cost_cents'`,
    );
    expect(row).toMatchObject({ data_type: 'integer', is_nullable: 'YES' });
  });

  it('las columnas nuevas no tienen default ni backfill, solo null', async () => {
    const rows = await dataSource.query(
      `select table_name, column_name, column_default, is_nullable from information_schema.columns
       where (table_name = 'payments' and column_name in ('fee_cents','net_received_cents'))
          or (table_name = 'stock_movements' and column_name = 'unit_cost_cents')`,
    );
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ table_name: 'payments', column_name: 'fee_cents', column_default: null, is_nullable: 'YES' }),
      expect.objectContaining({ table_name: 'payments', column_name: 'net_received_cents', column_default: null, is_nullable: 'YES' }),
      expect.objectContaining({ table_name: 'stock_movements', column_name: 'unit_cost_cents', column_default: null, is_nullable: 'YES' }),
    ]));
    expect(rows).toHaveLength(3);
  });
});
