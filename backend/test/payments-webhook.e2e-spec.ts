import 'dotenv/config';
import { createHmac } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { PaymentStatus } from '../src/modules/payments/entities/payment.entity';
import { MERCADO_PAGO_CLIENT } from '../src/modules/payments/mercado-pago.client';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e de `orders`/`addresses`: Jest corre los specs en paralelo contra la
 * misma base, y `ZoneResolverService.resolveZoneForPoint` desempata entre
 * zonas activas que cubren el mismo punto). Este rango (lng
 * [-68.720,-68.710], lat [-31.720,-31.710]) no se superpone con ninguno de
 * los usados por los demás archivos e2e.
 */
const SQUARE_WEBHOOK =
  'POLYGON((-68.720 -31.720, -68.720 -31.710, -68.710 -31.710, -68.710 -31.720, -68.720 -31.720))';
const TEST_POINT = { lat: -31.715, lng: -68.715 };
const TOTAL_CENTS = 870000;

describe('Webhook y confirmación de pago (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let getPayment: jest.Mock;
  let findPaymentByExternalReference: jest.Mock;

  let customerId: string;
  let otroClienteId: string;
  let customerToken: string;
  let otroClienteToken: string;

  let zoneId: string;
  let addressId: string;

  let orderId: string;
  let paymentId: string;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedUser = async (email: string, googleId: string): Promise<string> => {
    const rows = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test')
       returning id`,
      [email, googleId],
    );
    createdUserIds.push(rows[0].id);
    return rows[0].id;
  };

  /**
   * Inserta un pedido de Mercado Pago `pending_payment` (como si
   * `OrdersService.createOrder` ya hubiera pedido la preferencia), sin pasar
   * por el service (mismo patrón que `orders-tracking.e2e-spec.ts`): lo que
   * prueba este archivo es la reconciliación del webhook/sync, no la
   * creación del pedido.
   */
  const seedPendingPaymentOrder = async (
    userId: string,
    idempotencyKey: string,
  ): Promise<{ orderId: string; paymentId: string }> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now() + interval '30 minutes')
       returning id`,
      [
        userId,
        addressId,
        'Av. Siempre Viva 742',
        'Portón azul',
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        OrderStatus.PENDING_PAYMENT,
        720000,
        150000,
        0,
        TOTAL_CENTS,
        PaymentMethod.MERCADOPAGO,
        idempotencyKey,
      ],
    );
    const newOrderId = order.id;
    createdOrderIds.push(newOrderId);

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [newOrderId, OrderStatus.PENDING_PAYMENT],
    );

    const [payment] = await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, $3, $4, null, $5)
       returning id`,
      [newOrderId, PaymentMethod.MERCADOPAGO, PaymentStatus.PENDING, TOTAL_CENTS, idempotencyKey],
    );

    return { orderId: newOrderId, paymentId: payment.id };
  };

  /**
   * Firma válida para el webhook: mismo manifest y mismo formato de header
   * que `mercado-pago.signature.ts` (`verifyWebhookSignature`) espera.
   */
  const firmaValida = (
    dataId: string,
    requestId = 'req-1',
  ): Record<string, string> => {
    const ts = Math.floor(Date.now() / 1000).toString();
    const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
    const v1 = createHmac('sha256', env.MP_WEBHOOK_SECRET)
      .update(manifest)
      .digest('hex');
    return {
      'x-signature': `ts=${ts},v1=${v1}`,
      'x-request-id': requestId,
    };
  };

  beforeAll(async () => {
    env = loadEnv();
    getPayment = jest.fn();
    findPaymentByExternalReference = jest.fn();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MERCADO_PAGO_CLIENT)
      .useValue({
        createPreference: jest.fn(),
        getPayment,
        findPaymentByExternalReference,
        refund: jest.fn(),
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    customerId = await seedUser('cliente-webhook@gmail.com', 'g-webhook-1');
    otroClienteId = await seedUser('otro-webhook@gmail.com', 'g-webhook-2');
    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-webhook@gmail.com');
    otroClienteToken = signToken(otroClienteId, UserRole.CUSTOMER, 'otro-webhook@gmail.com');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro webhook', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_WEBHOOK],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Siempre Viva 742', 'Portón azul', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  beforeEach(() => {
    getPayment.mockReset();
    findPaymentByExternalReference.mockReset();
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(
        `delete from payment_events where payment_id in (select id from payments where order_id = any($1))`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from order_status_history where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
    }
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    if (createdUserIds.length > 0) {
      await dataSource.query(`delete from users where id = any($1)`, [createdUserIds]);
    }
    await dataSource.destroy();
    await app.close();
  });

  it('un webhook válido aprueba el pago y manda el pedido a la cocina', async () => {
    const seeded = await seedPendingPaymentOrder(customerId, 'wh-1');
    orderId = seeded.orderId;

    getPayment.mockResolvedValue({
      id: 'mp-pay-1',
      status: 'approved',
      externalReference: orderId,
      amountCents: TOTAL_CENTS,
    });

    await request(server)
      .post('/payments/mercadopago/webhook')
      .set(firmaValida('mp-pay-1'))
      .send({ type: 'payment', data: { id: 'mp-pay-1' } })
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
    expect(o.status).toBe('pending_acceptance');

    const [p] = await dataSource.query(
      `select status, mp_payment_id from payments where order_id = $1`,
      [orderId],
    );
    expect(p).toMatchObject({ status: 'approved', mp_payment_id: 'mp-pay-1' });
  });

  it('el mismo webhook entregado dos veces deja un solo cambio de estado', async () => {
    const seeded = await seedPendingPaymentOrder(customerId, 'wh-2');
    orderId = seeded.orderId;
    paymentId = seeded.paymentId;

    getPayment.mockResolvedValue({
      id: 'mp-pay-2',
      status: 'approved',
      externalReference: orderId,
      amountCents: TOTAL_CENTS,
    });

    const entrega = () =>
      request(server)
        .post('/payments/mercadopago/webhook')
        .set(firmaValida('mp-pay-2'))
        .send({ type: 'payment', data: { id: 'mp-pay-2' } });

    await entrega().expect(200);
    await entrega().expect(200);

    const hist = await dataSource.query(
      `select status from order_status_history where order_id = $1 and status = 'pending_acceptance'`,
      [orderId],
    );
    expect(hist).toHaveLength(1);
  });

  it('cada entrega queda registrada en payment_events', async () => {
    const eventos = await dataSource.query(
      `select processed from payment_events where payment_id = $1`,
      [paymentId],
    );
    expect(eventos.length).toBeGreaterThan(0);
    expect(eventos.every((e: { processed: boolean }) => e.processed === true)).toBe(true);
  });

  it('no se cree el body: si la API dice pending, no aprueba nada', async () => {
    const seeded = await seedPendingPaymentOrder(customerId, 'wh-3');
    orderId = seeded.orderId;

    getPayment.mockResolvedValue({
      id: 'mp-pay-3',
      status: 'pending',
      externalReference: orderId,
      amountCents: TOTAL_CENTS,
    });

    await request(server)
      .post('/payments/mercadopago/webhook')
      .set(firmaValida('mp-pay-3'))
      .send({ type: 'payment', data: { id: 'mp-pay-3' }, status: 'approved' })
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
    expect(o.status).toBe('pending_payment');
  });

  it('una firma inválida se rechaza con 401 y no consulta a MP', async () => {
    await request(server)
      .post('/payments/mercadopago/webhook')
      .set({ 'x-signature': 'ts=1,v1=basura', 'x-request-id': 'r-1' })
      .send({ type: 'payment', data: { id: 'mp-pay-4' } })
      .expect(401);
    expect(getPayment).not.toHaveBeenCalled();
  });

  it('un pago rechazado deja el pedido esperando pago, no en la cocina', async () => {
    const seeded = await seedPendingPaymentOrder(customerId, 'wh-5');
    orderId = seeded.orderId;

    getPayment.mockResolvedValue({
      id: 'mp-pay-5',
      status: 'rejected',
      externalReference: orderId,
      amountCents: TOTAL_CENTS,
    });

    await request(server)
      .post('/payments/mercadopago/webhook')
      .set(firmaValida('mp-pay-5'))
      .send({ type: 'payment', data: { id: 'mp-pay-5' } })
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
    expect(o.status).toBe('pending_payment');

    const [p] = await dataSource.query(`select status from payments where order_id = $1`, [
      orderId,
    ]);
    expect(p.status).toBe('rejected');
  });

  it('el cliente que volvió de MP sin webhook puede sincronizar su pago', async () => {
    const seeded = await seedPendingPaymentOrder(customerId, 'wh-6');
    orderId = seeded.orderId;

    findPaymentByExternalReference.mockResolvedValue({
      id: 'mp-pay-6',
      status: 'approved',
      externalReference: orderId,
      amountCents: TOTAL_CENTS,
    });

    const res = await request(server)
      .post(`/orders/${orderId}/payment/sync`)
      .set(auth(customerToken));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'pending_acceptance', paymentStatus: 'approved' });
    expect(getPayment).not.toHaveBeenCalled();
  });

  it('el sync de un pedido ajeno no existe para ese cliente', async () => {
    const seeded = await seedPendingPaymentOrder(customerId, 'wh-7');
    orderId = seeded.orderId;

    await request(server)
      .post(`/orders/${orderId}/payment/sync`)
      .set(auth(otroClienteToken))
      .expect(404);
  });
});
