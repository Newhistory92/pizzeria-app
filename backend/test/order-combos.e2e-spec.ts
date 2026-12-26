import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StoreHoursService } from '../src/modules/store/store-hours.service';
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';
import {
  CatalogFixture,
  createCatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 2 del plan de marketing/dashboard: `order_combos`, el resumen por
 * combo de un pedido (una fila por combo DISTINTO, con `quantity` = cuántas
 * veces apareció en `comboIds`) que la Task 4 (resumen de marketing) va a
 * leer para contar combos vendidos — hoy sólo sobreviven las líneas
 * expandidas en `order_items`, sin ninguna fila que diga "esto fue 1 unidad
 * del combo X".
 *
 * Cuadrado propio (mismo patrón que el resto de los specs e2e de pedidos):
 * este rango (lng [-68.300,-68.290], lat [-31.300,-31.290]) no se superpone
 * con ninguno de los usados por otros specs e2e.
 *
 * Igual que `orders-discounts.e2e-spec.ts`, `StoreHoursService` y el
 * repositorio de `StoreSettings` se reemplazan por stubs fijos: estos tests
 * no dependen de las filas reales de `business_hours`/`store_settings`.
 */
const SQUARE_ORDER_COMBOS =
  'POLYGON((-68.300 -31.300, -68.300 -31.290, -68.290 -31.290, -68.290 -31.300, -68.300 -31.300))';
const TEST_POINT = { lat: -31.295, lng: -68.295 };
const ZONE_FEE_CENTS = 1000;

describe('order_combos (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;

  let customerId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;

  let grande: string;
  let comun: string;
  let napolitana: string;
  let muzzarella: string;
  let empanada: string;

  /** Pedidos creados por los tests, borrados por id en `afterEach` (`order_combos` tiene `ON DELETE CASCADE` hacia `orders`, así que borrar el pedido alcanza). */
  const createdOrderIds: string[] = [];
  /** Combos sembrados por los tests, borrados en `afterAll` (`combo_items` tiene `ON DELETE CASCADE` hacia `combos`). */
  const seededComboIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string): string =>
    jwt.sign(
      { sub: userId, email: 'order-combos-customer@test.com', role: UserRole.CUSTOMER },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );

  const seedUser = async (email: string, googleId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test OrderCombos')
       returning id`,
      [email, googleId],
    );
    return row.id;
  };

  const seedAddress = async (forUserId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. OrderCombos 123', $4)
       returning id`,
      [forUserId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    return row.id;
  };

  interface SeedComboItem {
    productId: string;
    sizeId: string;
    crustId: string;
    quantity: number;
  }

  const randomKey = (): string => Math.random().toString(36).slice(2, 10);

  const seedCombo = async (
    priceCents: number,
    items: SeedComboItem[],
  ): Promise<{ id: string; name: string }> => {
    const name = `TEST-ORDERCOMBOS-combo-${randomKey()}`;
    const [combo] = await dataSource.query(
      `insert into combos (name, price_cents, active) values ($1, $2, true) returning id`,
      [name, priceCents],
    );
    for (const item of items) {
      await dataSource.query(
        `insert into combo_items (combo_id, product_id, size_id, crust_id, quantity)
         values ($1, $2, $3, $4, $5)`,
        [combo.id, item.productId, item.sizeId, item.crustId, item.quantity],
      );
    }
    seededComboIds.push(combo.id);
    return { id: combo.id, name };
  };

  const orderBody = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    idempotencyKey: `k-ordercombos-${randomKey()}`,
    addressId,
    paymentMethod: 'cash',
    items: [],
    ...overrides,
  });

  const createOrder = (
    body: Record<string, unknown>,
  ): request.Test =>
    request(server).post('/orders').set(auth(customerToken)).send(body);

  const trackOrder = (id: string): string => {
    createdOrderIds.push(id);
    return id;
  };

  const orderCombosFor = async (
    orderId: string,
  ): Promise<
    Array<{
      combo_id: string;
      combo_name_snapshot: string;
      unit_price_snapshot_cents: number;
      quantity: number;
    }>
  > =>
    dataSource.query(
      `select combo_id, combo_name_snapshot, unit_price_snapshot_cents, quantity
       from order_combos where order_id = $1`,
      [orderId],
    );

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(StoreHoursService)
      .useValue({ isOpenAt: async () => true })
      .overrideProvider(getRepositoryToken(StoreSettings))
      .useValue({
        findOneBy: async () => ({
          id: 1,
          acceptingOrders: true,
          minOrderAmountCents: 0,
          reportDayCutoffHour: 6,
          timezone: 'America/Argentina/Buenos_Aires',
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;
    muzzarella = fixture.productIds.muzzarella;
    empanada = fixture.productIds.empanada;

    customerId = await seedUser(
      `ordercombos-customer-${randomKey()}@gmail.com`,
      `g-ordercombos-${randomKey()}`,
    );
    customerToken = signToken(customerId);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Zona order combos', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 20, 30, true)
       returning id`,
      [SQUARE_ORDER_COMBOS, ZONE_FEE_CENTS],
    );
    zoneId = zone.id;
    addressId = await seedAddress(customerId);
  });

  afterEach(async () => {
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
    if (seededComboIds.length > 0) {
      await dataSource.query(`delete from combos where id = any($1)`, [
        seededComboIds,
      ]);
    }
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [
      zoneId,
    ]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  it('cuenta dos combos iguales en un pedido como cantidad 2, en una sola fila', async () => {
    const combo = await seedCombo(1000000, [
      { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
    ]);

    const res = await createOrder(
      orderBody({ comboIds: [combo.id, combo.id] }),
    );
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);

    const rows = await orderCombosFor(orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0].combo_id).toBe(combo.id);
    expect(rows[0].quantity).toBe(2);
    expect(rows[0].unit_price_snapshot_cents).toBe(1000000);
    expect(rows[0].combo_name_snapshot).toBe(combo.name);
  });

  it('cuenta un combo de varios productos como una unidad', async () => {
    const combo = await seedCombo(1500000, [
      { productId: napolitana, sizeId: grande, crustId: comun, quantity: 1 },
      { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
      { productId: empanada, sizeId: grande, crustId: comun, quantity: 1 },
    ]);

    const res = await createOrder(orderBody({ comboIds: [combo.id] }));
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);

    const rows = await orderCombosFor(orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(1);

    // Las líneas expandidas en `order_items` siguen existiendo, intactas.
    const items = await dataSource.query(
      `select count(*)::int as n from order_items where order_id = $1 and combo_name_snapshot is not null`,
      [orderId],
    );
    expect(items[0].n).toBe(3);
  });

  it('guarda combos distintos en filas distintas', async () => {
    const comboA = await seedCombo(1000000, [
      { productId: napolitana, sizeId: grande, crustId: comun, quantity: 1 },
    ]);
    const comboB = await seedCombo(900000, [
      { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
    ]);

    const res = await createOrder(
      orderBody({ comboIds: [comboA.id, comboB.id] }),
    );
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);

    const rows = await orderCombosFor(orderId);
    expect(rows).toHaveLength(2);
    const byComboId = new Map(rows.map((row) => [row.combo_id, row]));
    expect(byComboId.get(comboA.id)).toMatchObject({
      quantity: 1,
      unit_price_snapshot_cents: 1000000,
      combo_name_snapshot: comboA.name,
    });
    expect(byComboId.get(comboB.id)).toMatchObject({
      quantity: 1,
      unit_price_snapshot_cents: 900000,
      combo_name_snapshot: comboB.name,
    });
  });

  it('no escribe nada cuando el pedido no lleva combos', async () => {
    const res = await createOrder(
      orderBody({
        items: [
          {
            sizeId: grande,
            crustId: comun,
            quantity: 1,
            halves: [{ productId: napolitana }],
          },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);

    const rows = await orderCombosFor(orderId);
    expect(rows).toHaveLength(0);
  });
});
