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
import { OrderDto, OrdersService } from '../src/modules/orders/orders.service';

/**
 * Cuadrado propio de este archivo (ver el mismo comentario, y la misma
 * razón, en `orders-tracking.e2e-spec.ts`/`orders-create.e2e-spec.ts`): no
 * se superpone con ninguno de los usados por esos archivos ni por el resto
 * de los specs e2e.
 *
 * Mismo criterio que `orders-tracking.e2e-spec.ts`: los pedidos se insertan
 * directo por SQL, ya con su snapshot armado a mano, porque lo que se
 * prueba acá es puramente la LECTURA (`findForRider`) — no hace falta pasar
 * por `PricingService`/catálogo real para eso.
 */
const SQUARE_RIDER_ORDERS =
  'POLYGON((-68.820 -31.820, -68.820 -31.810, -68.810 -31.810, -68.810 -31.820, -68.820 -31.820))';
const TEST_POINT = { lat: -31.815, lng: -68.815 };

describe('Lista de pedidos del repartidor (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let customerId: string;
  let riderId: string;
  let otroRiderId: string;

  let customerToken: string;
  let staffToken: string;
  let adminToken: string;
  let riderToken: string;
  let otroRiderToken: string;

  let zoneId: string;
  let addressId: string;

  let pedidoReady: string;
  let pedidoEnCamino: string;
  let pedidoAccepted: string;
  let pedidoEntregado: string;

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
    riderUserId: string | null;
    status: OrderStatus;
    idempotencyKey: string;
    createdAt: Date;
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
         payment_method, idempotency_key, expires_at, created_at, rider_id
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       returning id`,
      [
        opts.userId,
        addressId,
        'Av. Rivadavia 500',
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
        opts.createdAt,
        opts.riderUserId,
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

    customerId = await seedUser('cliente-rider-orders@gmail.com', 'g-rider-orders-1');
    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      'cliente-rider-orders@gmail.com',
    );

    // El `sub` de un token de staff/admin nunca se usa para filtrar pedidos:
    // no hace falta que exista una fila en `users` para ellos, sólo que
    // `staff_allowed_emails` los reconozca (lo que hace `RolesGuard` en cada
    // request para roles no-`customer`).
    staffToken = signToken(
      'staff-rider-orders-sub',
      UserRole.STAFF,
      'staff-rider-orders@pizzeria.com',
    );
    adminToken = signToken(
      'admin-rider-orders-sub',
      UserRole.ADMIN,
      'admin-rider-orders@pizzeria.com',
    );
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'staff', true), ($2, 'admin', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      ['staff-rider-orders@pizzeria.com', 'admin-rider-orders@pizzeria.com'],
    );

    // El repartidor necesita, además del token, una fila real en `users`
    // (el `riderToken` usa `riderId` como `sub`) y una fila en `riders`,
    // porque `orders.rider_id` tiene FK contra `riders.user_id`. `RolesGuard`
    // revalida cualquier rol no-`customer` contra `staff_allowed_emails` en
    // cada request, así que también hace falta esa fila con `role = 'rider'`.
    riderId = await seedUser(
      'rider-rider-orders@gmail.com',
      'g-rider-orders-rider',
      UserRole.RIDER,
    );
    otroRiderId = await seedUser(
      'otro-rider-rider-orders@gmail.com',
      'g-rider-orders-otro-rider',
      UserRole.RIDER,
    );
    riderToken = signToken(riderId, UserRole.RIDER, 'rider-rider-orders@gmail.com');
    otroRiderToken = signToken(
      otroRiderId,
      UserRole.RIDER,
      'otro-rider-rider-orders@gmail.com',
    );
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'rider', true), ($2, 'rider', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      ['rider-rider-orders@gmail.com', 'otro-rider-rider-orders@gmail.com'],
    );
    await dataSource.query(
      `insert into riders (user_id, vehicle_type, available)
       values ($1, 'moto', true), ($2, 'moto', true)`,
      [riderId, otroRiderId],
    );

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro rider-orders', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_RIDER_ORDERS],
    );
    zoneId = zone.id;

    addressId = await seedAddress(customerId, 'Av. Rivadavia 500', null);

    const now = new Date();
    const unMinutoDespues = new Date(now.getTime() + 60_000);
    const dosMinutosDespues = new Date(now.getTime() + 120_000);
    const tresMinutosDespues = new Date(now.getTime() + 180_000);

    // Orden de creación a propósito (importa para el primer test, que
    // afirma el orden de la cola): `pedidoReady` se siembra ANTES que
    // `pedidoEnCamino`, y con un `created_at` más viejo.
    pedidoReady = await seedOrder({
      userId: customerId,
      riderUserId: riderId,
      status: OrderStatus.READY,
      idempotencyKey: 'rider-orders-k-ready',
      createdAt: now,
    });
    pedidoEnCamino = await seedOrder({
      userId: customerId,
      riderUserId: riderId,
      status: OrderStatus.ON_THE_WAY,
      idempotencyKey: 'rider-orders-k-en-camino',
      createdAt: unMinutoDespues,
    });

    // Todavía cocinándose: no hay nada que el repartidor pueda hacer, así
    // que no debe aparecer en su cola.
    pedidoAccepted = await seedOrder({
      userId: customerId,
      riderUserId: riderId,
      status: OrderStatus.ACCEPTED,
      idempotencyKey: 'rider-orders-k-accepted',
      createdAt: dosMinutosDespues,
    });

    // Ya entregado: terminal, deja de aparecer en la cola (pero sigue
    // siendo legible por `GET /orders/:id`, cubierto por Task 1).
    pedidoEntregado = await seedOrder({
      userId: customerId,
      riderUserId: riderId,
      status: OrderStatus.DELIVERED,
      idempotencyKey: 'rider-orders-k-entregado',
      createdAt: tresMinutosDespues,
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
          'staff-rider-orders@pizzeria.com',
          'admin-rider-orders@pizzeria.com',
          'rider-rider-orders@gmail.com',
          'otro-rider-rider-orders@gmail.com',
        ],
      ],
    );
    // Antes de borrar `users`: `riders.user_id` tiene FK contra `users.id`.
    await dataSource.query(`delete from riders where user_id = any($1)`, [
      [riderId, otroRiderId],
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [
      createdUserIds,
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('lista sólo los pedidos asignados a este repartidor', async () => {
    const res = await request(server).get('/rider/orders').set(auth(riderToken));
    expect(res.status).toBe(200);
    expect(res.body.map((o: OrderDto) => o.id)).toEqual([pedidoReady, pedidoEnCamino]);
  });

  it('no lista los pedidos de otro repartidor', async () => {
    const res = await request(server).get('/rider/orders').set(auth(otroRiderToken));
    expect(res.body).toEqual([]);
  });

  it('no lista un pedido todavía en preparación ni uno ya entregado', async () => {
    const res = await request(server).get('/rider/orders').set(auth(riderToken));
    const ids = res.body.map((o: OrderDto) => o.id);
    expect(ids).not.toContain(pedidoAccepted);
    expect(ids).not.toContain(pedidoEntregado);
  });

  it.each([
    ['customer', () => customerToken],
    ['staff', () => staffToken],
    ['admin', () => adminToken],
  ])('%s no entra a /rider/orders', async (_rol, token) => {
    await request(server).get('/rider/orders').set(auth(token())).expect(403);
  });

  /**
   * `assertRiderAssigned` todavía no tiene ningún endpoint que lo llame en
   * esta rama (lo va a usar Task 3, en sus tres acciones del repartidor),
   * así que se llama acá directo sobre la instancia real del servicio
   * (`app.get(OrdersService)`), mismo patrón que
   * `orders-kitchen.e2e-spec.ts` ("el kanban tolera un pedido borrado...").
   * Es `public` justamente para que Task 3 (otro controller) pueda
   * inyectarlo y llamarlo, así que probarlo directo acá no rompe
   * encapsulamiento.
   *
   * Lo que importa pinear: el mensaje exacto, no sólo el tipo de excepción
   * — tiene que ser TEXTUALMENTE el mismo template que usa `findByIdFor`
   * para sus dos casos ("ajeno" e "inexistente"), para que un 404 de este
   * helper sea indistinguible de cualquier otro 404 por el mismo motivo en
   * todo el código. Un futuro cambio de wording en un solo lugar (y no en
   * el otro) tiene que hacer fallar este test.
   */
  describe('assertRiderAssigned', () => {
    let ordersService: OrdersService;

    beforeAll(() => {
      ordersService = app.get(OrdersService);
    });

    it('tira NotFoundException con el mismo mensaje que findByIdFor si el pedido no existe', async () => {
      const inexistente = '00000000-0000-0000-0000-000000000000';
      await expect(
        ordersService.assertRiderAssigned(inexistente, riderId),
      ).rejects.toThrow(`Pedido ${inexistente} no encontrado`);
    });

    it('tira NotFoundException con el mismo mensaje que findByIdFor si el pedido es de otro repartidor', async () => {
      // `pedidoReady` está asignado a `riderId` (ver el seed de arriba);
      // se lo pide acá con `otroRiderId`.
      await expect(
        ordersService.assertRiderAssigned(pedidoReady, otroRiderId),
      ).rejects.toThrow(`Pedido ${pedidoReady} no encontrado`);
    });
  });
});
