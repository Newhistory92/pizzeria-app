import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { runDevSeed, DevSeedResult } from '../src/database/seeds/dev-seed';

const ADMIN_EMAIL = 'dueño@pizzeria.com';

describe('Semilla de desarrollo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;

  // Ids reales devueltos por `runDevSeed` (ver `DevSeedResult`), nunca
  // vueltos a buscar por nombre: ver el comentario de `recordSeedResult`.
  const seededProductIds = new Set<string>();
  const seededCategoryIds = new Set<string>();
  const seededCrustIds = new Set<string>();
  const seededIngredientIds = new Set<string>();
  const seededZoneIds = new Set<string>();
  const seededBusinessHourIds = new Set<string>();

  /**
   * Acumula los ids que `runDevSeed` devuelve. Nunca se buscan ids por
   * nombre desde esta spec, para ninguna entidad: un `select ... where
   * name = any(...)` corre el riesgo de capturar la fila de OTRA spec que
   * use el mismo nombre literal para su propio fixture efímero (ver el
   * comentario de `SIZES`/`PRODUCTS` en `dev-seed.ts`, donde además se
   * eligieron nombres que no coinciden con los que usan
   * `catalog-public.e2e-spec.ts`/`catalog-admin.e2e-spec.ts`), y bajo `npm
   * test` sin `--runInBand` (workers concurrentes) el `delete ... where id
   * = any(...)` de `cleanUpSeededIds` podría entonces borrar esa fila
   * ajena de abajo suyo. Usar los ids que la propia llamada a `runDevSeed`
   * devuelve evita esa consulta por nombre por completo, sin depender de
   * que los nombres de los datos nunca choquen con los de otra spec.
   *
   * `sizes` nunca se agrega acá ni se borra: son datos de referencia
   * compartidos (ninguna otra spec cuenta filas totales de esa tabla), y
   * dejarlos no afecta a nadie — ver `DevSeedResult.sizeIds` si se
   * necesitaran para otra cosa.
   */
  const recordSeedResult = (result: DevSeedResult): void => {
    result.productIds.forEach((id) => seededProductIds.add(id));
    result.categoryIds.forEach((id) => seededCategoryIds.add(id));
    result.crustIds.forEach((id) => seededCrustIds.add(id));
    result.ingredientIds.forEach((id) => seededIngredientIds.add(id));
    result.zoneIds.forEach((id) => seededZoneIds.add(id));
    result.businessHourIds.forEach((id) => seededBusinessHourIds.add(id));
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
    const result = await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
    recordSeedResult(result);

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
    recordSeedResult(await runDevSeed({ adminEmail: 'dueño@pizzeria.com' }));
    recordSeedResult(await runDevSeed({ adminEmail: 'dueño@pizzeria.com' }));

    const catalogo = await request(server).get('/catalog');
    const nombres = catalogo.body.categories
      .flatMap((c: any) => c.products)
      .map((p: any) => p.name);
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});
