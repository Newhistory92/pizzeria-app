import 'dotenv/config';
import { dataSource } from '../src/database/data-source';

describe('Migración de identidad y configuración del local (e2e)', () => {
  beforeAll(async () => {
    await dataSource.initialize();
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  afterEach(async () => {
    // Limpia lo que insertan los tests de unicidad case-insensitive para que
    // la suite se pueda correr repetidamente contra la misma base.
    await dataSource.query(
      `delete from users where google_id in ('g-test-1', 'g-test-2')`,
    );
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike 'staff-test@pizzeria.com'`,
    );
  });

  it('la migración crea las tablas de identidad y configuración', async () => {
    const tables = await dataSource.query(
      `select table_name from information_schema.tables where table_schema='public'`,
    );
    const names = tables.map((t: any) => t.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        'users',
        'staff_allowed_emails',
        'device_tokens',
        'store_settings',
        'business_hours',
      ]),
    );
  });

  it('store_settings arranca con una única fila sembrada', async () => {
    const rows = await dataSource.query('select * from store_settings');
    expect(rows).toHaveLength(1);
    expect(rows[0].accepting_orders).toBe(true);
    expect(rows[0].min_order_amount_cents).toBe(0);
    expect(rows[0].report_day_cutoff_hour).toBe(6);
    expect(rows[0].timezone).toBe('America/Argentina/Buenos_Aires');
  });

  it('la unicidad de email en users es case-insensitive', async () => {
    await dataSource.query(
      `insert into users (role, email, google_id, name) values ('customer', 'Ana@Gmail.com', 'g-test-1', 'Ana')`,
    );

    const found = await dataSource.query(
      `select * from users where email = 'ANA@gmail.com'`,
    );
    expect(found).toHaveLength(1);
    expect(found[0].google_id).toBe('g-test-1');

    await expect(
      dataSource.query(
        `insert into users (role, email, google_id, name) values ('customer', 'ANA@GMAIL.COM', 'g-test-2', 'Ana duplicada')`,
      ),
    ).rejects.toThrow();
  });

  it('la unicidad de email en staff_allowed_emails es case-insensitive', async () => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role) values ('Staff-Test@Pizzeria.com', 'staff')`,
    );

    const found = await dataSource.query(
      `select * from staff_allowed_emails where email = 'STAFF-TEST@pizzeria.com'`,
    );
    expect(found).toHaveLength(1);

    await expect(
      dataSource.query(
        `insert into staff_allowed_emails (email, role) values ('STAFF-TEST@PIZZERIA.COM', 'admin')`,
      ),
    ).rejects.toThrow();
  });
});
