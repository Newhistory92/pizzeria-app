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
 * Cuadrado propio de este archivo (ver el mismo comentario en
 * `orders-kitchen.e2e-spec.ts`/`orders-tracking.e2e-spec.ts`): no se
 * superpone con ninguno de los usados por esos archivos ni por
 * `store.e2e-spec.ts`/`zones.e2e-spec.ts`/`zones-admin.e2e-spec.ts`/
 * `addresses.e2e-spec.ts`/`dev-seed.ts`.
 *
 * Task 7: repartidor y cobro en efectivo, asignados/sellados desde el
 * dashboard (no hay pantallas de repartidor en el MVP).
 */
const SQUARE_DELIVERY =
  'POLYGON((-68.800 -31.800, -68.800 -31.790, -68.790 -31.790, -68.790 -31.800, -68.800 -31.800))';
const TEST_POINT = { lat: -31.795, lng: -68.795 };

describe('Repartidor y cobro en efectivo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let customerId: string;
  let staffUserId: string;
  let riderUserId: string;

  let customerToken: string;
  let staffToken: string;

  let zoneId: string;
  let addressId: string;

  let orderId: string;
  let orderMpId: string;
  let orderSinRepartidorId: string;
  let orderSinCodigoId: string;

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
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

  const whitelistStaff = async (email: string, role: 'admin' | 'staff' | 'rider'): Promise<void> => {
    staffEmails.push(email);
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  const seedAddress = async (
    userId: string,
    formattedAddress: string,
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, $4, null, $5)
       returning id`,
      [userId, TEST_POINT.lat, TEST_POINT.lng, formattedAddress, zoneId],
    );
    createdAddressIds.push(row.id);
    return row.id;
  };

  interface SeedOrderOptions {
    userId: string;
    status: OrderStatus;
    idempotencyKey: string;
    paymentMethod?: PaymentMethod;
  }

  /**
   * Inserta un pedido completo (pedido + 1 ítem + 1 mitad `full` + 1 pago +
   * la primera fila de `order_status_history`), directo por SQL — mismo
   * patrón que `orders-kitchen.e2e-spec.ts`.
   */
  const seedOrder = async (opts: SeedOrderOptions): Promise<string> => {
    const paymentMethod = opts.paymentMethod ?? PaymentMethod.CASH;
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
        'Av. Delivery 1',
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
        paymentMethod,
        opts.idempotencyKey,
        null,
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
       values ($1, 'full', 'Napolitana', 720000)`,
      [item.id],
    );

    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
       values ($1, $2, $3, $4, null, $5)`,
      [orderId, paymentMethod, PaymentStatus.PENDING, 870000, opts.idempotencyKey],
    );

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, opts.status],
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

    customerId = await seedUser('cliente-delivery@gmail.com', 'g-delivery-1');
    staffUserId = await seedUser(
      'staff-delivery@pizzeria.com',
      'g-delivery-staff',
      UserRole.STAFF,
    );
    riderUserId = await seedUser(
      'rider-delivery@pizzeria.com',
      'g-delivery-rider',
      UserRole.RIDER,
    );

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-delivery@gmail.com');
    staffToken = signToken(staffUserId, UserRole.STAFF, 'staff-delivery@pizzeria.com');
    await whitelistStaff('staff-delivery@pizzeria.com', 'staff');
    // Revisión final (Important, finding 4): `OrdersService.assignRider`
    // ahora exige que el repartidor siga activo en `staff_allowed_emails`
    // (mismo criterio que `RidersService.create`/`list()`) — este rider se
    // siembra insertando directo en `riders`, no vía `RidersService.create`
    // (que ya hubiera exigido esto), así que sin esta línea quedaba en un
    // estado que en la vida real no puede darse: repartidor con fila en
    // `riders` pero sin whitelist.
    await whitelistStaff('rider-delivery@pizzeria.com', 'rider');

    await dataSource.query(
      `insert into riders (user_id, vehicle_type, available) values ($1, 'moto', true)`,
      [riderUserId],
    );

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro delivery', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_DELIVERY],
    );
    zoneId = zone.id;

    addressId = await seedAddress(customerId, 'Av. Delivery 1');

    orderId = await seedOrder({
      userId: customerId,
      status: OrderStatus.READY,
      idempotencyKey: 'delivery-k-efectivo',
    });
    orderMpId = await seedOrder({
      userId: customerId,
      status: OrderStatus.ACCEPTED,
      idempotencyKey: 'delivery-k-mp',
      paymentMethod: PaymentMethod.MERCADOPAGO,
    });
    orderSinRepartidorId = await seedOrder({
      userId: customerId,
      status: OrderStatus.READY,
      idempotencyKey: 'delivery-k-sin-repartidor',
    });
    // Task 3: pedido propio para el test "el dashboard entrega sin código" —
    // nunca reusar `orderId`/`orderSinRepartidorId` (otros tests ya los
    // dejan en `delivered`, un estado terminal sin salida).
    orderSinCodigoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.READY,
      idempotencyKey: 'delivery-k-sin-codigo',
    });
  });

  afterAll(async () => {
    // Task 6/7 del plan de marketing: `loyalty_redemptions`/
    // `loyalty_stamp_events` tienen FK `on delete no action` hacia `orders`
    // (el otorgamiento de `grantForDelivered` en "marcar en camino...
    // entregado" las siembra) — tienen que borrarse ANTES de los pedidos,
    // mismo motivo que `orders-discounts.e2e-spec.ts`/`loyalty.e2e-spec.ts`.
    await dataSource.query(
      `delete from loyalty_redemptions where order_id = any($1)`,
      [createdOrderIds],
    );
    await dataSource.query(
      `delete from loyalty_stamp_events where order_id = any($1)`,
      [createdOrderIds],
    );
    await dataSource.query(`delete from deliveries where order_id = any($1)`, [
      createdOrderIds,
    ]);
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
    await dataSource.query(`delete from addresses where id = any($1)`, [
      createdAddressIds,
    ]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from riders where user_id = $1`, [riderUserId]);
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

  it('asignar un repartidor crea la fila de deliveries y lo guarda en el pedido', async () => {
    await request(server).post(`/admin/orders/${orderId}/assign-rider`)
      .set(auth(staffToken)).send({ riderUserId }).expect(200);
    const [d] = await dataSource.query(
      `select rider_id, assigned_at from deliveries where order_id = $1`,
      [orderId],
    );
    expect(d.rider_id).toBe(riderUserId);
    expect(d.assigned_at).not.toBeNull();
    const [o] = await dataSource.query(`select rider_id from orders where id = $1`, [orderId]);
    expect(o.rider_id).toBe(riderUserId);
  });

  it('marcar en camino sella picked_up_at y entregado sella delivered_at', async () => {
    await request(server).post(`/admin/orders/${orderId}/on-the-way`).set(auth(staffToken)).expect(200);
    await request(server).post(`/admin/orders/${orderId}/delivered`).set(auth(staffToken)).expect(200);
    const [d] = await dataSource.query(
      `select picked_up_at, delivered_at from deliveries where order_id = $1`,
      [orderId],
    );
    expect(d.picked_up_at).not.toBeNull();
    expect(d.delivered_at).not.toBeNull();
  });

  // Task 3 (rebanada 3, seguimiento): el código de entrega (`orders.delivery_code`,
  // Task 1) sólo lo exige el endpoint del repartidor (`rider-orders.e2e-spec.ts`)
  // — este fija lo contrario, el dashboard sigue entregando sin pedir nada,
  // como salida para cuando el cliente no tiene el código a mano o se quedó
  // sin batería.
  it('el dashboard entrega sin código, que es la salida cuando el cliente no lo tiene', async () => {
    await request(server).post(`/admin/orders/${orderSinCodigoId}/on-the-way`)
      .set(auth(staffToken)).expect(200);
    const { body } = await request(server).post(`/admin/orders/${orderSinCodigoId}/delivered`)
      .set(auth(staffToken)).send({}).expect(200);
    expect(body.status).toBe('delivered');
  });

  it('un usuario que no es repartidor no se puede asignar', async () => {
    const res = await request(server).post(`/admin/orders/${orderId}/assign-rider`)
      .set(auth(staffToken)).send({ riderUserId: customerId });
    expect(res.status).toBe(400);
  });

  it('marcar el efectivo como cobrado aprueba el pago', async () => {
    await request(server).post(`/admin/orders/${orderId}/cash-collected`).set(auth(staffToken)).expect(200);
    const [p] = await dataSource.query(`select status from payments where order_id = $1`, [orderId]);
    expect(p.status).toBe('approved');
  });

  it('un pedido en efectivo queda con comisión cero, no desconocida', async () => {
    await request(server).post(`/admin/orders/${orderId}/cash-collected`).set(auth(staffToken)).expect(200);
    const [pago] = await dataSource.query(
      `select status, fee_cents, net_received_cents, amount_cents from payments where order_id = $1`,
      [orderId],
    );
    expect(pago).toMatchObject({ status: 'approved', fee_cents: 0 });
    expect(pago.net_received_cents).toBe(pago.amount_cents);
  });

  it('no se puede marcar cobrado un pedido de Mercado Pago', async () => {
    const res = await request(server).post(`/admin/orders/${orderMpId}/cash-collected`).set(auth(staffToken));
    expect(res.status).toBe(400);
  });

  it('un cliente no puede asignar repartidor ni marcar cobrado', async () => {
    await request(server).post(`/admin/orders/${orderId}/assign-rider`)
      .set(auth(customerToken)).send({ riderUserId }).expect(403);
    await request(server).post(`/admin/orders/${orderId}/cash-collected`)
      .set(auth(customerToken)).expect(403);
  });

  it('asignar repartidor en un pedido inexistente responde 404', async () => {
    const res = await request(server).post(`/admin/orders/00000000-0000-0000-0000-000000000000/assign-rider`)
      .set(auth(staffToken)).send({ riderUserId });
    expect(res.status).toBe(404);
  });

  it('un pedido sin repartidor asignado se puede entregar igual (lo retira el propio local)', async () => {
    await request(server).post(`/admin/orders/${orderSinRepartidorId}/on-the-way`)
      .set(auth(staffToken)).expect(200);
    await request(server).post(`/admin/orders/${orderSinRepartidorId}/delivered`)
      .set(auth(staffToken)).expect(200);
    const [o] = await dataSource.query(`select status from orders where id = $1`, [orderSinRepartidorId]);
    expect(o.status).toBe('delivered');
    const rows = await dataSource.query(`select * from deliveries where order_id = $1`, [orderSinRepartidorId]);
    expect(rows).toHaveLength(0);
  });
});
