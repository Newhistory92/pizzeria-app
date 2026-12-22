import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

async function tableNames(): Promise<string[]> {
  const tables = await dataSource.query(
    `select table_name from information_schema.tables where table_schema='public'`,
  );
  return tables.map((t: any) => t.table_name);
}

async function columnInfo(
  table: string,
  column: string,
): Promise<{ is_nullable: string; data_type: string }> {
  const rows = await dataSource.query(
    `select is_nullable, data_type from information_schema.columns
     where table_schema='public' and table_name=$1 and column_name=$2`,
    [table, column],
  );
  return rows[0];
}

describe('Migración de catálogo (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('la migración crea todas las tablas de catálogo', async () => {
    const names = await tableNames();
    expect(names).toEqual(
      expect.arrayContaining([
        'categories',
        'products',
        'sizes',
        'product_sizes',
        'crusts',
        'crust_prices',
        'ingredients',
        'product_ingredients',
        'modifier_groups',
        'modifier_options',
        'modifier_option_prices',
        'option_rules',
        'combos',
        'combo_items',
      ]),
    );
  });

  it('todas las columnas de dinero son enteros en centavos', async () => {
    const cols = await dataSource.query(`
      select table_name, column_name, data_type from information_schema.columns
      where table_schema='public' and column_name like '%_cents'`);
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(c.data_type).toBe('integer');
  });

  it('product_ingredients admite size_id nulo para recetas que aplican a todo tamaño', async () => {
    const col = await columnInfo('product_ingredients', 'size_id');
    expect(col.is_nullable).toBe('YES');
  });

  it('product_ingredients tiene visible_to_customer, no nulo y por default true', async () => {
    const info = await columnInfo('product_ingredients', 'visible_to_customer');
    expect(info.is_nullable).toBe('NO');
    expect(info.data_type).toBe('boolean');
    const [row] = await dataSource.query(
      `select column_default from information_schema.columns
       where table_schema='public' and table_name='product_ingredients'
         and column_name='visible_to_customer'`,
    );
    expect(row.column_default).toBe('true');
  });
});
