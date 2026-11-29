import 'dotenv/config';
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

/**
 * Cuadrado propio de este archivo (mismo patrón que `orders-tracking.e2e-spec.ts`):
 * no se superpone con ninguno de los usados por los demás specs e2e.
 *
 * Igual que `orders-tracking.e2e-spec.ts`, los pedidos se insertan directo
 * por SQL con su snapshot ya armado: lo que se prueba acá es puramente
 * `POST /orders/:id/rating`, no `OrdersService.createOrder`.
 */
const SQUARE_RATING =
  'POLYGON((-68.780 -31.780, -68.780 -31.770, -68.770 -31.770, -68.770 -31.780, -68.780 -31.780))';
const TEST_POINT = { lat: -31.775, lng: -68.775 };

describe('Calificación rápida del pedido entregado (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let customerId: string;
  let otroClienteId: string;

  let customerToken: string;
  let otroClienteToken: string;

  let zoneId: string;
  let addressId: string;

  let entregadoId: string;
  let enCaminoId: string;
  let otroEntregadoId: string;

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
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

  interface SeedOrderOptions {
    userId: string;
    status: OrderStatus;
    idempotencyKey: string;
  }

  const seedOrder = async (opts: SeedOrderOptions): Promise<string> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       returning id`,
      [
        opts.userId,
        addressId,
        'Av. Rating 1234',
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
        870000,
        PaymentMethod.CASH,
        opts.idempotencyKey,
        null,
      ],
    );
    const orderId = order.id;
    createdOrderIds.push(orderId);

    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, $3, $4, null, $5)`,
      [orderId, PaymentMethod.CASH, PaymentStatus.APPROVED, 870000, opts.idempotencyKey],
    );

    return orderId;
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

    customerId = await seedUser('cliente-rating@gmail.com', 'g-rating-1');
    otroClienteId = await seedUser('otro-rating@gmail.com', 'g-rating-2');

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-rating@gmail.com');
    otroClienteToken = signToken(otroClienteId, UserRole.CUSTOMER, 'otro-rating@gmail.com');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro rating', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_RATING],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Rating 1234', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
    createdAddressIds.push(addressId);

    entregadoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.DELIVERED,
      idempotencyKey: 'rating-k-entregado',
    });
    enCaminoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.ON_THE_WAY,
      idempotencyKey: 'rating-k-en-camino',
    });
    otroEntregadoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.DELIVERED,
      idempotencyKey: 'rating-k-otro-entregado',
    });
  });

  afterAll(async () => {
    await dataSource.query(`delete from order_ratings where order_id = any($1)`, [
      createdOrderIds,
    ]);
    await dataSource.query(`delete from payments where order_id = any($1)`, [
      createdOrderIds,
    ]);
    await dataSource.query(`delete from orders where id = any($1)`, [
      createdOrderIds,
    ]);
    await dataSource.query(`delete from addresses where id = any($1)`, [
      createdAddressIds,
    ]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = any($1)`, [
      createdUserIds,
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('el dueño califica su pedido entregado', async () => {
    const res = await request(server)
      .post(`/orders/${entregadoId}/rating`)
      .set(auth(customerToken))
      .send({ stars: 5, comment: 'Llegó caliente' });
    expect(res.status).toBe(201);
    const [r] = await dataSource.query(
      `select stars, comment, user_id from order_ratings where order_id = $1`,
      [entregadoId],
    );
    expect(r).toMatchObject({
      stars: 5,
      comment: 'Llegó caliente',
      user_id: customerId,
    });
  });

  it('no se puede calificar dos veces el mismo pedido', async () => {
    await request(server)
      .post(`/orders/${entregadoId}/rating`)
      .set(auth(customerToken))
      .send({ stars: 4 });
    const segundo = await request(server)
      .post(`/orders/${entregadoId}/rating`)
      .set(auth(customerToken))
      .send({ stars: 1 });
    expect(segundo.status).toBe(409);
    const filas = await dataSource.query(
      `select id from order_ratings where order_id = $1`,
      [entregadoId],
    );
    expect(filas).toHaveLength(1);
  });

  it('no se puede calificar un pedido que todavía no se entregó', async () => {
    const res = await request(server)
      .post(`/orders/${enCaminoId}/rating`)
      .set(auth(customerToken))
      .send({ stars: 5 });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/entregado/i);
  });

  it('un pedido ajeno no se puede calificar', async () => {
    await request(server)
      .post(`/orders/${entregadoId}/rating`)
      .set(auth(otroClienteToken))
      .send({ stars: 5 })
      .expect(404);
  });

  it.each([0, 6, 2.5])('rechaza %s estrellas', async (stars) => {
    const res = await request(server)
      .post(`/orders/${otroEntregadoId}/rating`)
      .set(auth(customerToken))
      .send({ stars });
    expect(res.status).toBe(400);
  });
});
