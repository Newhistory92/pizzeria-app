import 'dotenv/config';
import { createHmac } from 'crypto';
import { AddressInfo } from 'net';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { IoAdapter } from '@nestjs/platform-socket.io';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { getRepositoryToken } from '@nestjs/typeorm';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StoreHoursService } from '../src/modules/store/store-hours.service';
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { PaymentStatus } from '../src/modules/payments/entities/payment.entity';
import { MERCADO_PAGO_CLIENT } from '../src/modules/payments/mercado-pago.client';
import { OrderExpiryService } from '../src/modules/orders/order-expiry.service';
import { OrdersGateway } from '../src/modules/realtime/orders.gateway';
import { createCatalogFixture, CatalogFixture } from './fixtures/catalog-fixtures';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e de `orders`/`payments`/`realtime`): este rango (lng [-68.870,-68.860],
 * lat [-31.870,-31.860]) no se superpone con ninguno de los usados por los
 * demás archivos e2e.
 */
const SQUARE_EVENTS =
  'POLYGON((-68.870 -31.870, -68.870 -31.860, -68.860 -31.860, -68.860 -31.870, -68.870 -31.870))';
const TEST_POINT = { lat: -31.865, lng: -68.865 };
const TOTAL_CENTS = 870000;

describe('Emisión de eventos de tiempo real al cambiar el estado de un pedido (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let baseUrl: string;
  let fixture: CatalogFixture;
  let gateway: OrdersGateway;
  let expiry: OrderExpiryService;

  let createPreference: jest.Mock;
  let getPayment: jest.Mock;
  let refund: jest.Mock;

  let customerId: string;
  let staffUserId: string;
  let adminUserId: string;
  let customerToken: string;
  let staffToken: string;
  let adminToken: string;

  let zoneId: string;
  let addressId: string;

  let grande: string;
  let comun: string;
  let napolitana: string;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const staffEmails: string[] = [];
  const sockets: Socket[] = [];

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

  /** Pedido válido mínimo: 1 pizza grande napolitana, masa común. */
  const pedidoBase = (idempotencyKey: string): Record<string, unknown> => ({
    idempotencyKey,
    addressId,
    items: [
      { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
    ],
  });

  const pedidoEfectivo = (idempotencyKey: string): Record<string, unknown> => ({
    ...pedidoBase(idempotencyKey),
    paymentMethod: 'cash',
  });

  const pedidoMercadoPago = (idempotencyKey: string): Record<string, unknown> => ({
    ...pedidoBase(idempotencyKey),
    paymentMethod: 'mercadopago',
  });

  /** Inserta directo por SQL un pedido en el estado pedido, dueño `customerId`. */
  const seedOrder = async (opts: {
    status: OrderStatus;
    paymentMethod: PaymentMethod;
    idempotencyKey: string;
    expiresAt?: Date | null;
  }): Promise<string> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       returning id`,
      [
        customerId,
        addressId,
        'Av. Eventos 1',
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
        opts.paymentMethod,
        opts.idempotencyKey,
        opts.expiresAt ?? null,
      ],
    );
    const orderId = order.id;
    createdOrderIds.push(orderId);

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, opts.status],
    );

    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, $3, $4, null, $5)`,
      [
        orderId,
        opts.paymentMethod,
        opts.paymentMethod === PaymentMethod.CASH
          ? PaymentStatus.PENDING
          : PaymentStatus.APPROVED,
        TOTAL_CENTS,
        opts.idempotencyKey,
      ],
    );

    return orderId;
  };

  /** Mismo patrón que `payments-refund.e2e-spec.ts`: pedido de MP ya `approved`. */
  const seedPaidOrder = async (opts: {
    status: OrderStatus;
    mpPaymentId: string;
    idempotencyKey: string;
  }): Promise<string> => {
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
        'Av. Eventos 2',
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

    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key, mp_payment_id)
       values ($1, $2, $3, $4, null, $5, $6)`,
      [
        orderId,
        PaymentMethod.MERCADOPAGO,
        PaymentStatus.APPROVED,
        TOTAL_CENTS,
        opts.idempotencyKey,
        opts.mpPaymentId,
      ],
    );

    return orderId;
  };

  /** Firma válida del webhook: mismo helper que `payments-webhook.e2e-spec.ts`. */
  const firmaValida = (dataId: string): Record<string, string> => {
    const ts = Math.floor(Date.now() / 1000).toString();
    const manifest = `id:${dataId};request-id:req-1;ts:${ts};`;
    const v1 = createHmac('sha256', env.MP_WEBHOOK_SECRET)
      .update(manifest)
      .digest('hex');
    return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'req-1' };
  };

  const entregarWebhookAprobado = async (orderId: string): Promise<void> => {
    getPayment.mockResolvedValue({
      id: `mp-pay-${orderId}`,
      status: 'approved',
      externalReference: orderId,
      amountCents: TOTAL_CENTS,
    });
    await request(server)
      .post('/payments/mercadopago/webhook')
      .set(firmaValida(`mp-pay-${orderId}`))
      .send({ type: 'payment', data: { id: `mp-pay-${orderId}` } })
      .expect(200);
  };

  const connect = (token: string): Promise<Socket> => {
    const socket = io(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 2000,
    });
    sockets.push(socket);

    return new Promise((resolve, reject) => {
      let settled = false;
      socket.on('connect', () => {
        setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(socket);
          }
        }, 150);
      });
      socket.on('connect_error', (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      socket.on('disconnect', (reason: string) => {
        if (!settled) {
          settled = true;
          reject(new Error(reason));
        }
      });
    });
  };

  interface Ack {
    ok: boolean;
  }

  const subscribeOrder = (socket: Socket, orderIdToJoin: string): Promise<Ack> =>
    new Promise((resolve) => {
      socket.emit('subscribe:order', { orderId: orderIdToJoin }, (ack: Ack) => resolve(ack));
    });

  const subscribeKitchen = (socket: Socket): Promise<Ack> =>
    new Promise((resolve) => {
      socket.emit('subscribe:kitchen', (ack: Ack) => resolve(ack));
    });

  const connectAndSubscribeOrder = async (token: string, orderId: string): Promise<Socket> => {
    const socket = await connect(token);
    await subscribeOrder(socket, orderId);
    return socket;
  };

  const connectAndSubscribeKitchen = async (token: string): Promise<Socket> => {
    const socket = await connect(token);
    await subscribeKitchen(socket);
    return socket;
  };

  /** Espera `event` en `socket`, hasta `timeoutMs`; rechaza si no llega. */
  const nextEvent = (socket: Socket, event: string, timeoutMs = 1500): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        reject(new Error(`"${event}" nunca llegó`));
      }, timeoutMs);
      const onEvent = (data: unknown) => {
        clearTimeout(timer);
        resolve(data);
      };
      socket.once(event, onEvent);
    });

  /**
   * Corre `trigger` y espera hasta `timeoutMs` por `event` en `socket`.
   * Devuelve el payload recibido, o `null` si no llegó nada en ese margen.
   */
  const raceEvent = (
    socket: Socket,
    event: string,
    trigger: () => void,
    timeoutMs = 300,
  ): Promise<unknown | null> =>
    new Promise((resolve) => {
      const onEvent = (data: unknown) => {
        clearTimeout(timer);
        resolve(data);
      };
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        resolve(null);
      }, timeoutMs);
      socket.once(event, onEvent);
      trigger();
    });

  const noop = (): void => undefined;

  beforeAll(async () => {
    env = loadEnv();
    createPreference = jest.fn();
    getPayment = jest.fn();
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
        getPayment,
        findPaymentByExternalReference: jest.fn(),
        refund,
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await app.listen(0, '127.0.0.1');
    const serverAddress = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${serverAddress.port}`;

    gateway = moduleFixture.get(OrdersGateway);
    expiry = moduleFixture.get(OrderExpiryService);

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;

    customerId = await seedUser('cliente-eventos@gmail.com', 'g-eventos-1');
    staffUserId = await seedUser(
      'staff-eventos@pizzeria.com',
      'g-eventos-staff',
      UserRole.STAFF,
    );
    adminUserId = await seedUser(
      'admin-eventos@pizzeria.com',
      'g-eventos-admin',
      UserRole.ADMIN,
    );

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-eventos@gmail.com');
    staffToken = signToken(staffUserId, UserRole.STAFF, 'staff-eventos@pizzeria.com');
    adminToken = signToken(adminUserId, UserRole.ADMIN, 'admin-eventos@pizzeria.com');
    await whitelistStaff('staff-eventos@pizzeria.com', 'staff');
    await whitelistStaff('admin-eventos@pizzeria.com', 'admin');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro eventos', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_EVENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Siempre Viva 742', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    createPreference.mockReset();
    getPayment.mockReset();
    refund.mockReset();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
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
      await dataSource.query(`delete from orders where id = any($1)`, [createdOrderIds]);
    }
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from staff_allowed_emails where email = any($1)`, [
      staffEmails,
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [createdUserIds]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  it('aceptar un pedido emite a la sala del pedido y a cocina', async () => {
    const orderId = await seedOrder({
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentMethod: PaymentMethod.CASH,
      idempotencyKey: 'eventos-accept-1',
    });

    const cliente = await connectAndSubscribeOrder(customerToken, orderId);
    const cocina = await connectAndSubscribeKitchen(staffToken);

    // Los listeners se registran ANTES de disparar el trigger: el server
    // emite de forma síncrona mientras procesa el request, así que esperar
    // a que el request resuelva para recién ahí escuchar llegaría tarde.
    const eventoCliente = nextEvent(cliente, 'order:status');
    const eventoCocina = nextEvent(cocina, 'kitchen:order-updated');

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    await expect(eventoCliente).resolves.toMatchObject({
      id: orderId,
      status: 'accepted',
    });
    await expect(eventoCocina).resolves.toMatchObject({
      status: 'accepted',
    });
  });

  // Review Focus 3
  it('un pedido en efectivo recién creado emite kitchen:order-new', async () => {
    const cocina = await connectAndSubscribeKitchen(staffToken);
    const eventoCocina = nextEvent(cocina, 'kitchen:order-new');

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoEfectivo('eventos-cash-1'));
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);

    await expect(eventoCocina).resolves.toMatchObject({
      id: res.body.id,
      status: 'pending_acceptance',
    });
  });

  it('un pedido de Mercado Pago no emite a cocina hasta que el pago se aprueba', async () => {
    createPreference.mockResolvedValue({
      id: 'pref-eventos-1',
      initPoint: 'https://mp/checkout/pref-eventos-1',
    });
    const cocina = await connectAndSubscribeKitchen(staffToken);

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoMercadoPago('eventos-mp-1'));
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);

    expect(await raceEvent(cocina, 'kitchen:order-new', noop)).toBeNull();

    const eventoCocina = nextEvent(cocina, 'kitchen:order-new');
    await entregarWebhookAprobado(res.body.id);

    await expect(eventoCocina).resolves.toMatchObject({
      id: res.body.id,
      status: 'pending_acceptance',
    });
  });

  // Review Focus 2
  it('cancelar un pedido pago (que reembolsa) también emite', async () => {
    const orderPagoId = await seedPaidOrder({
      status: OrderStatus.ACCEPTED,
      mpPaymentId: 'mp-pay-cancel-1',
      idempotencyKey: 'eventos-cancel-1',
    });
    refund.mockResolvedValue({ id: 'mp-ref-eventos-1', status: 'approved' });

    const cliente = await connectAndSubscribeOrder(customerToken, orderPagoId);
    const cocina = await connectAndSubscribeKitchen(staffToken);
    const eventoCliente = nextEvent(cliente, 'order:status');
    const eventoCocina = nextEvent(cocina, 'kitchen:order-updated');

    await request(server)
      .post(`/admin/orders/${orderPagoId}/cancel`)
      .set(auth(adminToken))
      .send({ reason: 'Sin stock' })
      .expect(200);

    await expect(eventoCliente).resolves.toMatchObject({
      status: 'cancelled',
    });
    await expect(eventoCocina).resolves.toMatchObject({
      status: 'cancelled',
    });
  });

  it('la expiración por el job también emite', async () => {
    const pendingPaymentId = await seedOrder({
      status: OrderStatus.PENDING_PAYMENT,
      paymentMethod: PaymentMethod.MERCADOPAGO,
      idempotencyKey: 'eventos-expiry-1',
      expiresAt: new Date(Date.now() - 60_000),
    });

    const cliente = await connectAndSubscribeOrder(customerToken, pendingPaymentId);

    // Mismo motivo que el resto de los tests de este archivo (ver el
    // comentario del primer test): el listener se registra ANTES de
    // disparar el trigger. Antes de Task 6, `emitStatusChanged` resolvía sin
    // ningún I/O adicional después de emitir por socket, así que el test
    // ganaba la carrera por pura casualidad aun registrando el listener
    // después del trigger; Task 6 agrega un `await` real (la consulta de
    // `device_tokens`) que le da lugar al event loop para que el cliente ya
    // reciba el evento antes de que el test llegue a escucharlo, perdiendo
    // esa carrera. Registrar antes elimina la dependencia de esa carrera.
    const eventoCliente = nextEvent(cliente, 'order:status');

    await expiry.expireStalePendingPayments(new Date());

    await expect(eventoCliente).resolves.toMatchObject({
      status: 'expired',
    });
  });

  it('la sala de un pedido no recibe eventos de otro', async () => {
    const orderId = await seedOrder({
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentMethod: PaymentMethod.CASH,
      idempotencyKey: 'eventos-aislado-1',
    });
    const otroOrderId = await seedOrder({
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentMethod: PaymentMethod.CASH,
      idempotencyKey: 'eventos-aislado-2',
    });

    const cliente = await connectAndSubscribeOrder(customerToken, orderId);

    const trigger = (): void => {
      void request(server)
        .post(`/admin/orders/${otroOrderId}/accept`)
        .set(auth(staffToken))
        .expect(200);
    };

    expect(await raceEvent(cliente, 'order:status', trigger)).toBeNull();
  });

  it('un gateway caído no rompe la transición', async () => {
    const orderId = await seedOrder({
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentMethod: PaymentMethod.CASH,
      idempotencyKey: 'eventos-gateway-caido-1',
    });

    jest.spyOn(gateway, 'emitToOrder').mockImplementation(() => {
      throw new Error('socket roto');
    });

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
    expect(o.status).toBe('accepted');
  });
});
