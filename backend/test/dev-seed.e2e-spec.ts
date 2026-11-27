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

  // Ids reales capturados después de cada `runDevSeed`, nunca nombres: ver
  // `captureSeededIds`/`cleanUpSeededIds` más abajo.
  const seededProductIds = new Set<string>();
  const seededCategoryIds = new Set<string>();
  const seededCrustIds = new Set<string>();
  const seededIngredientIds = new Set<string>();
  const seededZoneIds = new Set<string>();
  const seededBusinessHourIds = new Set<string>();

  /**
   * Captura los ids reales que la corrida de `runDevSeed` acaba de
   * escribir, para poder limpiarlos después *por id*, nunca por nombre
   * contra la tabla entera.
   *
   * Esto importa en particular para `sizes`: la semilla usa nombres
   * literales ('Grande', 'Chica', ...) que `catalog-public.e2e-spec.ts`
   * también usa para sus propios fixtures efímeros (inserta una fila nueva
   * sin buscar una existente). Un `delete from sizes where name = any(...)`
   * podría alcanzar la fila de esa otra spec si corre en paralelo (`npm
   * test` sin `--runInBand` usa workers concurrentes) y romper su FK hacia
   * `product_sizes`. Por eso esta spec no borra `sizes` en absoluto: son
   * datos de referencia compartidos (cualquier corrida futura de la
   * semilla los reutiliza por nombre vía `upsertSize`), y dejarlos no
   * afecta a ninguna otra spec — ninguna cuenta filas totales de `sizes`.
   *
   * Tampoco se borran `product_sizes`, `product_ingredients`,
   * `modifier_groups`, `modifier_options`, `modifier_option_prices` ni
   * `crust_prices` de forma explícita: todas tienen `ON DELETE CASCADE`
   * hacia `products`/`crusts` en las migraciones de Task 7, así que borrar
   * el padre por id alcanza.
   */
  const captureSeededIds = async (): Promise<void> => {
    const products: Array<{ id: string }> = await dataSource.query(
      `select id from products where name = any($1)`,
      [DEV_SEED_NAMES.products],
    );
    products.forEach((row) => seededProductIds.add(row.id));

    const categories: Array<{ id: string }> = await dataSource.query(
      `select id from categories where name = any($1)`,
      [DEV_SEED_NAMES.categories],
    );
    categories.forEach((row) => seededCategoryIds.add(row.id));

    const crusts: Array<{ id: string }> = await dataSource.query(
      `select id from crusts where name = any($1)`,
      [DEV_SEED_NAMES.crusts],
    );
    crusts.forEach((row) => seededCrustIds.add(row.id));

    const ingredients: Array<{ id: string }> = await dataSource.query(
      `select id from ingredients where name = any($1)`,
      [DEV_SEED_NAMES.ingredients],
    );
    ingredients.forEach((row) => seededIngredientIds.add(row.id));

    const zones: Array<{ id: string }> = await dataSource.query(
      `select id from delivery_zones where name = any($1)`,
      [DEV_SEED_NAMES.zones],
    );
    zones.forEach((row) => seededZoneIds.add(row.id));

    // `business_hours` no tiene nombre para buscar por clave natural. Como
    // `runDevSeed` acaba de hacer `ON CONFLICT (day_of_week) DO UPDATE`
    // para los 7 días (0 a 6, ver `CHK_business_hours_day_of_week_range`),
    // las filas que existen en la tabla EN ESTE INSTANTE son, por
    // construcción, las que nuestra propia corrida acaba de escribir —
    // capturamos sus ids ahora y borramos por esos ids ids más tarde
    // (nunca con un `delete from business_hours` sin `where`): si otra
    // spec (`store-admin`/`store-status`) reemplaza una de estas filas por
    // una suya entre esta captura y la limpieza, el id cambia (nunca se
    // reusa un id de Postgres) y el `delete ... where id = any(...)` de
    // `cleanUpSeededIds` simplemente no la toca.
    const hours: Array<{ id: string }> = await dataSource.query(
      `select id from business_hours where day_of_week between 0 and 6`,
    );
    hours.forEach((row) => seededBusinessHourIds.add(row.id));
  };

  const cleanUpSeededIds = async (): Promise<void> => {
    if (seededProductIds.size > 0) {
      // Cascada: `product_sizes`, `product_ingredients`, `modifier_groups`
      // (y desde ahí `modifier_options`/`modifier_option_prices`) tienen
      // `ON DELETE CASCADE` hacia `products` (migración de Task 7).
      await dataSource.query(`delete from products where id = any($1)`, [
        Array.from(seededProductIds),
      ]);
      seededProductIds.clear();
    }
    if (seededCategoryIds.size > 0) {
      await dataSource.query(`delete from categories where id = any($1)`, [
        Array.from(seededCategoryIds),
      ]);
      seededCategoryIds.clear();
    }
    if (seededCrustIds.size > 0) {
      // Cascada: `crust_prices` tiene `ON DELETE CASCADE` hacia `crusts`.
      await dataSource.query(`delete from crusts where id = any($1)`, [
        Array.from(seededCrustIds),
      ]);
      seededCrustIds.clear();
    }
    if (seededIngredientIds.size > 0) {
      await dataSource.query(`delete from ingredients where id = any($1)`, [
        Array.from(seededIngredientIds),
      ]);
      seededIngredientIds.clear();
    }
    if (seededZoneIds.size > 0) {
      await dataSource.query(`delete from delivery_zones where id = any($1)`, [
        Array.from(seededZoneIds),
      ]);
      seededZoneIds.clear();
    }
    if (seededBusinessHourIds.size > 0) {
      await dataSource.query(
        `delete from business_hours where id = any($1)`,
        [Array.from(seededBusinessHourIds)],
      );
      seededBusinessHourIds.clear();
    }
    // Email distintivo de este archivo: sin riesgo de colisión con otras specs.
    await dataSource.query(
      `delete from staff_allowed_emails where email = $1`,
      [ADMIN_EMAIL],
    );
  };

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

  afterEach(cleanUpSeededIds);
  afterAll(async () => {
    await cleanUpSeededIds();
    await dataSource.destroy();
    await app.close();
  });

  it('la semilla deja un catálogo navegable y un admin habilitado', async () => {
    await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
    await captureSeededIds();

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
    await captureSeededIds();

    const catalogo = await request(server).get('/catalog');
    const nombres = catalogo.body.categories
      .flatMap((c: any) => c.products)
      .map((p: any) => p.name);
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});
