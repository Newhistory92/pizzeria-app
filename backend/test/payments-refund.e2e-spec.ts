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
import { PaymentsService } from '../src/modules/payments/payments.service';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e de `orders`/`payments`): este rango (lng [-68.590,-68.580], lat
 * [-31.590,-31.580]) no se superpone con ninguno de los usados por los
 * demás archivos e2e (ver el comentario equivalente en
 * `orders-kitchen.e2e-spec.ts`).
 */
const SQUARE_REFUND =
  'POLYGON((-68.590 -31.590, -68.590 -31.580, -68.580 -31.580, -68.580 -31.590, -68.590 -31.590))';
const TEST_POINT = { lat: -31.585, lng: -68.585 };
const TOTAL_CENTS = 870000;

describe('Reembolso al cancelar o rechazar un pedido pago (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let refund: jest.Mock;
  let getPayment: jest.Mock;
  let findPaymentByExternalReference: jest.Mock;

  let customerId: string;
  let staffUserId: string;
  let adminUserId: string;

  let staffToken: string;
  let adminToken: string;

  let zoneId: string;
  let addressId: string;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const staffEmails: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedUser = async (
    email: string,
    googleId: string,
    role: UserRole = UserRole.CUSTOMER,
  ): Promise<string> => {
    const rows = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ($1, $2, $3, 'Test')
       returning id`,
      [role, email, googleId],
    );
    createdUserIds.push(rows[0].id);
    return rows[0].id;
  };

  const whitelistStaff = async (email: string, role: 'admin' | 'staff'): Promise<void> => {
    staffEmails.push(email);
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  /**
   * Inserta un pedido de Mercado Pago cuyo pago ya está `approved` (como si
   * el webhook ya lo hubiera confirmado, Task 9), en el estado pedido por
   * el test — lo que prueba este archivo es el reembolso al cancelar/
   * rechazar, no la confirmación del pago en sí (eso es
   * `payments-webhook.e2e-spec.ts`).
   */
  const seedPaidOrder = async (opts: {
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
        customerId,
        addressId,
        'Av. Reembolso 1',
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
        TOTAL_CENTS,
        PaymentMethod.MERCADOPAGO,
        opts.idempotencyKey,
      ],
    );
    const orderId = order.id;
    createdOrderIds.push(orderId);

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
        TOTAL_CENTS,
        opts.idempotencyKey,
        opts.mpPaymentId,
      ],
    );

    return { orderId, paymentId: payment.id };
  };

  /** Mismo patrón que `seedPaidOrder`, pero un pedido en efectivo: nunca debe tocar Mercado Pago. */
  const seedCashOrder = async (opts: {
    status: OrderStatus;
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
        customerId,
        addressId,
        'Av. Reembolso 2',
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
        TOTAL_CENTS,
        PaymentMethod.CASH,
        opts.idempotencyKey,
      ],
    );
    const orderId = order.id;
    createdOrderIds.push(orderId);

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, opts.status],
    );

    const [payment] = await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, $3, $4, null, $5)
       returning id`,
      [orderId, PaymentMethod.CASH, PaymentStatus.PENDING, TOTAL_CENTS, opts.idempotencyKey],
    );

    return { orderId, paymentId: payment.id };
  };

  beforeAll(async () => {
    env = loadEnv();
    refund = jest.fn();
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
        refund,
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    customerId = await seedUser('cliente-refund@gmail.com', 'g-refund-1');
    staffUserId = await seedUser(
      'staff-refund@pizzeria.com',
      'g-refund-staff',
      UserRole.STAFF,
    );
    adminUserId = await seedUser(
      'admin-refund@pizzeria.com',
      'g-refund-admin',
      UserRole.ADMIN,
    );

    staffToken = signToken(staffUserId, UserRole.STAFF, 'staff-refund@pizzeria.com');
    adminToken = signToken(adminUserId, UserRole.ADMIN, 'admin-refund@pizzeria.com');
    await whitelistStaff('staff-refund@pizzeria.com', 'staff');
    await whitelistStaff('admin-refund@pizzeria.com', 'admin');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro refund', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_REFUND],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Reembolso 1', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  beforeEach(() => {
    refund.mockReset();
    getPayment.mockReset();
    findPaymentByExternalReference.mockReset();
  });

  /** Firma válida del webhook: mismo helper que `payments-webhook.e2e-spec.ts`. */
  const firmaValida = (dataId: string): Record<string, string> => {
    const ts = Math.floor(Date.now() / 1000).toString();
    const manifest = `id:${dataId};request-id:req-1;ts:${ts};`;
    const v1 = createHmac('sha256', env.MP_WEBHOOK_SECRET)
      .update(manifest)
      .digest('hex');
    return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'req-1' };
  };

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(
        `delete from payment_events where payment_id in (select id from payments where order_id = any($1))`,
        [createdOrderIds],
      );
      await dataSource.query(
        `delete from refunds where payment_id in (select id from payments where order_id = any($1))`,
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
    await dataSource.query(
      `delete from staff_allowed_emails where email = any($1)`,
      [staffEmails],
    );
    await dataSource.query(`delete from users where id = any($1)`, [
      createdUserIds,
    ]);
    await dataSource.destroy();
    await app.close();
  });

  // Corre primero a propósito: es el único test que mira la tabla
  // `refunds` SIN filtrar por pedido (`select id from refunds`), así que
  // necesita que todavía no exista ninguna fila en toda la tabla — nada
  // más en este archivo toca `refunds` antes de este test.
  it('cancelar un pedido en efectivo no llama a Mercado Pago', async () => {
    const seeded = await seedCashOrder({
      status: OrderStatus.ACCEPTED,
      idempotencyKey: 'refund-k-efectivo',
    });

    await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' })
      .expect(200);

    expect(refund).not.toHaveBeenCalled();
    const filas = await dataSource.query(`select id from refunds`);
    expect(filas).toHaveLength(0);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('cancelled');
  });

  it('admin cancela un pedido pago y se devuelve la plata', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-1',
      idempotencyKey: 'refund-k-1',
    });
    const orderPagoId = seeded.orderId;
    const paymentId = seeded.paymentId;

    refund.mockResolvedValue({ id: 'mp-ref-1', status: 'approved' });

    await request(server)
      .post(`/admin/orders/${orderPagoId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'Sin stock de muzzarella' })
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      orderPagoId,
    ]);
    expect(o.status).toBe('cancelled');

    const [r] = await dataSource.query(
      `select amount_cents, status, idempotency_key, reason
       from refunds where payment_id = $1`,
      [paymentId],
    );
    expect(r).toMatchObject({
      amount_cents: 870000,
      status: 'approved',
      idempotency_key: `refund:${orderPagoId}`,
      reason: 'Sin stock de muzzarella',
    });

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      paymentId,
    ]);
    expect(p.status).toBe('refunded');

    expect(refund).toHaveBeenCalledWith(
      expect.objectContaining({
        mpPaymentId: 'mp-pay-1',
        amountCents: 870000,
        idempotencyKey: `refund:${orderPagoId}`,
      }),
    );
  });

  it('cancelar dos veces no reembolsa dos veces', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-2',
      idempotencyKey: 'refund-k-2',
    });
    const orderPagoId = seeded.orderId;
    const paymentId = seeded.paymentId;

    refund.mockResolvedValue({ id: 'mp-ref-2', status: 'approved' });

    await request(server)
      .post(`/admin/orders/${orderPagoId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' })
      .expect(200);

    const segundo = await request(server)
      .post(`/admin/orders/${orderPagoId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' });

    expect(segundo.status).toBe(409);
    expect(refund).toHaveBeenCalledTimes(1);

    const filas = await dataSource.query(`select id from refunds where payment_id = $1`, [
      paymentId,
    ]);
    expect(filas).toHaveLength(1);
  });

  it('rechazar un pedido de MP ya pagado también devuelve la plata, una sola vez', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.PENDING_ACCEPTANCE,
      mpPaymentId: 'mp-pay-3',
      idempotencyKey: 'refund-k-3',
    });
    const otroPagoId = seeded.orderId;
    const otroPaymentId = seeded.paymentId;

    refund.mockResolvedValue({ id: 'mp-ref-3', status: 'approved' });

    await request(server)
      .post(`/admin/orders/${otroPagoId}/reject`)
      .set(auth(staffToken))
      .expect(200);

    await request(server)
      .post(`/admin/orders/${otroPagoId}/reject`)
      .set(auth(staffToken))
      .expect(409);

    expect(refund).toHaveBeenCalledTimes(1);

    const [r] = await dataSource.query(`select created_by from refunds where payment_id = $1`, [
      otroPaymentId,
    ]);
    expect(r.created_by).toBe(staffUserId);
  });

  it('staff no puede cancelar un pedido', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-4',
      idempotencyKey: 'refund-k-4',
    });

    await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(staffToken))
      .send({ reason: 'x' })
      .expect(403);

    expect(refund).not.toHaveBeenCalled();
    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).not.toBe('cancelled');
  });

  it('si MP rechaza el reembolso, el pedido no queda cancelado', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-6',
      idempotencyKey: 'refund-k-6',
    });
    const terceroPagoId = seeded.orderId;

    refund.mockRejectedValue(new Error('MP caído'));

    const res = await request(server)
      .post(`/admin/orders/${terceroPagoId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' });

    expect(res.status).toBe(502);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      terceroPagoId,
    ]);
    expect(o.status).not.toBe('cancelled');

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('approved');

    const filas = await dataSource.query(`select id from refunds where payment_id = $1`, [
      seeded.paymentId,
    ]);
    expect(filas).toHaveLength(0);
  });

  /**
   * Fix round 1, Critical 1: antes de este fix, `refundOrder` se llamaba
   * SIEMPRE antes de `transition`, en dos transacciones separadas — así que
   * un `reject` sobre un pedido que ya está `accepted` (la máquina de
   * estados sólo permite rechazar desde `pending_acceptance`) reembolsaba
   * la plata y RECIÉN DESPUÉS `transition` tiraba 409, dejando el pedido
   * reembolsado pero todavía `accepted` para siempre. Este test prueba que
   * eso ya no puede pasar: la validación de la transición corre ANTES de
   * tocar `payments` o llamar a Mercado Pago, dentro de la misma
   * transacción de `refundOrder`.
   */
  it('rechazar un pedido que ya está accepted no reembolsa (transición ilegal)', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-7',
      idempotencyKey: 'refund-k-7',
    });

    const res = await request(server)
      .post(`/admin/orders/${seeded.orderId}/reject`)
      .set(auth(staffToken));

    expect(res.status).toBe(409);
    expect(refund).not.toHaveBeenCalled();

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('approved');

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('accepted');
  });

  /**
   * Fix round 1, Critical 1 (segundo escenario traído por el review):
   * `pending_acceptance → cancelled` tampoco está en la máquina de estados
   * (sólo `accepted`/`ready`/`on_the_way` se pueden cancelar) — mismo
   * chequeo, mismo resultado: 409 sin tocar Mercado Pago ni `payments`.
   */
  it('cancelar un pedido que todavía está pending_acceptance no reembolsa (transición ilegal)', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.PENDING_ACCEPTANCE,
      mpPaymentId: 'mp-pay-8',
      idempotencyKey: 'refund-k-8',
    });

    const res = await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' });

    expect(res.status).toBe(409);
    expect(refund).not.toHaveBeenCalled();

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('approved');

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('pending_acceptance');
  });

  /**
   * Fix round 1, Important 2 (ruling del review, no una decisión propia):
   * un `pending` de Mercado Pago para el reembolso se trata IGUAL que
   * `approved` para `payments.status` (pasa a `refunded`, y la transición
   * SÍ ocurre) — pero `refunds.status` guarda el valor real (`pending`),
   * para que una reconciliación posterior distinga un reembolso completado
   * de uno todavía en camino.
   */
  it('si MP responde pending en el reembolso, el pedido igual se cancela', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-9',
      idempotencyKey: 'refund-k-9',
    });

    refund.mockResolvedValue({ id: 'mp-ref-9', status: 'pending' });

    await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' })
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('cancelled');

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('refunded');

    const [r] = await dataSource.query(
      `select status from refunds where payment_id = $1`,
      [seeded.paymentId],
    );
    expect(r.status).toBe('pending');
  });

  /**
   * Final review, Important 2: el estado del reembolso es un `string`
   * abierto (el SDK oficial documenta `in_process`, entre otros). Cualquier
   * valor que no sea exactamente `rejected` cuenta como "Mercado Pago
   * aceptó": el pedido se cancela y el valor crudo queda en `refunds.status`
   * — antes, el enum de la columna hacía fallar ese update y se revertía
   * todo con la plata ya saliendo del lado de Mercado Pago.
   */
  it.each([
    ['in_process', 'mp-pay-12', 'refund-k-12'],
    ['un estado que Mercado Pago agregue mañana', 'mp-pay-13', 'refund-k-13'],
  ])('si MP responde %s en el reembolso, el pedido igual se cancela', async (label, mpPaymentId, key) => {
    const mpStatus = label === 'in_process' ? 'in_process' : 'some_future_status';
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId,
      idempotencyKey: key,
    });

    refund.mockResolvedValue({ id: `mp-ref-${key}`, status: mpStatus });

    await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' })
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('cancelled');

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('refunded');

    const [r] = await dataSource.query(
      `select status, mp_refund_id from refunds where payment_id = $1`,
      [seeded.paymentId],
    );
    expect(r).toMatchObject({ status: mpStatus, mp_refund_id: `mp-ref-${key}` });
  });

  it('si MP responde rejected (exacto) en el reembolso, se revierte todo con 502', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-14',
      idempotencyKey: 'refund-k-14',
    });

    refund.mockResolvedValue({ id: 'mp-ref-14', status: 'rejected' });

    const res = await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' });
    expect(res.status).toBe(502);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('accepted');
    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('approved');
    const filas = await dataSource.query(`select id from refunds where payment_id = $1`, [
      seeded.paymentId,
    ]);
    expect(filas).toHaveLength(0);
  });

  /**
   * Fix round 1, Important 3: los tests de "doble cancel"/"doble reject"
   * de arriba nunca llegan a ejercitar el guard de `refundOrder` contra un
   * pago YA `refunded` — en esos tests, la segunda llamada ya ve
   * `paymentStatus: 'refunded'` desde el controller y ni siquiera llama a
   * `refundOrder`; el 409 sale de `transition` rechazando `cancelled →
   * cancelled`/`rejected → rejected`. Este test llama a `refundOrder`
   * DIRECTO (sacado del container de Nest, no vía HTTP) para poder dejar
   * `orders.status` en un estado que la máquina de estados SÍ dejaría
   * transicionar (`accepted`, que admite `cancelled`) mientras
   * `payments.status` ya está `refunded` por una vía distinta (seedeado a
   * mano) — así, si `refundOrder` tira 409, es por SU PROPIO guard interno
   * (`payment.status === REFUNDED`), no porque `lockForTransition` lo haya
   * frenado primero.
   */
  it('refundOrder rechaza un pago ya refunded aunque la transición en sí sería legal', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-10',
      idempotencyKey: 'refund-k-10',
    });

    await dataSource.query(`update payments set status = $1 where id = $2`, [
      PaymentStatus.REFUNDED,
      seeded.paymentId,
    ]);

    const paymentsService = app.get(PaymentsService);

    await expect(
      paymentsService.refundOrder(
        seeded.orderId,
        OrderStatus.CANCELLED,
        'x',
        adminUserId,
      ),
    ).rejects.toMatchObject({ status: 409 });

    expect(refund).not.toHaveBeenCalled();

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('accepted');

    const [p] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(p.status).toBe('refunded');
  });

  /**
   * Final review, Important 1: el guard de monotonicidad de `reconcile`
   * sólo protegía `approved`. Después de un reembolso real (vía la API, no
   * seedeado), una reentrega del webhook que todavía ve el pago `approved`
   * en Mercado Pago — o un sync del cliente — no puede volver a pisar
   * `payments.status`.
   */
  it('un webhook o un sync que llega después del reembolso no pisa refunded', async () => {
    const seeded = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-11',
      idempotencyKey: 'refund-k-11',
    });

    refund.mockResolvedValue({ id: 'mp-ref-11', status: 'approved' });
    await request(server)
      .post(`/admin/orders/${seeded.orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'x' })
      .expect(200);

    const pagoAprobadoEnMp = {
      id: 'mp-pay-11',
      status: 'approved',
      externalReference: seeded.orderId,
      amountCents: TOTAL_CENTS,
    };
    getPayment.mockResolvedValue(pagoAprobadoEnMp);
    findPaymentByExternalReference.mockResolvedValue(pagoAprobadoEnMp);

    await request(server)
      .post('/payments/mercadopago/webhook')
      .set(firmaValida('mp-pay-11'))
      .send({ type: 'payment', data: { id: 'mp-pay-11' } })
      .expect(200);
    expect(getPayment).toHaveBeenCalledWith('mp-pay-11');

    const [trasWebhook] = await dataSource.query(
      `select status, mp_payment_id from payments where id = $1`,
      [seeded.paymentId],
    );
    expect(trasWebhook).toMatchObject({ status: 'refunded', mp_payment_id: 'mp-pay-11' });

    // La entrega igual queda registrada (auditoría), y procesada.
    const eventos = await dataSource.query(
      `select processed from payment_events where payment_id = $1`,
      [seeded.paymentId],
    );
    expect(eventos).toEqual([{ processed: true }]);

    const paymentsService = app.get(PaymentsService);
    await expect(paymentsService.confirmFromProvider(seeded.orderId)).resolves.toBe(
      PaymentStatus.REFUNDED,
    );

    const [trasSync] = await dataSource.query(`select status from payments where id = $1`, [
      seeded.paymentId,
    ]);
    expect(trasSync.status).toBe('refunded');

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      seeded.orderId,
    ]);
    expect(o.status).toBe('cancelled');
  });
});
