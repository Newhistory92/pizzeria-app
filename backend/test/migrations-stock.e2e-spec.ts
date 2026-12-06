import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

describe('Migración de consumo congelado por pedido (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  it('order_ingredient_consumptions tiene las columnas y tipos esperados', async () => {
    const rows = await dataSource.query(
      `select column_name, data_type, is_nullable, numeric_precision, numeric_scale
       from information_schema.columns
       where table_name = 'order_ingredient_consumptions' order by column_name`,
    );
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ column_name: 'quantity', data_type: 'numeric', numeric_precision: 10, numeric_scale: 3, is_nullable: 'NO' }),
      expect.objectContaining({ column_name: 'order_id', data_type: 'uuid', is_nullable: 'NO' }),
      expect.objectContaining({ column_name: 'ingredient_id', data_type: 'uuid', is_nullable: 'NO' }),
    ]));
  });

  it('un mismo insumo no puede repetirse en el mismo pedido', async () => {
    const [row] = await dataSource.query(
      `select constraint_name from information_schema.table_constraints
       where table_name = 'order_ingredient_consumptions' and constraint_type = 'UNIQUE'`,
    );
    expect(row).toBeDefined();
  });

  it('borrar el pedido se lleva su consumo, y un insumo en uso no se puede borrar', async () => {
    const reglas = await dataSource.query(
      `select rc.delete_rule, kcu.column_name
       from information_schema.referential_constraints rc
       join information_schema.key_column_usage kcu on kcu.constraint_name = rc.constraint_name
       where kcu.table_name = 'order_ingredient_consumptions'`,
    );
    expect(reglas).toEqual(expect.arrayContaining([
      expect.objectContaining({ column_name: 'order_id', delete_rule: 'CASCADE' }),
      expect.objectContaining({ column_name: 'ingredient_id', delete_rule: 'RESTRICT' }),
    ]));
  });
});
