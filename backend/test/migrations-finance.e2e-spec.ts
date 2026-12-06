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

  it('las filas que ya existían quedan en null, no en cero', async () => {
    const [row] = await dataSource.query(
      `select count(*)::int as con_cero from stock_movements where unit_cost_cents = 0`,
    );
    expect(row.con_cero).toBe(0);
  });
});
