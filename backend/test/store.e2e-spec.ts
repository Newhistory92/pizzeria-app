import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { DateTime } from 'luxon';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StoreHoursService } from '../src/modules/store/store-hours.service';
import { runDevSeed, DevSeedResult } from '../src/database/seeds/dev-seed';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * `store-admin` (ABM de configuración/horarios), `store-status` (el
 * endpoint público que los lee) y la semilla de desarrollo comparten las
 * filas singleton de `store_settings`/`business_hours` — es un solo
 * local, no hay forma de aislarlas por id como con categorías o
 * productos. `business_hours` además tiene `UNIQUE (day_of_week)` y la
 * semilla puebla los 7 días (ver `BUSINESS_HOURS` en `dev-seed.ts`), así
 * que no existe ningún día "libre" para que el describe de "Horarios" use
 * sin riesgo de choque. Los tres van en el mismo archivo (un solo test
 * suite de Jest, nunca dos workers concurrentes) para que ni el `PUT
 * /admin/business-hours` (que por diseño reemplaza la tabla entera) ni el
 * upsert de la semilla le pisen el fixture a los otros mientras corren en
 * paralelo bajo `npm test` sin `--runInBand`.
 */

describe('Configuración del local para admin (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  /** Header `Authorization: Bearer <token>` para supertest. */
  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /**
   * Firma un JWT exactamente como `AuthService.issueAccessToken` (mismo
   * secreto, mismo payload `{ sub, email, role }`), igual que
   * `catalog-admin.e2e-spec.ts`: se ejercita el `RolesGuard` real sobre un
   * token real, no un guard mockeado.
   */
  const signToken = (role: UserRole, email: string): string =>
    jwt.sign({ sub: 'test-user', email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedStaffEmail = async (
    email: string,
    role: 'admin' | 'staff',
  ): Promise<void> => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  beforeAll(async () => {
    env = loadEnv();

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

    await seedStaffEmail('admin-store@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-store@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-store@pizzeria.com');
    staffToken = signToken(UserRole.STAFF, 'mostrador-store@pizzeria.com');
  });

  afterEach(async () => {
    // Deja el singleton de `store_settings` como estaba antes de cada
    // test. `business_hours` NO se toca acá: sólo "admin reemplaza el set
    // completo de horarios" (abajo) inserta filas, y las borra ella misma
    // scoped por id — un `delete from business_hours` sin scope acá
    // rompería el describe de "status" más abajo en este mismo archivo.
    await dataSource.query(
      `update store_settings
       set accepting_orders = true, min_order_amount_cents = 0,
           report_day_cutoff_hour = 6, timezone = 'America/Argentina/Buenos_Aires'
       where id = 1`,
    );
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-store@pizzeria.com', 'mostrador-store@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('admin pausa y reanuda la toma de pedidos', async () => {
    await request(server)
      .post('/admin/orders/pause')
      .set(auth(adminToken))
      .expect(200);
    expect((await request(server).get('/store/status')).body.acceptingOrders).toBe(
      false,
    );

    await request(server)
      .post('/admin/orders/resume')
      .set(auth(adminToken))
      .expect(200);
    expect((await request(server).get('/store/status')).body.acceptingOrders).toBe(
      true,
    );
  });

  it('staff ya no puede pausar ni reanudar', async () => {
    await request(server)
      .post('/admin/orders/pause')
      .set(auth(staffToken))
      .expect(403);
    await request(server)
      .post('/admin/orders/resume')
      .set(auth(staffToken))
      .expect(403);

    await request(server)
      .post('/admin/orders/pause')
      .set(auth(adminToken))
      .expect(200);
    await request(server)
      .post('/admin/orders/resume')
      .set(auth(adminToken))
      .expect(200);
  });

  it('staff no puede cambiar horarios ni el mínimo de compra', async () => {
    await request(server)
      .patch('/admin/store-settings')
      .set(auth(staffToken))
      .send({ minOrderAmountCents: 500000 })
      .expect(403);
    await request(server)
      .put('/admin/business-hours')
      .set(auth(staffToken))
      .send({ hours: [] })
      .expect(403);
  });

  it('rechaza un horario con formato inválido', async () => {
    await request(server)
      .put('/admin/business-hours')
      .set(auth(adminToken))
      .send({
        hours: [{ dayOfWeek: 9, openTime: '99:99', closeTime: '23:00' }],
      })
      .expect(400);
  });

  it('admin puede cambiar el mínimo de compra', async () => {
    const res = await request(server)
      .patch('/admin/store-settings')
      .set(auth(adminToken))
      .send({ minOrderAmountCents: 500000 })
      .expect(200);
    expect(res.body.minOrderAmountCents).toBe(500000);

    const row = await dataSource.query(
      `select min_order_amount_cents from store_settings where id = 1`,
    );
    expect(Number(row[0].min_order_amount_cents)).toBe(500000);
  });

  it('admin reemplaza el set completo de horarios', async () => {
    const res = await request(server)
      .put('/admin/business-hours')
      .set(auth(adminToken))
      .send({
        hours: [
          { dayOfWeek: 1, openTime: '19:00', closeTime: '23:30' },
          { dayOfWeek: 2, openTime: '19:00', closeTime: '23:30' },
        ],
      })
      .expect(200);
    expect(res.body).toHaveLength(2);
    const insertedIds: string[] = res.body.map(
      (row: { id: string }) => row.id,
    );

    // Scoped por id devuelto, no `select ... from business_hours` a secas:
    // ese conteo total asume que la tabla está vacía salvo lo que este
    // test insertó, lo que no es cierto si el describe de "status" de
    // abajo llegara a tener una fila viva en este instante.
    const rows = await dataSource.query(
      `select day_of_week from business_hours where id = any($1)`,
      [insertedIds],
    );
    expect(rows).toHaveLength(2);

    // El endpoint reemplaza la tabla entera por diseño (ver
    // `StoreAdminController.replaceBusinessHours`): borrar sólo lo que
    // este test insertó, para no dejar basura al describe de "status".
    await dataSource.query(`delete from business_hours where id = any($1)`, [
      insertedIds,
    ]);
  });

  it('GET /admin/business-hours devuelve el set vigente ordenado por día', async () => {
    const putRes = await request(server)
      .put('/admin/business-hours')
      .set(auth(adminToken))
      .send({
        hours: [
          { dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' },
          { dayOfWeek: 1, openTime: '12:00', closeTime: '15:00' },
        ],
      })
      .expect(200);
    const insertedIds: string[] = putRes.body.map(
      (row: { id: string }) => row.id,
    );

    const getRes = await request(server)
      .get('/admin/business-hours')
      .set(auth(adminToken))
      .expect(200);

    expect(getRes.body).toHaveLength(2);
    expect(getRes.body[0].dayOfWeek).toBe(1);
    expect(getRes.body[1].dayOfWeek).toBe(3);
    for (const row of getRes.body) {
      expect(row.id).toEqual(expect.any(String));
      expect(row.openTime).toEqual(expect.any(String));
      expect(row.closeTime).toEqual(expect.any(String));
    }

    await dataSource.query(`delete from business_hours where id = any($1)`, [
      insertedIds,
    ]);
  });

  it('conserva una franja que cruza la medianoche', async () => {
    const putRes = await request(server)
      .put('/admin/business-hours')
      .set(auth(adminToken))
      .send({
        hours: [{ dayOfWeek: 6, openTime: '20:00', closeTime: '01:00' }],
      })
      .expect(200);
    const insertedIds: string[] = putRes.body.map(
      (row: { id: string }) => row.id,
    );

    const getRes = await request(server)
      .get('/admin/business-hours')
      .set(auth(adminToken))
      .expect(200);

    expect(getRes.body).toHaveLength(1);
    // La columna `time` de Postgres agrega segundos (`20:00:00`): se tolera
    // ese sufijo en vez de exigir una igualdad exacta con lo enviado.
    expect(getRes.body[0].openTime).toMatch(/^20:00(:00)?$/);
    expect(getRes.body[0].closeTime).toMatch(/^01:00(:00)?$/);

    await dataSource.query(`delete from business_hours where id = any($1)`, [
      insertedIds,
    ]);
  });

  it('GET /admin/business-hours rechaza a staff', async () => {
    await request(server)
      .get('/admin/business-hours')
      .set(auth(staffToken))
      .expect(403);
  });

  it('un cliente no puede pausar pedidos', async () => {
    const customerToken = signToken(UserRole.CUSTOMER, 'cliente-store@gmail.com');
    await request(server)
      .post('/admin/orders/pause')
      .set(auth(customerToken))
      .expect(403);
  });

  it('un request sin token es 401, no 403', async () => {
    await request(server).post('/admin/orders/pause').expect(401);
  });
});

/**
 * Semana de referencia fija (2024-01-01 fue lunes), usada para construir
 * horarios locales deterministas sin depender de en qué día real corra la
 * suite. `localDate` interpreta el nombre del día y la hora en la zona
 * horaria del local (leída de `store_settings`, no hardcodeada acá) y
 * devuelve el `Date` (instante UTC) correspondiente.
 */
const REFERENCE_MONDAY = { year: 2024, month: 1, day: 1 };

const DAY_OFFSETS: Record<string, number> = {
  domingo: 6,
  lunes: 0,
  martes: 1,
  miércoles: 2,
  jueves: 3,
  viernes: 4,
  sábado: 5,
};

interface SeedHoursOptions {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

describe('Horarios del local y estado "abierto" (e2e)', () => {
  let app: NestFastifyApplication;
  let hours: StoreHoursService;
  let timezone: string;
  const seededHourIds: string[] = [];

  const localDate = (descriptor: string): Date => {
    const [dayName, time] = descriptor.split(' ');
    const [hourStr, minuteStr] = time.split(':');
    const offset = DAY_OFFSETS[dayName];
    if (offset === undefined) {
      throw new Error(`Día desconocido en localDate: "${dayName}"`);
    }
    return DateTime.fromObject(
      {
        ...REFERENCE_MONDAY,
        hour: Number(hourStr),
        minute: Number(minuteStr),
        second: 0,
      },
      { zone: timezone },
    )
      .plus({ days: offset })
      .toJSDate();
  };

  const seedHours = async (options: SeedHoursOptions): Promise<void> => {
    const rows = await dataSource.query(
      `insert into business_hours (day_of_week, open_time, close_time)
       values ($1, $2, $3)
       returning id`,
      [options.dayOfWeek, options.openTime, options.closeTime],
    );
    seededHourIds.push(rows[0].id);
  };

  const setAcceptingOrders = async (acceptingOrders: boolean): Promise<void> => {
    await dataSource.query(
      `update store_settings set accepting_orders = $1 where id = 1`,
      [acceptingOrders],
    );
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    hours = moduleFixture.get(StoreHoursService);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await dataSource.initialize();
    const [settings] = await dataSource.query(
      `select timezone from store_settings where id = 1`,
    );
    timezone = settings.timezone;
  });

  afterEach(async () => {
    if (seededHourIds.length > 0) {
      await dataSource.query(`delete from business_hours where id = any($1)`, [
        seededHourIds,
      ]);
      seededHourIds.length = 0;
    }
    await dataSource.query(
      `update store_settings set accepting_orders = true where id = 1`,
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('está abierto dentro del horario del día', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
    expect(await hours.isOpenAt(localDate('miércoles 20:00'))).toBe(true);
  });

  it('está cerrado fuera del horario', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
    expect(await hours.isOpenAt(localDate('miércoles 18:00'))).toBe(false);
  });

  it('un horario que cruza medianoche sigue abierto después de las 00:00', async () => {
    await seedHours({ dayOfWeek: 5, openTime: '20:00', closeTime: '01:00' });
    expect(await hours.isOpenAt(localDate('sábado 00:30'))).toBe(true);
    expect(await hours.isOpenAt(localDate('sábado 01:30'))).toBe(false);
  });

  it('un día sin horario cargado está cerrado', async () => {
    expect(await hours.isOpenAt(localDate('lunes 20:00'))).toBe(false);
  });

  it('GET /store/status refleja la pausa manual aunque el horario esté abierto', async () => {
    // El endpoint evalúa el horario contra el instante real del request, así
    // que se siembra el horario de "hoy" (en la zona del local) con una
    // ventana que cubre el día completo, en vez de un día fijo: así el test
    // no depende de qué día de la semana corra realmente la suite.
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    await seedHours({
      dayOfWeek: todayDow,
      openTime: '00:00:00',
      closeTime: '23:59:59',
    });
    await setAcceptingOrders(false);
    const res = await request(app.getHttpServer()).get('/store/status');
    expect(res.body).toMatchObject({ open: true, acceptingOrders: false });
  });
});

const DEV_SEED_ADMIN_EMAIL = 'dueño@pizzeria.com';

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
  // Task 3 (marketing): la semilla ahora también siembra un combo. Sus
  // `combo_items` referencian productos/masas con `ON DELETE NO ACTION`
  // (no `CASCADE`) — hay que borrar el combo ANTES que esos productos/masas
  // en `cleanUpSeededIds`, o el `delete from products`/`delete from crusts`
  // de abajo viola esa FK.
  const seededComboIds = new Set<string>();
  // Task 3 (mobile-app-checkout): la semilla también siembra un premio de
  // fidelidad (`loyalty_rewards`) que apunta a un producto/tamaño/masa reales
  // del catálogo — mismo motivo y mismo riesgo que `seededComboIds`: su FK a
  // `products`/`crusts` también es `ON DELETE NO ACTION`, así que el premio
  // tiene que borrarse ANTES que esos productos/masas acá abajo.
  const seededRewardIds = new Set<string>();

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
    result.comboIds.forEach((id) => seededComboIds.add(id));
    result.rewardIds.forEach((id) => seededRewardIds.add(id));
  };

  const cleanUpSeededIds = async (): Promise<void> => {
    if (seededComboIds.size > 0) {
      // Primero: `combo_items` tiene `ON DELETE CASCADE` hacia `combos`
      // (`combo_id`), así que esto se lleva los ítems solo. Tiene que correr
      // ANTES de borrar productos/masas más abajo, por la razón del
      // comentario de `seededComboIds`.
      await dataSource.query(`delete from combos where id = any($1)`, [
        Array.from(seededComboIds),
      ]);
      seededComboIds.clear();
    }
    if (seededRewardIds.size > 0) {
      // Mismo motivo que el borrado de `seededComboIds` de arriba: tiene que
      // correr ANTES de borrar productos/masas más abajo (ver el comentario
      // de `seededRewardIds`).
      await dataSource.query(`delete from loyalty_rewards where id = any($1)`, [
        Array.from(seededRewardIds),
      ]);
      seededRewardIds.clear();
    }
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
      [DEV_SEED_ADMIN_EMAIL],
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
    const result = await runDevSeed({ adminEmail: DEV_SEED_ADMIN_EMAIL });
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
      `select role, active from staff_allowed_emails where email=$1`,
      [DEV_SEED_ADMIN_EMAIL],
    );
    expect(admin[0]).toMatchObject({ role: 'admin', active: true });
  });

  it('la semilla es idempotente: correrla dos veces no duplica nada', async () => {
    recordSeedResult(await runDevSeed({ adminEmail: DEV_SEED_ADMIN_EMAIL }));
    recordSeedResult(await runDevSeed({ adminEmail: DEV_SEED_ADMIN_EMAIL }));

    const catalogo = await request(server).get('/catalog');
    const nombres = catalogo.body.categories
      .flatMap((c: any) => c.products)
      .map((p: any) => p.name);
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});

/**
 * Cuadrado propio de este describe (ver el mismo patrón en
 * `addresses.e2e-spec.ts`/`orders-create.e2e-spec.ts`): no se superpone con
 * ninguno de los usados en el resto de los specs e2e ni por `dev-seed.ts`.
 */
const SQUARE_D =
  'POLYGON((-68.640 -31.640, -68.640 -31.630, -68.630 -31.630, -68.630 -31.640, -68.640 -31.640))';
const CHECKOUT_BLOQUEADO_POINT = { lat: -31.635, lng: -68.635 };

/**
 * Los tres tests de Task 4 que necesitan mutar `store_settings`/
 * `business_hours` para ejercitar el bloqueo real de `OrdersService.createOrder`
 * (local cerrado por horario, pedidos pausados a mano, subtotal debajo del
 * mínimo) viven acá — no en `orders-create.e2e-spec.ts` — por la misma razón
 * que el resto de este archivo: son filas/tablas globales de un solo local,
 * y el plan 1 ya tuvo que arreglar una carrera real entre specs de archivos
 * distintos mutándolas en paralelo (ver comentario al tope del archivo).
 * Bootstrea su propia instancia de `AppModule` (que ya incluye `OrdersModule`
 * una vez commiteado Task 4) y arma su propia dirección/zona/cliente, igual
 * que `orders-create.e2e-spec.ts`, pero contra el `StoreHoursService` REAL
 * (sin `overrideProvider`): a diferencia de ese archivo, estos tests sí
 * necesitan que `isOpenAt` lea filas reales de `business_hours`.
 */
describe('Checkout bloqueado por configuración del local (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;
  let timezone: string;

  let customerId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;
  let grande: string;
  let comun: string;
  let napolitana: string;

  const seededHourIds: string[] = [];
  const createdOrderIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signTokenFor = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedCustomer = async (email: string, googleId: string): Promise<string> => {
    const rows = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test')
       returning id`,
      [email, googleId],
    );
    return rows[0].id;
  };

  /** Mismo helper que el describe de "Horarios" de arriba, redeclarado acá: no está exportado desde ese scope. */
  const seedHours = async (options: {
    dayOfWeek: number;
    openTime: string;
    closeTime: string;
  }): Promise<void> => {
    const rows = await dataSource.query(
      `insert into business_hours (day_of_week, open_time, close_time)
       values ($1, $2, $3)
       returning id`,
      [options.dayOfWeek, options.openTime, options.closeTime],
    );
    seededHourIds.push(rows[0].id);
  };

  const setAcceptingOrders = async (acceptingOrders: boolean): Promise<void> => {
    await dataSource.query(
      `update store_settings set accepting_orders = $1 where id = 1`,
      [acceptingOrders],
    );
  };

  const pedidoValido = (idempotencyKey: string): Record<string, unknown> => ({
    idempotencyKey,
    addressId,
    paymentMethod: 'cash',
    items: [
      { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
    ],
  });

  beforeAll(async () => {
    env = loadEnv();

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

    const [settings] = await dataSource.query(
      `select timezone from store_settings where id = 1`,
    );
    timezone = settings.timezone;

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;

    customerId = await seedCustomer(
      'cliente-checkout-bloqueado@gmail.com',
      'g-checkout-bloqueado-1',
    );
    customerToken = signTokenFor(
      customerId,
      UserRole.CUSTOMER,
      'cliente-checkout-bloqueado@gmail.com',
    );

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro checkout bloqueado', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_D],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Dirección checkout bloqueado', $4)
       returning id`,
      [customerId, CHECKOUT_BLOQUEADO_POINT.lat, CHECKOUT_BLOQUEADO_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    if (seededHourIds.length > 0) {
      await dataSource.query(`delete from business_hours where id = any($1)`, [
        seededHourIds,
      ]);
      seededHourIds.length = 0;
    }
    await dataSource.query(
      `update store_settings
       set accepting_orders = true, min_order_amount_cents = 0
       where id = 1`,
    );
    if (createdOrderIds.length > 0) {
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  it('con el local cerrado por horario el checkout se bloquea', async () => {
    // Un horario cargado para un día que NO es hoy ni ayer no afecta a
    // `isOpenAt(ahora)` (sólo mira esas dos filas): así el test queda
    // determinista sin depender de la hora real en la que corra la suite.
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    const otherDow = (todayDow + 3) % 7;
    await seedHours({ dayOfWeek: otherDow, openTime: '00:00:00', closeTime: '23:59:59' });

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoValido('bloqueado-k-3'));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/cerrado/i);
  });

  it('con los pedidos pausados a mano el checkout se bloquea', async () => {
    // Local abierto hoy todo el día: así el 409 se debe específicamente a
    // la pausa manual, no a un horario cerrado.
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    await seedHours({ dayOfWeek: todayDow, openTime: '00:00:00', closeTime: '23:59:59' });
    await setAcceptingOrders(false);

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoValido('bloqueado-k-4'));
    expect(res.status).toBe(409);
  });

  it('un subtotal por debajo del mínimo se rechaza', async () => {
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    await seedHours({ dayOfWeek: todayDow, openTime: '00:00:00', closeTime: '23:59:59' });
    await dataSource.query(
      `update store_settings set min_order_amount_cents = 5000000 where id = 1`,
    );

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoValido('bloqueado-k-5'));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/mínimo/i);
  });
});
