import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { runDevSeed, DEV_SEED_NAMES } from '../src/database/seeds/dev-seed';

const ADMIN_EMAIL = 'dueño@pizzeria.com';

describe('Semilla de desarrollo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();
  });

  /**
   * Limpia todo lo que la semilla pudo haber creado, usando las mismas
   * claves naturales que `dev-seed.ts` exporta en `DEV_SEED_NAMES` — así
   * esta spec no contamina otras (ej. `zones.e2e-spec.ts` resolviendo el
   * mismo punto de prueba, o `store-admin.e2e-spec.ts` reemplazando
   * `business_hours`), sin tener que duplicar la lista de nombres a mano.
   */
  const cleanUpSeedData = async (): Promise<void> => {
    await dataSource.query(
      `delete from modifier_option_prices where modifier_option_id in (
         select mo.id from modifier_options mo
         join modifier_groups mg on mg.id = mo.modifier_group_id
         join products p on p.id = mg.product_id
         where p.name = any($1)
       )`,
      [DEV_SEED_NAMES.products],
    );
    await dataSource.query(
      `delete from modifier_options where modifier_group_id in (
         select mg.id from modifier_groups mg
         join products p on p.id = mg.product_id
         where p.name = any($1)
       )`,
      [DEV_SEED_NAMES.products],
    );
    await dataSource.query(
      `delete from modifier_groups where product_id in (
         select id from products where name = any($1)
       )`,
      [DEV_SEED_NAMES.products],
    );
    await dataSource.query(
      `delete from product_ingredients where product_id in (
         select id from products where name = any($1)
       )`,
      [DEV_SEED_NAMES.products],
    );
    await dataSource.query(
      `delete from product_sizes where product_id in (
         select id from products where name = any($1)
       )`,
      [DEV_SEED_NAMES.products],
    );
    await dataSource.query(`delete from products where name = any($1)`, [
      DEV_SEED_NAMES.products,
    ]);
    await dataSource.query(`delete from categories where name = any($1)`, [
      DEV_SEED_NAMES.categories,
    ]);
    await dataSource.query(
      `delete from crust_prices where crust_id in (
         select id from crusts where name = any($1)
       )`,
      [DEV_SEED_NAMES.crusts],
    );
    await dataSource.query(`delete from crusts where name = any($1)`, [
      DEV_SEED_NAMES.crusts,
    ]);
    await dataSource.query(`delete from ingredients where name = any($1)`, [
      DEV_SEED_NAMES.ingredients,
    ]);
    await dataSource.query(`delete from sizes where name = any($1)`, [
      DEV_SEED_NAMES.sizes,
    ]);
    await dataSource.query(`delete from delivery_zones where name = any($1)`, [
      DEV_SEED_NAMES.zones,
    ]);
    await dataSource.query(`delete from business_hours`);
    await dataSource.query(
      `delete from staff_allowed_emails where email = $1`,
      [ADMIN_EMAIL],
    );
  };

  beforeEach(cleanUpSeedData);
  afterAll(async () => {
    await cleanUpSeedData();
    await dataSource.destroy();
    await app.close();
  });

  it('la semilla deja un catálogo navegable y un admin habilitado', async () => {
    await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
    const catalogo = await request(server).get('/catalog');
    expect(catalogo.body.categories.length).toBeGreaterThanOrEqual(3);
    expect(
      catalogo.body.categories.flatMap((c: any) => c.products).length,
    ).toBeGreaterThanOrEqual(6);

    const zona = await request(server).get(
      '/zones/resolve?lat=-31.537&lng=-68.536',
    );
    expect(zona.status).toBe(200);

    const admin = await dataSource.query(
      `select role, active from staff_allowed_emails where email='dueño@pizzeria.com'`,
    );
    expect(admin[0]).toMatchObject({ role: 'admin', active: true });
  });

  it('la semilla es idempotente: correrla dos veces no duplica nada', async () => {
    await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
    await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
    const catalogo = await request(server).get('/catalog');
    const nombres = catalogo.body.categories
      .flatMap((c: any) => c.products)
      .map((p: any) => p.name);
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});
