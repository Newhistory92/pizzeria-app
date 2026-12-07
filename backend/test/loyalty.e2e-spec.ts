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
import { DiscountType } from '../src/modules/promotions/entities/promotion.entity';
import { OrderStatus } from '../src/modules/orders/entities/order.entity';
import { OrdersService } from '../src/modules/orders/orders.service';
import { LoyaltyService } from '../src/modules/promotions/loyalty.service';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 6 del plan de marketing: `LoyaltyService` (saldo, lookup del premio,
 * candado de `users`, canje y otorgamiento) más `GET /loyalty/me`, el canje
 * dentro de `createOrder` y el otorgamiento dentro de `writeTransition`.
 *
 * Cuadrado propio (ver el mismo patrón en `orders-discounts.e2e-spec.ts`):
 * este rango (lng [-68.520,-68.510], lat [-31.520,-31.510]) no se superpone
 * con ninguno de los usados por otros specs e2e.
 *
 * `StoreHoursService`/el repositorio de `StoreSettings` se reemplazan por
 * stubs fijos, mismo patrón que `orders-discounts.e2e-spec.ts` /
 * `orders-create.e2e-spec.ts`.
 *
 * Cada test usa SU PROPIO usuario (nunca comparte saldo con otro test): el
 * saldo es un ledger acumulativo, así que compartir un usuario entre tests
 * ensuciaría las aserciones de saldo de unos con las de otros. Los premios
 * sembrados usan el prefijo `TEST-LOYALTY-` y se borran en el `afterEach`.
 */
const SQUARE_LOYALTY =
  'POLYGON((-68.520 -31.520, -68.520 -31.510, -68.510 -31.510, -68.510 -31.520, -68.520 -31.520))';
const TEST_POINT = { lat: -31.515, lng: -68.515 };
const ZONE_FEE_CENTS = 1000;

describe('Sellos de fidelidad (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let ordersService: OrdersService;
  let loyaltyService: LoyaltyService;
  let fixture: CatalogFixture;

  let zoneId: string;

  let grande: string;
  let individual: string;
  let comun: string;
  let napolitana: string;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdAddressIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const randomKey = (): string => Math.random().toString(36).slice(2, 10);

  const signToken = (userId: string, email: string): string =>
    jwt.sign(
      { sub: userId, email, role: UserRole.CUSTOMER },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );

  const seedUser = async (): Promise<string> => {
    const key = randomKey();
    const [row] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test Sellos')
       returning id`,
      [`loyalty-${key}@test.com`, `g-loyalty-${key}`],
    );
    createdUserIds.push(row.id);
    return row.id;
  };

  const seedAddress = async (forUserId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Sellos 123', $4)
       returning id`,
      [forUserId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    createdAddressIds.push(row.id);
    return row.id;
  };

  /** Usuario + dirección + token nuevos, nunca comparten saldo con otro test. */
  const freshCustomer = async (): Promise<{
    userId: string;
    token: string;
    addressId: string;
  }> => {
    const userId = await seedUser();
    const addressId = await seedAddress(userId);
    const token = signToken(userId, `loyalty-${userId}@test.com`);
    return { userId, token, addressId };
  };

  const seedStampEvent = async (userId: string, delta: number): Promise<void> => {
    await dataSource.query(
      `insert into loyalty_stamp_events (user_id, delta) values ($1, $2)`,
      [userId, delta],
    );
  };

  interface SeedRewardOverrides {
    stampsRequired: number;
    productId?: string | null;
    sizeId?: string | null;
    crustId?: string | null;
    active?: boolean;
  }

  const seedReward = async (overrides: SeedRewardOverrides): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into loyalty_rewards (name, stamps_required, description, product_id, size_id, crust_id, active)
       values ($1, $2, 'premio de prueba', $3, $4, $5, $6)
       returning id`,
      [
        `TEST-LOYALTY-reward-${randomKey()}`,
        overrides.stampsRequired,
        overrides.productId ?? null,
        overrides.sizeId ?? null,
        overrides.crustId ?? null,
        overrides.active ?? true,
      ],
    );
    return row.id;
  };

  const seedPromotion = async (discountAmountCents: number): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into promotions
        (name, discount_type, discount_percent, discount_amount_cents, days_of_week, start_time, end_time, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       returning id`,
      [
        `TEST-LOYALTY-promo-${randomKey()}`,
        DiscountType.FIXED,
        null,
        discountAmountCents,
        [0, 1, 2, 3, 4, 5, 6],
        '00:00:00',
        '23:59:59',
        true,
      ],
    );
    return row.id;
  };

  const cartItem = (
    sizeId: string,
    productId: string,
  ): Record<string, unknown> => ({
    sizeId,
    crustId: comun,
    quantity: 1,
    halves: [{ productId }],
  });

  const orderBody = (
    addressId: string,
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    idempotencyKey: `k-loyalty-${randomKey()}`,
    addressId,
    paymentMethod: 'cash',
    items: [cartItem(individual, napolitana)],
    ...overrides,
  });

  const createOrder = (
    token: string,
    body: Record<string, unknown>,
  ): request.Test =>
    request(server).post('/orders').set(auth(token)).send(body);

  const trackOrder = (id: string): string => {
    createdOrderIds.push(id);
    return id;
  };

  /** Lleva un pedido recién creado (`pending_acceptance`) hasta `delivered`. */
  const deliverOrder = async (orderId: string): Promise<void> => {
    await ordersService.transition(orderId, OrderStatus.ACCEPTED, null);
    await ordersService.transition(orderId, OrderStatus.READY, null);
    await ordersService.markOnTheWay(orderId, null);
    await ordersService.markDelivered(orderId, null);
  };

  const stampEventsFor = async (
    userId: string,
  ): Promise<Array<{ delta: number; order_id: string | null }>> =>
    dataSource.query(
      `select delta, order_id from loyalty_stamp_events where user_id = $1 order by created_at asc`,
      [userId],
    );

  const discountRowsFor = async (
    orderId: string,
  ): Promise<
    Array<{ origin: string; source_id: string | null; amount_cents: number }>
  > =>
    dataSource.query(
      `select origin, source_id, amount_cents
       from order_discounts where order_id = $1 order by created_at asc`,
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
    ordersService = app.get(OrdersService);
    loyaltyService = app.get(LoyaltyService);

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    individual = fixture.sizeIds.individual;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Zona sellos', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 20, 30, true)
       returning id`,
      [SQUARE_LOYALTY, ZONE_FEE_CENTS],
    );
    zoneId = zone.id;
  });

  afterEach(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(
        `delete from loyalty_redemptions where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(
        `delete from loyalty_stamp_events where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
    await dataSource.query(
      `delete from loyalty_rewards where name like 'TEST-LOYALTY-reward-%'`,
    );
    await dataSource.query(
      `delete from promotions where name like 'TEST-LOYALTY-promo-%'`,
    );
    if (createdUserIds.length > 0) {
      // Cualquier evento/canje "suelto" (sin pedido, sembrado directo por un
      // test) también tiene que desaparecer antes de poder borrar el usuario.
      await dataSource.query(
        `delete from loyalty_stamp_events where user_id = any($1)`,
        [createdUserIds],
      );
      await dataSource.query(
        `delete from loyalty_redemptions where user_id = any($1)`,
        [createdUserIds],
      );
    }
    if (createdAddressIds.length > 0) {
      await dataSource.query(`delete from addresses where id = any($1)`, [
        createdAddressIds,
      ]);
      createdAddressIds.length = 0;
    }
    if (createdUserIds.length > 0) {
      await dataSource.query(`delete from users where id = any($1)`, [
        createdUserIds,
      ]);
      createdUserIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from delivery_zones where id = $1`, [
      zoneId,
    ]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  describe('GET /loyalty/me', () => {
    it('exige autenticación', async () => {
      const res = await request(server).get('/loyalty/me');
      expect(res.status).toBe(401);
    });

    it('el saldo es la suma del ledger y no hay columna de saldo', async () => {
      const { userId, token } = await freshCustomer();
      await seedStampEvent(userId, 1);
      await seedStampEvent(userId, 1);
      await seedStampEvent(userId, -2);
      await seedStampEvent(userId, 1);

      const res = await request(server).get('/loyalty/me').set(auth(token));
      expect(res.status).toBe(200);
      expect(res.body.stamps).toBe(1);
    });

    it('marca los premios que el saldo alcanza', async () => {
      const { userId, token } = await freshCustomer();
      await seedStampEvent(userId, 1);
      await seedReward({ stampsRequired: 1 });
      await seedReward({ stampsRequired: 99 });

      const res = await request(server).get('/loyalty/me').set(auth(token));
      expect(res.status).toBe(200);
      expect(res.body.rewards).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ stampsRequired: 1, affordable: true }),
          expect.objectContaining({ stampsRequired: 99, affordable: false }),
        ]),
      );
    });
  });

  describe('canje dentro de createOrder', () => {
    it('canjea el premio como una línea del pedido a descuento completo', async () => {
      const { userId, token, addressId } = await freshCustomer();
      await seedStampEvent(userId, 5);
      const rewardId = await seedReward({
        stampsRequired: 5,
        productId: napolitana,
        sizeId: grande,
        crustId: comun,
      });

      const res = await createOrder(
        token,
        orderBody(addressId, { loyaltyRewardId: rewardId }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      const rewardRow = rows.find((r) => r.origin === 'loyalty_reward');
      expect(rewardRow).toMatchObject({
        source_id: rewardId,
        amount_cents: 720000, // napolitana grande comun, precio de lista
      });

      expect(await loyaltyService.balanceFor(userId)).toBe(0);
      const redemption = await dataSource.query(
        `select order_id from loyalty_redemptions where reward_id = $1 and user_id = $2`,
        [rewardId, userId],
      );
      expect(redemption).toHaveLength(1);
      expect(redemption[0].order_id).toBe(orderId);
    });

    it('el premio se suma al descuento competitivo, no compite con él', async () => {
      const { userId, token, addressId } = await freshCustomer();
      await seedStampEvent(userId, 1);
      await seedPromotion(50000);
      const rewardId = await seedReward({
        stampsRequired: 1,
        productId: napolitana,
        sizeId: grande,
        crustId: comun,
      });

      const res = await createOrder(
        token,
        orderBody(addressId, { loyaltyRewardId: rewardId }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows).toHaveLength(2);
      const [order] = await dataSource.query(
        `select discount_total_cents from orders where id = $1`,
        [orderId],
      );
      expect(Number(order.discount_total_cents)).toBe(50000 + 720000);
    });

    it('descuenta los insumos de la pizza regalada', async () => {
      const { userId, token, addressId } = await freshCustomer();
      await seedStampEvent(userId, 2);
      const rewardId = await seedReward({
        stampsRequired: 2,
        productId: napolitana, // tiene receta (cebolla, ver catalog-fixtures)
        sizeId: grande,
        crustId: comun,
      });

      const res = await createOrder(
        token,
        orderBody(addressId, { loyaltyRewardId: rewardId }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const consumptions = await dataSource.query(
        `select ingredient_id from order_ingredient_consumptions where order_id = $1`,
        [orderId],
      );
      expect(consumptions.length).toBeGreaterThan(0);
    });

    it('rechaza el canje cuando el saldo no alcanza', async () => {
      const { token, addressId } = await freshCustomer();
      // Sin seedStampEvent: saldo en 0.
      const rewardId = await seedReward({
        stampsRequired: 5,
        productId: napolitana,
        sizeId: grande,
        crustId: comun,
      });

      const res = await createOrder(
        token,
        orderBody(addressId, { loyaltyRewardId: rewardId }),
      );
      expect(res.status).toBe(409);
    });

    it('rechaza un premio sin producto, tamaño o masa', async () => {
      const { token, addressId } = await freshCustomer();
      const rewardId = await seedReward({ stampsRequired: 1 }); // sin product/size/crust

      const res = await createOrder(
        token,
        orderBody(addressId, { loyaltyRewardId: rewardId }),
      );
      expect(res.status).toBe(404);
    });

    it('dos pedidos simultáneos del mismo cliente no gastan el mismo saldo', async () => {
      const { userId, token, addressId } = await freshCustomer();
      await seedStampEvent(userId, 3);
      const rewardId = await seedReward({
        stampsRequired: 3,
        productId: napolitana,
        sizeId: grande,
        crustId: comun,
      });

      const bodyA = orderBody(addressId, { loyaltyRewardId: rewardId });
      const bodyB = orderBody(addressId, { loyaltyRewardId: rewardId });

      const results = await Promise.allSettled([
        createOrder(token, bodyA),
        createOrder(token, bodyB),
      ]);

      const ok = results.filter(
        (r) => r.status === 'fulfilled' && r.value.status === 201,
      );
      const rejected = results.filter(
        (r) => r.status === 'fulfilled' && r.value.status === 409,
      );
      expect(ok).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.status === 201) {
          trackOrder(r.value.body.id);
        }
      }

      expect(await loyaltyService.balanceFor(userId)).toBe(0);
    });
  });

  describe('otorgamiento al entregar', () => {
    it('otorga un sello al entregar el pedido, una sola vez', async () => {
      const { userId, token, addressId } = await freshCustomer();

      const res = await createOrder(token, orderBody(addressId));
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      await deliverOrder(orderId);

      const events = await stampEventsFor(userId);
      expect(events.filter((e) => e.delta === 1)).toHaveLength(1);
    });

    it('otorga el sello igual en un pedido que terminó gratis con un premio', async () => {
      const { userId, token, addressId } = await freshCustomer();
      const stampsRequired = 4;
      await seedStampEvent(userId, stampsRequired);
      const rewardId = await seedReward({
        stampsRequired,
        productId: napolitana,
        sizeId: grande,
        crustId: comun,
      });

      const stampsBefore = await loyaltyService.balanceFor(userId);
      expect(stampsBefore).toBe(stampsRequired);

      const res = await createOrder(
        token,
        orderBody(addressId, { loyaltyRewardId: rewardId }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      await deliverOrder(orderId);

      const stampsAfter = await loyaltyService.balanceFor(userId);
      expect(stampsAfter).toBe(stampsBefore - stampsRequired + 1);
    });
  });
});
