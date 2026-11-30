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
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { EXPO_PUSH_CLIENT } from '../src/modules/notifications/expo-push.client';
import { createCatalogFixture, CatalogFixture } from './fixtures/catalog-fixtures';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e de `orders`/`payments`/`realtime`): este rango (lng [-68.880,-68.871],
 * lat [-31.880,-31.871]) no se superpone con ninguno de los usados por los
 * demás archivos e2e.
 */
const SQUARE_PUSH =
  'POLYGON((-68.880 -31.880, -68.880 -31.871, -68.871 -31.871, -68.871 -31.880, -68.880 -31.880))';
const TEST_POINT = { lat: -31.875, lng: -68.875 };
const TOTAL_CENTS = 870000;

const TOKEN_A = 'ExponentPushToken[order-push-a]';
const TOKEN_B = 'ExponentPushToken[order-push-b]';
const TOKEN_C = 'ExponentPushToken[order-push-c]';

describe('Push al cliente en cada cambio de estado del pedido (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;

  let send: jest.Mock;

  let customerId: string;
  let otroClienteId: string;
  let staffUserId: string;
  let customerToken: string;
  let otroClienteToken: string;
  let staffToken: string;

  let zoneId: string;
  let addressId: string;
  let orderId: string;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const staffEmails: string[] = [];
  const deviceTokens = [TOKEN_A, TOKEN_B, TOKEN_C];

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

  /** Inserta directo por SQL un pedido del dueño `customerId`, en el estado pedido. */
  const seedOrder = async (status: OrderStatus): Promise<string> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       returning id`,
      [
        customerId,
        addressId,
        'Av. Push 1',
        null,
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        status,
        720000,
        150000,
        0,
        TOTAL_CENTS,
        PaymentMethod.CASH,
        `push-${status}-${Date.now()}-${Math.random()}`,
      ],
    );
    const newOrderId = order.id;
    createdOrderIds.push(newOrderId);

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [newOrderId, status],
    );

    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, 'pending', $3, null, $4)`,
      [newOrderId, PaymentMethod.CASH, TOTAL_CENTS, `pay-push-${newOrderId}`],
    );

    return newOrderId;
  };

  /** Registra el token de push de `token` (dueño del JWT) y exige 201. */
  const registrarToken = (token: string, expoPushToken: string): Promise<request.Response> =>
    request(server)
      .post('/device-tokens')
      .set(auth(token))
      .send({ expoPushToken, platform: 'android' })
      .expect(201);

  /** Dispara la acción de staff sobre `id` (mismo auth que el resto del archivo). */
  const moverA = (id: string, accion: string): Promise<request.Response> =>
    request(server)
      .post(`/admin/orders/${id}/${accion}`)
      .set(auth(staffToken))
      .expect(200);

  /** Sondea `assertion` (sincrónica o asincrónica) hasta que no tire, o hasta `timeoutMs`. */
  const waitFor = async (
    assertion: () => void | Promise<void>,
    timeoutMs = 2000,
  ): Promise<void> => {
    const start = Date.now();
    for (;;) {
      try {
        await assertion();
        return;
      } catch (error) {
        if (Date.now() - start >= timeoutMs) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
  };

  /** Margen corto para confirmar la ausencia de un efecto asincrónico. */
  const esperarUnPoco = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 150));

  beforeAll(async () => {
    env = loadEnv();
    send = jest.fn().mockResolvedValue([]);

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
      .overrideProvider(EXPO_PUSH_CLIENT)
      .useValue({ send })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();
    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);

    customerId = await seedUser('cliente-push-estado@gmail.com', 'g-push-estado-1');
    otroClienteId = await seedUser(
      'otro-cliente-push-estado@gmail.com',
      'g-push-estado-2',
    );
    staffUserId = await seedUser(
      'staff-push-estado@pizzeria.com',
      'g-push-estado-staff',
      UserRole.STAFF,
    );

    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      'cliente-push-estado@gmail.com',
    );
    otroClienteToken = signToken(
      otroClienteId,
      UserRole.CUSTOMER,
      'otro-cliente-push-estado@gmail.com',
    );
    staffToken = signToken(
      staffUserId,
      UserRole.STAFF,
      'staff-push-estado@pizzeria.com',
    );
    await whitelistStaff('staff-push-estado@pizzeria.com', 'staff');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro push', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_PUSH],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Push 742', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  beforeEach(async () => {
    orderId = await seedOrder(OrderStatus.PENDING_ACCEPTANCE);
  });

  afterEach(async () => {
    send.mockReset();
    send.mockResolvedValue([]);
    await dataSource.query(`delete from device_tokens where expo_push_token = any($1)`, [
      deviceTokens,
    ]);
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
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

  it('manda push al dueño del pedido con el copy del estado', async () => {
    await registrarToken(customerToken, TOKEN_A);

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        to: TOKEN_A,
        title: '¡Tu pedido está en marcha!',
        body: 'Ya lo estamos preparando.',
        data: { orderId },
      }),
    ]);
  });

  it('el cuerpo de "en camino" lleva el ETA del pedido', async () => {
    orderId = await seedOrder(OrderStatus.READY);
    await registrarToken(customerToken, TOKEN_A);

    await moverA(orderId, 'on-the-way');

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0][0].body).toBe('Llega en 30 a 45 minutos.');
  });

  it('no manda push en un estado que no está en la tabla', async () => {
    orderId = await seedOrder(OrderStatus.ACCEPTED);
    await registrarToken(customerToken, TOKEN_A);

    await request(server)
      .post(`/admin/orders/${orderId}/ready`)
      .set(auth(staffToken))
      .expect(200);

    await esperarUnPoco();
    expect(send).not.toHaveBeenCalled();
  });

  // Final review, Important 2: un pedido en efectivo nace en
  // `pending_acceptance` sin haber cobrado nada — el copy de ese estado
  // ("Recibimos tu pago") es el de la otra forma de llegar ahí (la
  // aprobación del webhook de Mercado Pago). El evento de cocina para este
  // mismo call site ya está cubierto en
  // `realtime-events.e2e-spec.ts` ("un pedido en efectivo recién creado
  // emite kitchen:order-new"); acá sólo falta la mitad del push.
  it('un pedido en efectivo recién creado no manda push, aunque el dueño tenga token registrado', async () => {
    await registrarToken(customerToken, TOKEN_A);

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey: `push-cash-${Date.now()}-${Math.random()}`,
        addressId,
        paymentMethod: 'cash',
        items: [
          {
            sizeId: fixture.sizeIds.grande,
            crustId: fixture.crustIds.comun,
            quantity: 1,
            halves: [{ productId: fixture.productIds.napolitana }],
          },
        ],
      });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);

    await esperarUnPoco();
    expect(send).not.toHaveBeenCalled();
  });

  it('un cliente sin dispositivos registrados no genera ninguna llamada', async () => {
    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    await esperarUnPoco();
    expect(send).not.toHaveBeenCalled();
  });

  it('manda a todos los dispositivos activos del dueño, y a ningún otro', async () => {
    await registrarToken(customerToken, TOKEN_A);
    await registrarToken(customerToken, TOKEN_B);
    await registrarToken(otroClienteToken, TOKEN_C);
    await dataSource.query(
      `update device_tokens set active = false where expo_push_token = $1`,
      [TOKEN_B],
    );

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].map((m: { to: string }) => m.to)).toEqual([TOKEN_A]);
  });

  it('un ticket DeviceNotRegistered da de baja ese token', async () => {
    await registrarToken(customerToken, TOKEN_A);
    send.mockResolvedValue([
      { status: 'error', error: 'DeviceNotRegistered', message: 'no registrado' },
    ]);

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    await waitFor(async () => {
      const [row] = await dataSource.query(
        `select active from device_tokens where expo_push_token = $1`,
        [TOKEN_A],
      );
      expect(row.active).toBe(false);
    });
  });

  it('otros errores de ticket no dan de baja el token', async () => {
    await registrarToken(customerToken, TOKEN_A);
    send.mockResolvedValue([{ status: 'error', error: 'MessageRateExceeded', message: 'x' }]);

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    await esperarUnPoco();
    const [row] = await dataSource.query(
      `select active from device_tokens where expo_push_token = $1`,
      [TOKEN_A],
    );
    expect(row.active).toBe(true);
  });

  // Review Focus 4
  it('Expo caído no rompe el cambio de estado', async () => {
    await registrarToken(customerToken, TOKEN_A);
    send.mockRejectedValue(new Error('exp.host no responde'));

    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

    // Final review, Minor (bundled per el finding 5.1): antes este test sólo
    // chequeaba el estado del pedido, sin confirmar que el push se haya
    // intentado siquiera — pasaba igual aunque el push nunca se disparara.
    // `waitFor` sobre `send` cierra ese agujero: el mock sigue rechazando
    // (`send.mockRejectedValue` arriba), así que esto también prueba que el
    // rechazo no revierte nada.
    await waitFor(() => expect(send).toHaveBeenCalled());

    const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
    expect(o.status).toBe('accepted');
  });

  // Final review, Important 1: un Expo LENTO (no caído) no debe bloquear la
  // respuesta HTTP de un cambio de estado. `send` acá nunca resuelve dentro
  // de la vida del test — si `emitStatusChanged` todavía esperara el push
  // (como antes del fix), este request colgaría hasta el timeout de Jest en
  // vez de responder rápido.
  it('un Expo lento no bloquea la respuesta HTTP del cambio de estado', async () => {
    await registrarToken(customerToken, TOKEN_A);
    send.mockImplementation(() => new Promise(() => {
      /* nunca resuelve: simula un Expo que cuelga, no que está caído */
    }));

    const start = Date.now();
    await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);
    const elapsedMs = Date.now() - start;

    // 3s en vez de un valor más ajustado: sin el fix, esto cuelga hasta el
    // timeout de Jest (muy por encima de 3s), así que este margen ya
    // discrimina bien sin arriesgar un falso negativo en una corrida lenta.
    expect(elapsedMs).toBeLessThan(3000);
  });
});
