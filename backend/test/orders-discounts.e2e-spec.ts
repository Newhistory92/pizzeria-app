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
import { QuoteTokenService } from '../src/modules/promotions/quote-token.service';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 5 del plan de marketing: `createOrder` con descuentos — combos,
 * cupón, `order_discounts`, el candado de `coupons` y el honrado de la
 * cotización (Task 4).
 *
 * Cuadrado propio (ver el mismo patrón, y la misma razón, en
 * `orders-create.e2e-spec.ts`/`orders-quote.e2e-spec.ts`): este rango
 * (lng [-68.840,-68.830], lat [-31.840,-31.830]) no se superpone con ninguno
 * de los usados por otros specs e2e.
 *
 * Igual que `orders-create.e2e-spec.ts`, `StoreHoursService` y el
 * repositorio de `StoreSettings` se reemplazan por stubs fijos: estos tests
 * no dependen de las filas reales de `business_hours`/`store_settings`.
 *
 * Las promociones/cupones/premios que cada test siembra usan el prefijo
 * `TEST-DISC-` y se borran en el `afterEach` (mismo patrón que
 * `discount-evaluator.e2e-spec.ts`/`orders-quote.e2e-spec.ts`).
 */
const SQUARE_DISCOUNTS =
  'POLYGON((-68.840 -31.840, -68.840 -31.830, -68.830 -31.830, -68.830 -31.840, -68.840 -31.840))';
const TEST_POINT = { lat: -31.835, lng: -68.835 };
const ZONE_FEE_CENTS = 1200;

describe('Creación de pedido con descuentos (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let quoteTokenService: QuoteTokenService;
  let fixture: CatalogFixture;

  let customerId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;

  let grande: string;
  let individual: string;
  let comun: string;
  let napolitana: string;
  let muzzarella: string;

  /** Pedidos creados por los tests (siempre en efectivo), borrados scoped por id en `afterEach`. */
  const createdOrderIds: string[] = [];
  /** Combos sembrados por los tests, borrados en `afterAll` (`combo_items` tiene `ON DELETE CASCADE`). */
  const seededComboIds: string[] = [];
  /** Usuarios extra (sólo para el test del cupón honrado), borrados en `afterEach`. */
  const extraUserIds: string[] = [];
  const extraAddressIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string): string =>
    jwt.sign(
      { sub: userId, email: 'discounts-customer@test.com', role: UserRole.CUSTOMER },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );

  const seedUser = async (email: string, googleId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test Descuentos')
       returning id`,
      [email, googleId],
    );
    return row.id;
  };

  const seedAddress = async (forUserId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Descuentos 123', $4)
       returning id`,
      [forUserId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    return row.id;
  };

  const ALL_DAY_ALL_WEEK = {
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00:00',
    endTime: '23:59:59',
  };

  const seedPromotion = async (overrides: {
    name: string;
    discountType: DiscountType;
    discountPercent?: number | null;
    discountAmountCents?: number | null;
    active?: boolean;
  }): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into promotions
        (name, discount_type, discount_percent, discount_amount_cents, days_of_week, start_time, end_time, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       returning id`,
      [
        overrides.name,
        overrides.discountType,
        overrides.discountPercent ?? null,
        overrides.discountAmountCents ?? null,
        ALL_DAY_ALL_WEEK.daysOfWeek,
        ALL_DAY_ALL_WEEK.startTime,
        ALL_DAY_ALL_WEEK.endTime,
        overrides.active ?? true,
      ],
    );
    return row.id;
  };

  const seedCoupon = async (overrides: {
    code: string;
    discountType: DiscountType;
    discountPercent?: number | null;
    discountAmountCents?: number | null;
    maxDiscountAmountCents?: number | null;
    minOrderAmountCents?: number;
    usageLimitPerUser?: number | null;
    usageLimitTotal?: number | null;
    active?: boolean;
  }): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into coupons
        (code, discount_type, discount_percent, discount_amount_cents, max_discount_amount_cents,
         min_order_amount_cents, usage_limit_per_user, usage_limit_total, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning id`,
      [
        overrides.code,
        overrides.discountType,
        overrides.discountPercent ?? null,
        overrides.discountAmountCents ?? null,
        overrides.maxDiscountAmountCents ?? null,
        overrides.minOrderAmountCents ?? 0,
        overrides.usageLimitPerUser ?? null,
        overrides.usageLimitTotal ?? null,
        overrides.active ?? true,
      ],
    );
    return row.id;
  };

  interface SeedComboItem {
    productId: string;
    sizeId: string;
    crustId: string;
    quantity: number;
  }

  const seedCombo = async (
    priceCents: number,
    items: SeedComboItem[],
  ): Promise<{ id: string; name: string }> => {
    const name = `TEST-DISC-combo-${Math.random().toString(36).slice(2, 10)}`;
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

  const randomKey = (): string => Math.random().toString(36).slice(2, 10);

  /** Carrito mínimo: 1 pizza, parametrizable por tamaño/producto. */
  const cartItem = (
    sizeId: string,
    productId: string,
    quantity = 1,
  ): Record<string, unknown> => ({
    sizeId,
    crustId: comun,
    quantity,
    halves: [{ productId }],
  });

  const orderBody = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    idempotencyKey: `k-disc-${randomKey()}`,
    addressId,
    paymentMethod: 'cash',
    items: [cartItem(grande, napolitana)],
    ...overrides,
  });

  const createOrder = (
    token: string,
    body: Record<string, unknown>,
  ): request.Test =>
    request(server).post('/orders').set(auth(token)).send(body);

  const quote = (
    token: string,
    body: Record<string, unknown>,
  ): request.Test =>
    request(server).post('/orders/quote').set(auth(token)).send(body);

  const trackOrder = (id: string): string => {
    createdOrderIds.push(id);
    return id;
  };

  const discountRowsFor = async (
    orderId: string,
  ): Promise<
    Array<{
      origin: string;
      source_id: string | null;
      label_snapshot: string;
      amount_cents: number;
    }>
  > =>
    dataSource.query(
      `select origin, source_id, label_snapshot, amount_cents
       from order_discounts where order_id = $1 order by created_at asc`,
      [orderId],
    );

  const orderRow = async (
    orderId: string,
  ): Promise<{
    subtotal_cents: number;
    delivery_fee_cents: number;
    discount_total_cents: number;
    total_cents: number;
  }> => {
    const [row] = await dataSource.query(
      `select subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents
       from orders where id = $1`,
      [orderId],
    );
    return row;
  };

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
    quoteTokenService = app.get(QuoteTokenService);

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    individual = fixture.sizeIds.individual;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;
    muzzarella = fixture.productIds.muzzarella;

    customerId = await seedUser(
      `discounts-customer-${randomKey()}@gmail.com`,
      `g-discounts-${randomKey()}`,
    );
    customerToken = signToken(customerId);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Zona descuentos', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 20, 30, true)
       returning id`,
      [SQUARE_DISCOUNTS, ZONE_FEE_CENTS],
    );
    zoneId = zone.id;
    addressId = await seedAddress(customerId);
  });

  afterEach(async () => {
    if (createdOrderIds.length > 0) {
      // Task 6: `loyalty_redemptions`/`loyalty_stamp_events` tienen FK
      // `on delete no action` hacia `orders` — tienen que borrarse ANTES de
      // los pedidos, o el `delete from orders` de más abajo viola la
      // constraint.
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
      await dataSource.query(
        `delete from coupon_redemptions where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
    await dataSource.query(
      `delete from coupon_redemptions where coupon_id in (select id from coupons where code like 'TEST-DISC-%')`,
    );
    await dataSource.query(`delete from coupons where code like 'TEST-DISC-%'`);
    await dataSource.query(
      `delete from promotions where name like 'TEST-DISC-%'`,
    );
    await dataSource.query(
      `delete from loyalty_rewards where name like 'TEST-DISC-%'`,
    );
    // Task 6: sellos sembrados manualmente (sin pedido, `order_id` null) en
    // los dos tests de "premio" de este archivo — mismo motivo de FK que
    // arriba, tiene que correr antes de que `afterAll` borre `customerId`.
    await dataSource.query(
      `delete from loyalty_redemptions where user_id = $1`,
      [customerId],
    );
    await dataSource.query(
      `delete from loyalty_stamp_events where user_id = $1`,
      [customerId],
    );
    if (extraAddressIds.length > 0) {
      await dataSource.query(`delete from addresses where id = any($1)`, [
        extraAddressIds,
      ]);
      extraAddressIds.length = 0;
    }
    if (extraUserIds.length > 0) {
      await dataSource.query(`delete from users where id = any($1)`, [
        extraUserIds,
      ]);
      extraUserIds.length = 0;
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

  describe('promoción / cupón competitivo', () => {
    it('aplica la promo vigente y la registra con su nombre congelado', async () => {
      const promoName = `TEST-DISC-Martes-${randomKey()}`;
      const promoId = await seedPromotion({
        name: promoName,
        discountType: DiscountType.FIXED,
        discountAmountCents: 50000,
      });

      const res = await createOrder(customerToken, orderBody());
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows).toEqual([
        {
          origin: 'promotion',
          source_id: promoId,
          label_snapshot: promoName,
          amount_cents: 50000,
        },
      ]);

      const order = await orderRow(orderId);
      expect(order.discount_total_cents).toBe(50000);
      expect(order.total_cents).toBe(
        order.subtotal_cents + order.delivery_fee_cents - 50000,
      );
    });

    it('la suma de los descuentos del pedido es su discount_total_cents', async () => {
      await seedPromotion({
        name: `TEST-DISC-suma-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });
      const [reward] = await dataSource.query(
        `insert into loyalty_rewards (name, stamps_required, description, product_id, size_id, crust_id, active)
         values ($1, 5, 'premio', $2, $3, $4, true)
         returning id`,
        [`TEST-DISC-reward-${randomKey()}`, muzzarella, grande, comun],
      );
      // Task 6: el canje ahora exige saldo real (`LoyaltyService.redeem`) —
      // sin este sello sembrado, el pedido rechaza con 409 antes de llegar a
      // la aserción que este test quiere ejercitar.
      await dataSource.query(
        `insert into loyalty_stamp_events (user_id, delta) values ($1, 5)`,
        [customerId],
      );

      const res = await createOrder(
        customerToken,
        orderBody({ loyaltyRewardId: reward.id }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      const sumOfRows = rows.reduce((sum, row) => sum + row.amount_cents, 0);
      const order = await orderRow(orderId);
      expect(sumOfRows).toBeGreaterThan(0);
      expect(sumOfRows).toBe(order.discount_total_cents);
    });

    it('consume el cupón solo cuando el cupón ganó', async () => {
      await seedPromotion({
        name: `TEST-DISC-gana-promo-${randomKey()}`,
        discountType: DiscountType.FIXED,
        discountAmountCents: 90000,
      });
      const couponCode = `TEST-DISC-PIERDE-${randomKey()}`;
      await seedCoupon({
        code: couponCode,
        discountType: DiscountType.FIXED,
        discountAmountCents: 50000,
      });

      const res = await createOrder(
        customerToken,
        orderBody({ couponCode }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows[0].origin).toBe('promotion');

      const [{ count }]: Array<{ count: number }> = await dataSource.query(
        `select count(*)::int as count from coupon_redemptions where coupon_id in
           (select id from coupons where code = $1)`,
        [couponCode],
      );
      expect(count).toBe(0);
    });

    it('escribe una redemption viva cuando el cupón ganó', async () => {
      const couponCode = `TEST-DISC-GANA-${randomKey()}`;
      const couponId = await seedCoupon({
        code: couponCode,
        discountType: DiscountType.FIXED,
        discountAmountCents: 90000,
      });

      const res = await createOrder(
        customerToken,
        orderBody({ couponCode }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows[0]).toMatchObject({ origin: 'coupon', source_id: couponId });

      const [redemption] = await dataSource.query(
        `select released_at from coupon_redemptions where coupon_id = $1 and order_id = $2`,
        [couponId, orderId],
      );
      expect(redemption).toBeDefined();
      expect(redemption.released_at).toBeNull();
    });

    it('guarda el envío real y un descuento por ese monto en un free_delivery', async () => {
      await seedPromotion({
        name: `TEST-DISC-free-delivery-${randomKey()}`,
        discountType: DiscountType.FREE_DELIVERY,
      });

      const res = await createOrder(customerToken, orderBody());
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const order = await orderRow(orderId);
      expect(order.delivery_fee_cents).toBe(ZONE_FEE_CENTS);
      expect(order.discount_total_cents).toBe(ZONE_FEE_CENTS);
      expect(order.total_cents).toBe(order.subtotal_cents);
    });

    it('nunca deja el total negativo', async () => {
      const couponCode = `TEST-DISC-ENORME-${randomKey()}`;
      await seedCoupon({
        code: couponCode,
        discountType: DiscountType.FIXED,
        discountAmountCents: 99999999,
      });

      const res = await createOrder(
        customerToken,
        orderBody({
          items: [cartItem(individual, napolitana)],
          couponCode,
        }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const order = await orderRow(orderId);
      expect(order.total_cents).toBeGreaterThanOrEqual(0);
      expect(order.total_cents).toBe(
        order.subtotal_cents + order.delivery_fee_cents - order.discount_total_cents,
      );
    });
  });

  describe('combos', () => {
    it('marca las líneas del combo con el nombre del combo y deja el resto en null', async () => {
      const combo = await seedCombo(1000000, [
        { productId: napolitana, sizeId: grande, crustId: comun, quantity: 1 },
        { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
      ]);

      const res = await createOrder(
        customerToken,
        orderBody({
          items: [cartItem(individual, napolitana)],
          comboIds: [combo.id],
        }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const items: Array<{ combo_name_snapshot: string | null }> =
        await dataSource.query(
          `select combo_name_snapshot from order_items where order_id = $1
           order by combo_name_snapshot nulls last`,
          [orderId],
        );
      expect(items.map((i) => i.combo_name_snapshot)).toEqual([
        combo.name,
        combo.name,
        null,
      ]);
    });

    it('no aplica el descuento sobre el subtotal del combo', async () => {
      const combo = await seedCombo(1200000, [
        { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
      ]);
      await seedPromotion({
        name: `TEST-DISC-combo-pct-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });

      const res = await createOrder(
        customerToken,
        orderBody({
          items: [cartItem(individual, napolitana)], // 520000, fuera del combo
          comboIds: [combo.id],
        }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const order = await orderRow(orderId);
      // 10% de 520000 (sólo el ítem propio, nunca el combo) = 52000.
      expect(order.discount_total_cents).toBe(52000);
    });

    it('congela el consumo de insumos de las líneas del combo', async () => {
      const combo = await seedCombo(1000000, [
        { productId: napolitana, sizeId: grande, crustId: comun, quantity: 1 },
        { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
      ]);

      const res = await createOrder(
        customerToken,
        orderBody({
          items: [cartItem(individual, napolitana)],
          comboIds: [combo.id],
        }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const consumptions = await dataSource.query(
        `select ingredient_id, quantity from order_ingredient_consumptions where order_id = $1`,
        [orderId],
      );
      // `napolitana` tiene receta (cebolla); el combo la incluye, así que
      // tiene que haber al menos una fila de consumo para este pedido.
      expect(consumptions.length).toBeGreaterThan(0);
    });

    it('permite un carrito sólo-combo (items vacío) y expande sus líneas', async () => {
      // Final review, Important 2: `items: []` + `comboIds` con al menos
      // uno es un pedido válido para `POST /orders` — antes de este fix,
      // `OrdersController.assertItems` lo rechazaba con 400 aunque
      // `POST /orders/quote` ya aceptara el mismo carrito como "una
      // cotización válida" (ver el comentario de `parseQuoteOrderInput`).
      const combo = await seedCombo(1000000, [
        { productId: napolitana, sizeId: grande, crustId: comun, quantity: 1 },
        { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
      ]);

      const res = await createOrder(
        customerToken,
        orderBody({
          items: [],
          comboIds: [combo.id],
        }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const items: Array<{ combo_name_snapshot: string | null }> =
        await dataSource.query(
          `select combo_name_snapshot from order_items where order_id = $1`,
          [orderId],
        );
      expect(items).toHaveLength(2);
      expect(items.every((i) => i.combo_name_snapshot === combo.name)).toBe(
        true,
      );
    });
  });

  describe('honrado de la cotización', () => {
    it('honra la cotización cuando el descuento empeoró, con origen quote_honor', async () => {
      const promoId = await seedPromotion({
        name: `TEST-DISC-honor-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });

      const body = orderBody();
      const quoteRes = await quote(customerToken, {
        addressId: body.addressId,
        items: body.items,
      });
      expect(quoteRes.status).toBe(200);
      const quotedAmount = quoteRes.body.discountTotalCents;
      expect(quotedAmount).toBeGreaterThan(0);

      await dataSource.query(`update promotions set active = false where id = $1`, [
        promoId,
      ]);

      const res = await createOrder(customerToken, {
        ...body,
        quoteToken: quoteRes.body.quoteToken,
      });
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows).toEqual([
        {
          origin: 'quote_honor',
          source_id: null,
          label_snapshot: 'Cotización respetada',
          amount_cents: quotedAmount,
        },
      ]);
    });

    it('registra el descuento del premio aunque el competitivo se honre por cotización', async () => {
      const promoId = await seedPromotion({
        name: `TEST-DISC-honor-reward-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });
      const [reward] = await dataSource.query(
        `insert into loyalty_rewards (name, stamps_required, description, product_id, size_id, crust_id, active)
         values ($1, 5, 'premio', $2, $3, $4, true)
         returning id`,
        [`TEST-DISC-reward-honor-${randomKey()}`, muzzarella, grande, comun],
      );
      // Task 6: mismo motivo que en "la suma de los descuentos..." — el
      // canje ahora exige saldo real.
      await dataSource.query(
        `insert into loyalty_stamp_events (user_id, delta) values ($1, 5)`,
        [customerId],
      );

      const body = orderBody({ loyaltyRewardId: reward.id });
      const quoteRes = await quote(customerToken, {
        addressId: body.addressId,
        items: body.items,
        loyaltyRewardId: reward.id,
      });
      expect(quoteRes.status).toBe(200);
      const quotedCompetitive = quoteRes.body.discounts.find(
        (d: { origin: string }) => d.origin === 'promotion',
      ).amountCents;

      await dataSource.query(`update promotions set active = false where id = $1`, [
        promoId,
      ]);

      const res = await createOrder(customerToken, {
        ...body,
        quoteToken: quoteRes.body.quoteToken,
      });
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      const honorRow = rows.find((r) => r.origin === 'quote_honor');
      const rewardRow = rows.find((r) => r.origin === 'loyalty_reward');
      expect(honorRow).toMatchObject({ amount_cents: quotedCompetitive });
      expect(rewardRow).toMatchObject({
        source_id: reward.id,
        amount_cents: 600000, // muzzarella grande comun, precio de lista
      });
    });

    it('honrar una cotización no consume el uso del cupón', async () => {
      const couponCode = `TEST-DISC-HONOR-CUPON-${randomKey()}`;
      const couponId = await seedCoupon({
        code: couponCode,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
        usageLimitTotal: 1,
      });

      const body = orderBody({ couponCode });
      const quoteRes = await quote(customerToken, {
        addressId: body.addressId,
        items: body.items,
        couponCode,
      });
      expect(quoteRes.status).toBe(200);
      const quotedAmount = quoteRes.body.discountTotalCents;
      expect(quotedAmount).toBeGreaterThan(0);

      // Otro usuario gasta el único uso disponible del cupón, en el medio.
      const otherUserId = await seedUser(
        `discounts-other-${randomKey()}@gmail.com`,
        `g-discounts-other-${randomKey()}`,
      );
      extraUserIds.push(otherUserId);
      const otherAddressId = await seedAddress(otherUserId);
      extraAddressIds.push(otherAddressId);
      const otherToken = signToken(otherUserId);

      const otherRes = await createOrder(otherToken, {
        idempotencyKey: `k-disc-${randomKey()}`,
        addressId: otherAddressId,
        paymentMethod: 'cash',
        items: [cartItem(grande, napolitana)],
        couponCode,
      });
      expect(otherRes.status).toBe(201);
      trackOrder(otherRes.body.id);

      // Ahora el cupón ya llegó a su límite total: la evaluación fresca para
      // el usuario original ya no lo gana (0, `usage_limit_total_reached`).
      const res = await createOrder(customerToken, {
        ...body,
        quoteToken: quoteRes.body.quoteToken,
      });
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows[0].origin).toBe('quote_honor');

      const redemptionsForCoupon = await dataSource.query(
        `select user_id from coupon_redemptions where coupon_id = $1`,
        [couponId],
      );
      expect(redemptionsForCoupon).toHaveLength(1);
      expect(redemptionsForCoupon[0].user_id).toBe(otherUserId);
    });

    it('cobra el descuento fresco cuando es mejor que el cotizado', async () => {
      const body = orderBody();
      const quoteRes = await quote(customerToken, {
        addressId: body.addressId,
        items: body.items,
      });
      expect(quoteRes.status).toBe(200);
      expect(quoteRes.body.discountTotalCents).toBe(0);

      await seedPromotion({
        name: `TEST-DISC-fresco-mejor-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });

      const res = await createOrder(customerToken, {
        ...body,
        quoteToken: quoteRes.body.quoteToken,
      });
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const rows = await discountRowsFor(orderId);
      expect(rows[0].origin).toBe('promotion');
      expect(rows[0].amount_cents).toBeGreaterThan(0);
    });

    it('ignora un token de otro carrito y cobra el fresco', async () => {
      await seedPromotion({
        name: `TEST-DISC-otro-carrito-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });

      const cartA = { addressId, items: [cartItem(grande, napolitana, 1)] };
      const quoteRes = await quote(customerToken, cartA);
      expect(quoteRes.status).toBe(200);

      // Carrito B: misma pizza, pero el DOBLE de cantidad — huella distinta.
      const cartB = { addressId, items: [cartItem(grande, napolitana, 2)] };
      const res = await createOrder(customerToken, {
        idempotencyKey: `k-disc-${randomKey()}`,
        addressId,
        paymentMethod: 'cash',
        items: cartB.items,
        quoteToken: quoteRes.body.quoteToken,
      });
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const order = await orderRow(orderId);
      // 10% de 2 * 720000 = 144000 — el fresco del carrito real (B), no el
      // cotizado para A.
      const freshAmount = 144000;
      expect(order.discount_total_cents).toBe(freshAmount);
      const rows = await discountRowsFor(orderId);
      expect(rows[0].origin).toBe('promotion');
    });

    it('ignora un token con la firma rota y cobra el fresco', async () => {
      await seedPromotion({
        name: `TEST-DISC-firma-rota-${randomKey()}`,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
      });

      const body = orderBody();
      const quoteRes = await quote(customerToken, {
        addressId: body.addressId,
        items: body.items,
      });
      expect(quoteRes.status).toBe(200);
      const token: string = quoteRes.body.quoteToken;
      const [bodyPart] = token.split('.');
      const forgedToken = `${bodyPart}.firma-rota-a-proposito`;
      // El token forjado no verifica (`QuoteTokenService.verify` lo confirma
      // directo, sin pasar por HTTP): si esta aserción fallara, el resto del
      // test no probaría nada sobre el camino de "token inválido".
      expect(quoteTokenService.verify(forgedToken)).toBeNull();

      const res = await createOrder(customerToken, {
        ...body,
        quoteToken: forgedToken,
      });
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const order = await orderRow(orderId);
      const freshAmount = 72000; // 10% de 720000
      expect(order.discount_total_cents).toBe(freshAmount);
    });

    it('un token de cotización es single-use para honrar: no permite re-gastar repetidamente un cupón once-per-customer', async () => {
      // Final review (producto ya aprobó la decisión): esto es el replay
      // que explotaba el bug — cotizar con un cupón `usage_limit_per_user
      // = 1`, pedir una vez (lo consume de verdad), y reusar el MISMO
      // token con nuevas idempotency keys para seguir cobrando el monto
      // cotizado sin volver a consumir nada. El fix agrega `jti` al
      // payload del token y `orders.quote_jti` (índice único parcial): un
      // mismo `jti` sólo puede ser el ganador de UN honrado, nunca de dos.
      const couponCode = `TEST-DISC-REPLAY-${randomKey()}`;
      const couponId = await seedCoupon({
        code: couponCode,
        discountType: DiscountType.PERCENT,
        discountPercent: 10,
        usageLimitPerUser: 1,
      });

      const body = orderBody({ couponCode });
      const quoteRes = await quote(customerToken, {
        addressId: body.addressId,
        items: body.items,
        couponCode,
      });
      expect(quoteRes.status).toBe(200);
      const quotedAmount = quoteRes.body.discountTotalCents;
      expect(quotedAmount).toBeGreaterThan(0);
      const quoteToken: string = quoteRes.body.quoteToken;

      // Pedido 1: el cupón todavía está disponible para este usuario — el
      // fresco empata con lo cotizado (nada cambió) y gana por la regla
      // "con empate, gana el fresco", así que el cupón se consume de
      // verdad (origin 'coupon', no 'quote_honor') — mismo comportamiento
      // que "escribe una redemption viva cuando el cupón ganó" de más
      // arriba.
      const res1 = await createOrder(customerToken, { ...body, quoteToken });
      expect(res1.status).toBe(201);
      const orderId1 = trackOrder(res1.body.id);

      const rows1 = await discountRowsFor(orderId1);
      expect(rows1[0].origin).toBe('coupon');

      const [{ count: redemptionCount }]: Array<{ count: number }> =
        await dataSource.query(
          `select count(*)::int as count from coupon_redemptions
           where coupon_id = $1 and user_id = $2`,
          [couponId, customerId],
        );
      expect(redemptionCount).toBe(1);

      const [order1Row] = await dataSource.query(
        `select quote_jti from orders where id = $1`,
        [orderId1],
      );
      // El pedido 1 ganó por fresco, no por honrado: nunca marca `quote_jti`.
      expect(order1Row.quote_jti).toBeNull();

      // Pedido 2: MISMO token, nueva idempotency key. El cupón ya está
      // agotado para este usuario (`usage_limit_per_user = 1`): el fresco
      // ahora rechaza (`usage_limit_per_user_reached`, monto 0) y es la
      // primera vez que ESTE `jti` se usa para honrar, así que todavía
      // gana el honrado (nunca peor que lo cotizado) — pero queda
      // marcado: `orders.quote_jti` de este pedido pasa a ser ese `jti`.
      const res2 = await createOrder(customerToken, {
        ...body,
        idempotencyKey: `k-disc-${randomKey()}`,
        quoteToken,
      });
      expect(res2.status).toBe(201);
      const orderId2 = trackOrder(res2.body.id);

      const rows2 = await discountRowsFor(orderId2);
      expect(rows2[0]).toMatchObject({
        origin: 'quote_honor',
        amount_cents: quotedAmount,
      });

      const [order2Row] = await dataSource.query(
        `select quote_jti from orders where id = $1`,
        [orderId2],
      );
      expect(order2Row.quote_jti).not.toBeNull();

      // El cupón sigue sin re-gastarse: el honrado nunca consume (mismo
      // invariante que "honrar una cotización no consume el uso del
      // cupón", más arriba).
      const [{ count: redemptionCountAfterHonor }]: Array<{ count: number }> =
        await dataSource.query(
          `select count(*)::int as count from coupon_redemptions
           where coupon_id = $1 and user_id = $2`,
          [couponId, customerId],
        );
      expect(redemptionCountAfterHonor).toBe(1);

      // Pedido 3: el MISMO token una vez más. Ahora su `jti` ya es el
      // `quote_jti` del pedido 2 — el honrado queda bloqueado (cae al
      // fresco, que sigue rechazado) y el cupón YA NO vuelve a cobrarse.
      // Esto es exactamente lo que, antes de este fix, se podía repetir
      // sin límite (pedidos 2..N); ahora se frena en la primera repetición.
      const res3 = await createOrder(customerToken, {
        ...body,
        idempotencyKey: `k-disc-${randomKey()}`,
        quoteToken,
      });
      expect(res3.status).toBe(201);
      const orderId3 = trackOrder(res3.body.id);

      const rows3 = await discountRowsFor(orderId3);
      expect(rows3.find((r) => r.origin === 'quote_honor')).toBeUndefined();
      expect(
        rows3.find((r) => r.amount_cents === quotedAmount),
      ).toBeUndefined();

      const [order3Row] = await dataSource.query(
        `select quote_jti from orders where id = $1`,
        [orderId3],
      );
      expect(order3Row.quote_jti).toBeNull();
    });
  });
});
