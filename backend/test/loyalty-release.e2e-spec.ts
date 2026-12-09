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
import {
  OrderStatus,
  PaymentMethod,
} from '../src/modules/orders/entities/order.entity';
import { PaymentStatus } from '../src/modules/payments/entities/payment.entity';
import { MERCADO_PAGO_CLIENT } from '../src/modules/payments/mercado-pago.client';
import { OrdersService } from '../src/modules/orders/orders.service';
import { LoyaltyService } from '../src/modules/promotions/loyalty.service';
import { OrderDiscountsService } from '../src/modules/promotions/order-discounts.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 7 del plan de marketing: el gancho de liberación en `writeTransition`
 * para los tres estados terminales que no son `delivered` — devuelve el uso
 * del cupón (`coupon_redemptions.released_at`) y compensa los sellos
 * gastados (`loyalty_redemptions.released_at` + un evento positivo neto en
 * `loyalty_stamp_events`).
 *
 * Cuadrado propio (mismo motivo que el resto de los specs e2e de
 * `orders`/`promotions`): este rango (lng [-68.910,-68.900], lat
 * [-31.910,-31.900]) no se superpone con ninguno de los usados por los
 * demás archivos e2e.
 */
const SQUARE_RELEASE =
  'POLYGON((-68.910 -31.910, -68.910 -31.900, -68.900 -31.900, -68.900 -31.910, -68.910 -31.910))';
const TEST_POINT = { lat: -31.905, lng: -68.905 };
const ZONE_FEE_CENTS = 1500;
const TOTAL_CENTS_PAID = 870000;

describe('Liberación de cupón/sellos en pedidos muertos (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let ordersService: OrdersService;
  let loyaltyService: LoyaltyService;
  let orderDiscountsService: OrderDiscountsService;
  let paymentsService: PaymentsService;
  let fixture: CatalogFixture;

  let createPreference: jest.Mock;
  let refund: jest.Mock;

  let zoneId: string;
  let adminUserId: string;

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

  const seedUser = async (role: UserRole = UserRole.CUSTOMER): Promise<string> => {
    const key = randomKey();
    const [row] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ($1, $2, $3, 'Test Release')
       returning id`,
      [role, `release-${key}@test.com`, `g-release-${key}`],
    );
    createdUserIds.push(row.id);
    return row.id;
  };

  const seedAddress = async (forUserId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Liberación 123', $4)
       returning id`,
      [forUserId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    createdAddressIds.push(row.id);
    return row.id;
  };

  /** Usuario + dirección + token nuevos, nunca comparten cupón/saldo con otro test. */
  const freshCustomer = async (): Promise<{
    userId: string;
    token: string;
    addressId: string;
  }> => {
    const userId = await seedUser();
    const addressId = await seedAddress(userId);
    const token = signToken(userId, `release-${userId}@test.com`);
    return { userId, token, addressId };
  };

  const seedCoupon = async (overrides: {
    code: string;
    discountAmountCents: number;
    usageLimitTotal?: number | null;
  }): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into coupons
        (code, discount_type, discount_percent, discount_amount_cents,
         max_discount_amount_cents, min_order_amount_cents, usage_limit_per_user,
         usage_limit_total, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning id`,
      [
        overrides.code,
        DiscountType.FIXED,
        null,
        overrides.discountAmountCents,
        null,
        0,
        null,
        overrides.usageLimitTotal ?? null,
        true,
      ],
    );
    return row.id;
  };

  const seedReward = async (stampsRequired: number): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into loyalty_rewards (name, stamps_required, description, product_id, size_id, crust_id, active)
       values ($1, $2, 'premio de prueba', $3, $4, $5, true)
       returning id`,
      [
        `TEST-RELEASE-reward-${randomKey()}`,
        stampsRequired,
        napolitana,
        grande,
        comun,
      ],
    );
    return row.id;
  };

  const seedStampEvent = async (userId: string, delta: number): Promise<void> => {
    await dataSource.query(
      `insert into loyalty_stamp_events (user_id, delta) values ($1, $2)`,
      [userId, delta],
    );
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
    idempotencyKey: `k-release-${randomKey()}`,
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

  const couponRedemptionFor = async (
    orderId: string,
  ): Promise<{ released_at: Date | null } | undefined> => {
    const [row] = await dataSource.query(
      `select released_at from coupon_redemptions where order_id = $1`,
      [orderId],
    );
    return row;
  };

  const loyaltyRedemptionFor = async (
    orderId: string,
  ): Promise<{ released_at: Date | null } | undefined> => {
    const [row] = await dataSource.query(
      `select released_at from loyalty_redemptions where order_id = $1`,
      [orderId],
    );
    return row;
  };

  const stampEventsFor = async (
    orderId: string,
  ): Promise<Array<{ delta: number }>> =>
    dataSource.query(
      `select delta from loyalty_stamp_events where order_id = $1 order by created_at asc`,
      [orderId],
    );

  /** Lleva un pedido `pending_acceptance` hasta `accepted` (paso intermedio obligatorio antes de `cancelled`). */
  const acceptOrder = async (orderId: string): Promise<void> => {
    await ordersService.transition(orderId, OrderStatus.ACCEPTED, null);
  };

  /** Pedido de Mercado Pago ya `approved` (webhook ya confirmó), para el camino de `refundOrder`. */
  const seedPaidMpOrder = async (opts: {
    userId: string;
    addressId: string;
    status: OrderStatus;
    mpPaymentId: string;
    idempotencyKey: string;
  }): Promise<{ orderId: string; paymentId: string }> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,null)
       returning id`,
      [
        opts.userId,
        opts.addressId,
        'Av. Reembolso Release 1',
        null,
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        opts.status,
        720000,
        150000,
        0,
        TOTAL_CENTS_PAID,
        PaymentMethod.MERCADOPAGO,
        opts.idempotencyKey,
      ],
    );
    const orderId = order.id;
    trackOrder(orderId);

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, opts.status],
    );

    const [payment] = await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key, mp_payment_id)
       values ($1, $2, $3, $4, null, $5, $6)
       returning id`,
      [
        orderId,
        PaymentMethod.MERCADOPAGO,
        PaymentStatus.APPROVED,
        TOTAL_CENTS_PAID,
        opts.idempotencyKey,
        opts.mpPaymentId,
      ],
    );

    return { orderId, paymentId: payment.id };
  };

  beforeAll(async () => {
    env = loadEnv();
    createPreference = jest.fn();
    refund = jest.fn();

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
      .overrideProvider(MERCADO_PAGO_CLIENT)
      .useValue({
        createPreference,
        getPayment: jest.fn(),
        findPaymentByExternalReference: jest.fn(),
        refund,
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
    orderDiscountsService = app.get(OrderDiscountsService);
    paymentsService = app.get(PaymentsService);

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
        ('Zona liberación', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 20, 30, true)
       returning id`,
      [SQUARE_RELEASE, ZONE_FEE_CENTS],
    );
    zoneId = zone.id;

    adminUserId = await seedUser(UserRole.ADMIN);
  });

  afterEach(async () => {
    createPreference.mockReset();
    refund.mockReset();

    if (createdOrderIds.length > 0) {
      await dataSource.query(
        `delete from loyalty_redemptions where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(
        `delete from loyalty_stamp_events where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(
        `delete from coupon_redemptions where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(
        `delete from refunds where payment_id in (select id from payments where order_id = any($1))`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(
        `delete from order_status_history where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
    await dataSource.query(
      `delete from coupon_redemptions where coupon_id in (select id from coupons where code like 'TEST-RELEASE-%')`,
    );
    await dataSource.query(`delete from coupons where code like 'TEST-RELEASE-%'`);
    await dataSource.query(
      `delete from loyalty_rewards where name like 'TEST-RELEASE-reward-%'`,
    );
    if (createdUserIds.length > 0) {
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
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await dataSource.query(`delete from users where id = any($1)`, [
        createdUserIds,
      ]);
    }
    await dataSource.query(`delete from users where id = $1`, [adminUserId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [
      zoneId,
    ]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  describe('devolución del cupón por estado terminal', () => {
    it('devuelve el cupón cuando el pedido se cancela', async () => {
      const { token, addressId } = await freshCustomer();
      const couponCode = `TEST-RELEASE-CANCEL-${randomKey()}`;
      await seedCoupon({ code: couponCode, discountAmountCents: 50000 });

      const res = await createOrder(token, orderBody(addressId, { couponCode }));
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const before = await couponRedemptionFor(orderId);
      expect(before?.released_at).toBeNull();

      await acceptOrder(orderId);
      await ordersService.transition(orderId, OrderStatus.CANCELLED, null);

      const after = await couponRedemptionFor(orderId);
      expect(after?.released_at).not.toBeNull();
    });

    it('devuelve el cupón cuando el pedido se rechaza', async () => {
      const { token, addressId } = await freshCustomer();
      const couponCode = `TEST-RELEASE-REJECT-${randomKey()}`;
      await seedCoupon({ code: couponCode, discountAmountCents: 50000 });

      const res = await createOrder(token, orderBody(addressId, { couponCode }));
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      await ordersService.transition(orderId, OrderStatus.REJECTED, null);

      const after = await couponRedemptionFor(orderId);
      expect(after?.released_at).not.toBeNull();
    });

    it('devuelve el cupón cuando el pedido expira (pending_payment de Mercado Pago)', async () => {
      const { token, addressId } = await freshCustomer();
      const couponCode = `TEST-RELEASE-EXPIRE-${randomKey()}`;
      await seedCoupon({ code: couponCode, discountAmountCents: 50000 });
      createPreference.mockResolvedValue({
        id: 'pref-release-expire',
        initPoint: 'https://mp/checkout/release-expire',
      });

      const res = await createOrder(
        token,
        orderBody(addressId, { paymentMethod: 'mercadopago', couponCode }),
      );
      expect(res.status).toBe(201);
      const orderId = trackOrder(res.body.id);

      const [order] = await dataSource.query(
        `select status from orders where id = $1`,
        [orderId],
      );
      expect(order.status).toBe(OrderStatus.PENDING_PAYMENT);

      await ordersService.transition(orderId, OrderStatus.EXPIRED, null);

      const after = await couponRedemptionFor(orderId);
      expect(after?.released_at).not.toBeNull();
    });
  });

  it('el uso devuelto vuelve a estar disponible para el evaluador', async () => {
    const couponCode = `TEST-RELEASE-REUSE-${randomKey()}`;
    await seedCoupon({
      code: couponCode,
      discountAmountCents: 50000,
      usageLimitTotal: 1,
    });

    const first = await freshCustomer();
    const firstRes = await createOrder(
      first.token,
      orderBody(first.addressId, { couponCode }),
    );
    expect(firstRes.status).toBe(201);
    const firstOrderId = trackOrder(firstRes.body.id);

    const [firstOrder] = await dataSource.query(
      `select discount_total_cents from orders where id = $1`,
      [firstOrderId],
    );
    expect(Number(firstOrder.discount_total_cents)).toBe(50000);

    await acceptOrder(firstOrderId);
    await ordersService.transition(firstOrderId, OrderStatus.CANCELLED, null);

    const second = await freshCustomer();
    const secondRes = await createOrder(
      second.token,
      orderBody(second.addressId, { couponCode }),
    );
    expect(secondRes.status).toBe(201);
    const secondOrderId = trackOrder(secondRes.body.id);

    const [nextOrder] = await dataSource.query(
      `select discount_total_cents from orders where id = $1`,
      [secondOrderId],
    );
    expect(Number(nextOrder.discount_total_cents)).toBeGreaterThan(0);
  });

  it('devuelve los sellos con un evento compensatorio sobre el mismo pedido', async () => {
    const { userId, token, addressId } = await freshCustomer();
    const stampsRequired = 10;
    await seedStampEvent(userId, stampsRequired);
    const balanceBefore = await loyaltyService.balanceFor(userId);
    expect(balanceBefore).toBe(stampsRequired);
    const rewardId = await seedReward(stampsRequired);

    const res = await createOrder(
      token,
      orderBody(addressId, { loyaltyRewardId: rewardId }),
    );
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);
    expect(await loyaltyService.balanceFor(userId)).toBe(0);

    await acceptOrder(orderId);
    await ordersService.transition(orderId, OrderStatus.CANCELLED, null);

    const events = await stampEventsFor(orderId);
    expect(events.map((e) => e.delta)).toEqual([-stampsRequired, stampsRequired]);
    expect(await loyaltyService.balanceFor(userId)).toBe(balanceBefore);

    const redemption = await loyaltyRedemptionFor(orderId);
    expect(redemption?.released_at).not.toBeNull();
  });

  it('devuelve cupón y sellos en un pedido pago de Mercado Pago cancelado con reembolso', async () => {
    const { userId, addressId } = await freshCustomer();
    const couponCode = `TEST-RELEASE-MP-${randomKey()}`;
    const couponId = await seedCoupon({ code: couponCode, discountAmountCents: 50000 });
    const stampsRequired = 7;
    const rewardId = await seedReward(stampsRequired);

    const { orderId, paymentId } = await seedPaidMpOrder({
      userId,
      addressId,
      status: OrderStatus.ACCEPTED,
      mpPaymentId: `mp-pay-release-${randomKey()}`,
      idempotencyKey: `k-release-mp-${randomKey()}`,
    });

    // Sembrado manual del cupón y del canje de sellos sobre este pedido —
    // mismo motivo que `payments-refund.e2e-spec.ts`: lo que este test
    // ejercita es el camino `refundOrder -> lockForTransition/writeTransition`,
    // no la creación del pedido en sí.
    await dataSource.query(
      `insert into coupon_redemptions (coupon_id, user_id, order_id) values ($1, $2, $3)`,
      [couponId, userId, orderId],
    );
    await dataSource.query(
      `insert into loyalty_stamp_events (user_id, delta, order_id) values ($1, $2, $3)`,
      [userId, -stampsRequired, orderId],
    );
    await dataSource.query(
      `insert into loyalty_redemptions (user_id, reward_id, order_id) values ($1, $2, $3)`,
      [userId, rewardId, orderId],
    );

    const balanceBefore = await loyaltyService.balanceFor(userId);
    expect(balanceBefore).toBe(0 - stampsRequired);

    refund.mockResolvedValue({ id: 'mp-ref-release-1', status: 'approved' });

    await paymentsService.refundOrder(
      orderId,
      OrderStatus.CANCELLED,
      'Sin stock',
      adminUserId,
    );

    const [order] = await dataSource.query(
      `select status from orders where id = $1`,
      [orderId],
    );
    expect(order.status).toBe('cancelled');

    const [payment] = await dataSource.query(
      `select status from payments where id = $1`,
      [paymentId],
    );
    expect(payment.status).toBe('refunded');

    const couponRedemption = await couponRedemptionFor(orderId);
    expect(couponRedemption?.released_at).not.toBeNull();

    const loyaltyRedemption = await loyaltyRedemptionFor(orderId);
    expect(loyaltyRedemption?.released_at).not.toBeNull();

    expect(await loyaltyService.balanceFor(userId)).toBe(balanceBefore + stampsRequired);
  });

  it('no devuelve nada en delivered (el otorgamiento del sello corre por su propio camino)', async () => {
    const { userId, token, addressId } = await freshCustomer();
    const couponCode = `TEST-RELEASE-DELIVERED-${randomKey()}`;
    await seedCoupon({ code: couponCode, discountAmountCents: 50000 });
    const stampsRequired = 3;
    await seedStampEvent(userId, stampsRequired);
    const rewardId = await seedReward(stampsRequired);

    const res = await createOrder(
      token,
      orderBody(addressId, { couponCode, loyaltyRewardId: rewardId }),
    );
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);

    await ordersService.transition(orderId, OrderStatus.ACCEPTED, null);
    await ordersService.transition(orderId, OrderStatus.READY, null);
    await ordersService.markOnTheWay(orderId, null);
    await ordersService.markDelivered(orderId, null);

    const couponRedemption = await couponRedemptionFor(orderId);
    expect(couponRedemption?.released_at).toBeNull();

    const loyaltyRedemption = await loyaltyRedemptionFor(orderId);
    expect(loyaltyRedemption?.released_at).toBeNull();

    // Un solo evento positivo (el +1 de "entregado"), nunca una compensación.
    const events = await stampEventsFor(orderId);
    const positives = events.filter((e) => e.delta > 0);
    expect(positives).toHaveLength(1);
    expect(positives[0].delta).toBe(1);
  });

  it('liberar dos veces no duplica la devolución', async () => {
    const { userId, token, addressId } = await freshCustomer();
    const couponCode = `TEST-RELEASE-TWICE-${randomKey()}`;
    await seedCoupon({ code: couponCode, discountAmountCents: 50000 });
    const stampsRequired = 4;
    await seedStampEvent(userId, stampsRequired);
    const rewardId = await seedReward(stampsRequired);

    const res = await createOrder(
      token,
      orderBody(addressId, { couponCode, loyaltyRewardId: rewardId }),
    );
    expect(res.status).toBe(201);
    const orderId = trackOrder(res.body.id);

    await dataSource.transaction(async (manager) => {
      await loyaltyService.releaseForOrder(manager, orderId);
      await orderDiscountsService.releaseCouponForOrder(manager, orderId);
      await loyaltyService.releaseForOrder(manager, orderId);
      await orderDiscountsService.releaseCouponForOrder(manager, orderId);
    });

    const events = await stampEventsFor(orderId);
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.delta)).toEqual([-stampsRequired, stampsRequired]);
    expect(await loyaltyService.balanceFor(userId)).toBe(stampsRequired);

    const couponRedemption = await couponRedemptionFor(orderId);
    expect(couponRedemption?.released_at).not.toBeNull();
  });
});
