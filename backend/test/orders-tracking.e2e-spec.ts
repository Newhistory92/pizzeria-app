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
import { OrderDto } from '../src/modules/orders/orders.service';

/**
 * Cuadrado propio de este archivo (ver el mismo comentario, y la misma
 * razón, en `orders-create.e2e-spec.ts`/`addresses.e2e-spec.ts`): no se
 * superpone con ninguno de los usados por esos archivos ni por
 * `store.e2e-spec.ts`/`zones.e2e-spec.ts`/`zones-admin.e2e-spec.ts`/
 * `dev-seed.ts`.
 *
 * Este archivo NO ejercita `OrdersService.createOrder` (eso ya lo cubre
 * `orders-create.e2e-spec.ts`): los pedidos se insertan directo por SQL,
 * ya con su snapshot armado a mano, porque lo que se prueba acá es
 * puramente la LECTURA (`findByIdFor`/`findForUser`) — no hace falta
 * pasar por `PricingService`/catálogo real para eso, y evita depender de
 * `business_hours`/`store_settings`.
 */
const SQUARE_TRACKING =
  'POLYGON((-68.680 -31.680, -68.680 -31.670, -68.670 -31.670, -68.670 -31.680, -68.680 -31.680))';
const TEST_POINT = { lat: -31.675, lng: -68.675 };

describe('Seguimiento del pedido para el cliente (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let customerId: string;
  let otroClienteId: string;
  let clienteMineId: string;
  let riderId: string;
  let otroRiderId: string;

  let customerToken: string;
  let otroClienteToken: string;
  let staffToken: string;
  let clienteMineToken: string;
  let riderToken: string;
  let otroRiderToken: string;

  let zoneId: string;
  let addressId: string;
  let addressMineId: string;

  let orderId: string;
  let pendingPaymentId: string;
  let orderSinRider: string;
  let masNuevo: string;
  let masViejo: string;
  let enCaminoId: string;
  let entregadoId: string;
  let entregadoACalificarId: string;
  let sinHistorialId: string;

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdUserIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /** Firma un JWT exactamente como `AuthService.issueAccessToken`. */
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

  const seedAddress = async (
    userId: string,
    formattedAddress: string,
    referenceNote: string | null,
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, $4, $5, $6)
       returning id`,
      [userId, TEST_POINT.lat, TEST_POINT.lng, formattedAddress, referenceNote, zoneId],
    );
    createdAddressIds.push(row.id);
    return row.id;
  };

  interface SeedOrderOptions {
    userId: string;
    address: { formattedAddress: string; referenceNote: string | null };
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    idempotencyKey: string;
    createdAt: Date;
    productNameSnapshot: string;
  }

  /**
   * Inserta un pedido completo (pedido + 1 ítem + 1 mitad `full` + 1 pago)
   * directo por SQL, con su snapshot ya armado — mismo esquema que
   * `OrdersService.createOrder` inserta, pero sin pasar por el servicio.
   */
  const seedOrder = async (opts: SeedOrderOptions): Promise<string> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at, created_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       returning id`,
      [
        opts.userId,
        addressId,
        opts.address.formattedAddress,
        opts.address.referenceNote,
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
        opts.createdAt,
      ],
    );
    const orderId = order.id;
    createdOrderIds.push(orderId);

    const [item] = await dataSource.query(
      `insert into order_items (order_id, size_name_snapshot, crust_name_snapshot, unit_price_snapshot_cents, quantity)
       values ($1, 'Grande', 'Común', 720000, 1)
       returning id`,
      [orderId],
    );

    await dataSource.query(
      `insert into order_item_halves (order_item_id, half, product_name_snapshot, price_snapshot_cents)
       values ($1, 'full', $2, 720000)`,
      [item.id, opts.productNameSnapshot],
    );

    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, $3, $4, null, $5)`,
      [orderId, PaymentMethod.CASH, opts.paymentStatus, 870000, opts.idempotencyKey],
    );

    return orderId;
  };

  /**
   * Inserta filas de `order_status_history` para `orderId`, una por cada
   * status de `statuses`, con `created_at` estrictamente creciente (1
   * segundo de separación) a partir de `baseTime` — así el test de orden
   * cronológico no depende de que Postgres resuelva `now()` con suficiente
   * resolución entre inserts consecutivos.
   */
  const seedStatusHistory = async (
    orderId: string,
    statuses: OrderStatus[],
    baseTime: Date,
  ): Promise<void> => {
    for (let i = 0; i < statuses.length; i++) {
      const at = new Date(baseTime.getTime() + i * 1000);
      await dataSource.query(
        `insert into order_status_history (order_id, status, changed_by_user_id, created_at)
         values ($1, $2, null, $3)`,
        [orderId, statuses[i], at],
      );
    }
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

    customerId = await seedUser('cliente-tracking@gmail.com', 'g-tracking-1');
    otroClienteId = await seedUser('otro-tracking@gmail.com', 'g-tracking-2');
    clienteMineId = await seedUser('mine-tracking@gmail.com', 'g-tracking-3');

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-tracking@gmail.com');
    otroClienteToken = signToken(otroClienteId, UserRole.CUSTOMER, 'otro-tracking@gmail.com');
    clienteMineToken = signToken(clienteMineId, UserRole.CUSTOMER, 'mine-tracking@gmail.com');
    // El `sub` de un token de staff nunca se usa para filtrar pedidos (ver
    // `findByIdFor`): no hace falta que exista una fila en `users` para él,
    // sólo que `staff_allowed_emails` lo reconozca (lo que hace
    // `RolesGuard` en cada request para roles no-`customer`).
    staffToken = signToken('staff-tracking-sub', UserRole.STAFF, 'staff-tracking@pizzeria.com');
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'staff', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      ['staff-tracking@pizzeria.com'],
    );

    // El repartidor necesita, además del token, una fila real en `users`
    // (el `riderToken` usa `riderId` como `sub`, a diferencia del
    // `staffToken` de arriba): `orders.rider_id` tiene FK contra
    // `users.id` (no contra `riders.user_id` — esa es la FK de
    // `deliveries.rider_id`, que este archivo nunca toca, así que no hace
    // falta una fila en `riders` acá). `RolesGuard` revalida cualquier rol
    // no-`customer` contra `staff_allowed_emails` en cada request, así que
    // también hace falta esa fila con `role = 'rider'`.
    riderId = await seedUser('rider-tracking@gmail.com', 'g-tracking-rider', UserRole.RIDER);
    otroRiderId = await seedUser(
      'otro-rider-tracking@gmail.com',
      'g-tracking-otro-rider',
      UserRole.RIDER,
    );
    riderToken = signToken(riderId, UserRole.RIDER, 'rider-tracking@gmail.com');
    otroRiderToken = signToken(
      otroRiderId,
      UserRole.RIDER,
      'otro-rider-tracking@gmail.com',
    );
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'rider', true), ($2, 'rider', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      ['rider-tracking@gmail.com', 'otro-rider-tracking@gmail.com'],
    );

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro tracking', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_TRACKING],
    );
    zoneId = zone.id;

    addressId = await seedAddress(customerId, 'Av. Libertador 1234', 'Timbre 2B');
    addressMineId = await seedAddress(clienteMineId, 'Otra dirección', null);

    const now = new Date();
    const haceUnMinuto = new Date(now.getTime() - 60_000);

    orderId = await seedOrder({
      userId: customerId,
      address: { formattedAddress: 'Av. Libertador 1234', referenceNote: 'Timbre 2B' },
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentStatus: PaymentStatus.PENDING,
      idempotencyKey: 'tracking-k-1',
      createdAt: now,
      productNameSnapshot: 'Napolitana',
    });

    pendingPaymentId = await seedOrder({
      userId: customerId,
      address: { formattedAddress: 'Av. Libertador 1234', referenceNote: 'Timbre 2B' },
      status: OrderStatus.PENDING_PAYMENT,
      paymentStatus: PaymentStatus.PENDING,
      idempotencyKey: 'tracking-k-2',
      createdAt: now,
      productNameSnapshot: 'Napolitana',
    });

    // `orderId` queda asignado a `riderId` (el repartidor "dueño" de los
    // tests de abajo); `orderSinRider` nunca tiene `rider_id` seteado.
    await dataSource.query(`update orders set rider_id = $1 where id = $2`, [
      riderId,
      orderId,
    ]);
    orderSinRider = pendingPaymentId;

    // Dos pedidos del cliente DEDICADO a "mine", y ningún otro: así la
    // igualdad exacta de IDs del test de abajo no depende de qué otros
    // pedidos haya en la base.
    masViejo = await seedOrder({
      userId: clienteMineId,
      address: { formattedAddress: 'Otra dirección', referenceNote: null },
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentStatus: PaymentStatus.PENDING,
      idempotencyKey: 'tracking-k-mas-viejo',
      createdAt: haceUnMinuto,
      productNameSnapshot: 'Napolitana',
    });
    masNuevo = await seedOrder({
      userId: clienteMineId,
      address: { formattedAddress: 'Otra dirección', referenceNote: null },
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentStatus: PaymentStatus.PENDING,
      idempotencyKey: 'tracking-k-mas-nuevo',
      createdAt: now,
      productNameSnapshot: 'Napolitana',
    });

    // Task 2 (rebanada 3, seguimiento): pedido "en camino" con su historial
    // completo, del más viejo al más nuevo, para los tests de
    // `statusHistory` de abajo.
    enCaminoId = await seedOrder({
      userId: customerId,
      address: { formattedAddress: 'Av. Libertador 1234', referenceNote: 'Timbre 2B' },
      status: OrderStatus.ON_THE_WAY,
      paymentStatus: PaymentStatus.PENDING,
      idempotencyKey: 'tracking-k-en-camino',
      createdAt: haceUnMinuto,
      productNameSnapshot: 'Napolitana',
    });
    await seedStatusHistory(
      enCaminoId,
      [
        OrderStatus.PENDING_ACCEPTANCE,
        OrderStatus.ACCEPTED,
        OrderStatus.READY,
        OrderStatus.ON_THE_WAY,
      ],
      haceUnMinuto,
    );

    // Dos pedidos `delivered` DISTINTOS para los dos tests de `rating`
    // (ruling 2 del pre-flight scan): compartir uno solo haría que el
    // segundo test dependiera del orden de ejecución de Jest dentro del
    // archivo.
    entregadoId = await seedOrder({
      userId: customerId,
      address: { formattedAddress: 'Av. Libertador 1234', referenceNote: 'Timbre 2B' },
      status: OrderStatus.DELIVERED,
      paymentStatus: PaymentStatus.APPROVED,
      idempotencyKey: 'tracking-k-entregado-sin-calificar',
      createdAt: now,
      productNameSnapshot: 'Napolitana',
    });
    entregadoACalificarId = await seedOrder({
      userId: customerId,
      address: { formattedAddress: 'Av. Libertador 1234', referenceNote: 'Timbre 2B' },
      status: OrderStatus.DELIVERED,
      paymentStatus: PaymentStatus.APPROVED,
      idempotencyKey: 'tracking-k-entregado-a-calificar',
      createdAt: now,
      productNameSnapshot: 'Napolitana',
    });

    // Pedido sin ninguna fila en `order_status_history` — el caso del
    // arreglo manual en la base (Task 1): `seedOrder` nunca inserta
    // historial, así que éste queda así por omisión; se lo nombra explícito
    // para que el test de abajo no dependa de ese detalle implícito.
    sinHistorialId = await seedOrder({
      userId: customerId,
      address: { formattedAddress: 'Av. Libertador 1234', referenceNote: 'Timbre 2B' },
      status: OrderStatus.PENDING_ACCEPTANCE,
      paymentStatus: PaymentStatus.PENDING,
      idempotencyKey: 'tracking-k-sin-historial',
      createdAt: now,
      productNameSnapshot: 'Napolitana',
    });
  });

  afterAll(async () => {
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
    await dataSource.query(
      `delete from staff_allowed_emails where email = any($1)`,
      [
        [
          'staff-tracking@pizzeria.com',
          'rider-tracking@gmail.com',
          'otro-rider-tracking@gmail.com',
        ],
      ],
    );
    await dataSource.query(`delete from users where id = any($1)`, [
      createdUserIds,
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('el dueño ve su pedido con el ETA de la zona y los items del snapshot', async () => {
    const res = await request(server).get(`/orders/${orderId}`).set(auth(customerToken));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ etaMinMinutes: 30, etaMaxMinutes: 45 });
    expect(res.body.items[0].halves[0].productNameSnapshot).toBe('Napolitana');
    expect(res.body.address.formattedAddress).toBe('Av. Libertador 1234');
  });

  it('un pedido de otro cliente no se ve', async () => {
    await request(server)
      .get(`/orders/${orderId}`)
      .set(auth(otroClienteToken))
      .expect(404);
  });

  it('staff puede ver cualquier pedido', async () => {
    await request(server)
      .get(`/orders/${orderId}`)
      .set(auth(staffToken))
      .expect(200);
  });

  it('el repartidor asignado ve su pedido', async () => {
    await request(server).get(`/orders/${orderId}`).set(auth(riderToken)).expect(200);
  });

  // Review Focus 1
  it('un repartidor no ve el pedido de otro repartidor', async () => {
    await request(server)
      .get(`/orders/${orderId}`)
      .set(auth(otroRiderToken))
      .expect(404);
  });

  // Review Focus 2
  it('un repartidor sin pedido asignado no ve ninguno', async () => {
    await request(server)
      .get(`/orders/${orderSinRider}`)
      .set(auth(riderToken))
      .expect(404);
  });

  it('el DTO no expone userId ni riderId', async () => {
    const res = await request(server).get(`/orders/${orderId}`).set(auth(customerToken));
    expect(res.body).not.toHaveProperty('userId');
    expect(res.body).not.toHaveProperty('riderId');
  });

  it('GET /orders/mine devuelve sólo los del token, más nuevo primero', async () => {
    const res = await request(server).get('/orders/mine').set(auth(clienteMineToken));
    expect(res.status).toBe(200);
    expect(res.body.map((o: OrderDto) => o.id)).toEqual([masNuevo, masViejo]);
  });

  it('un pedido esperando pago se informa como pendiente, nunca como pagado', async () => {
    const res = await request(server)
      .get(`/orders/${pendingPaymentId}`)
      .set(auth(customerToken));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'pending_payment',
      paymentStatus: 'pending',
    });
  });

  it('un pedido inexistente da 404', async () => {
    await request(server)
      .get('/orders/00000000-0000-0000-0000-000000000000')
      .set(auth(customerToken))
      .expect(404);
  });

  it('devuelve el historial de estados con su hora, del más viejo al más nuevo', async () => {
    const { body } = await request(server)
      .get(`/orders/${enCaminoId}`)
      .set(auth(customerToken))
      .expect(200);
    expect(body.statusHistory.map((e: { status: string }) => e.status)).toEqual([
      'pending_acceptance',
      'accepted',
      'ready',
      'on_the_way',
    ]);
    const horas = body.statusHistory.map((e: { at: string }) => Date.parse(e.at));
    expect(horas).toEqual([...horas].sort((a, b) => a - b));
  });

  it('el historial no expone quién movió el pedido', async () => {
    const { body } = await request(server)
      .get(`/orders/${enCaminoId}`)
      .set(auth(customerToken))
      .expect(200);
    expect(Object.keys(body.statusHistory[0]).sort()).toEqual(['at', 'status']);
  });

  it('devuelve el código de entrega', async () => {
    const { body } = await request(server)
      .get(`/orders/${enCaminoId}`)
      .set(auth(customerToken))
      .expect(200);
    expect(body.deliveryCode).toHaveLength(4);
  });

  it('devuelve rating null si el pedido no fue calificado', async () => {
    const { body } = await request(server)
      .get(`/orders/${entregadoId}`)
      .set(auth(customerToken))
      .expect(200);
    expect(body.rating).toBeNull();
  });

  it('devuelve la calificación una vez puesta', async () => {
    await request(server)
      .post(`/orders/${entregadoACalificarId}/rating`)
      .set(auth(customerToken))
      .send({ stars: 4, comment: 'muy rica' })
      .expect(201);
    const { body } = await request(server)
      .get(`/orders/${entregadoACalificarId}`)
      .set(auth(customerToken))
      .expect(200);
    expect(body.rating).toMatchObject({ stars: 4, comment: 'muy rica' });
    expect(Date.parse(body.rating.createdAt)).not.toBeNaN();
  });

  it('un pedido sin ninguna transición registrada devuelve historial vacío, no rompe', async () => {
    const { body } = await request(server)
      .get(`/orders/${sinHistorialId}`)
      .set(auth(customerToken))
      .expect(200);
    expect(body.statusHistory).toEqual([]);
  });
});
