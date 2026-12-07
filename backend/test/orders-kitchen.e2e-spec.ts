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
 * Cuadrado propio de este archivo (ver el mismo comentario en
 * `orders-tracking.e2e-spec.ts`/`orders-create.e2e-spec.ts`): no se
 * superpone con ninguno de los usados por esos archivos ni por
 * `store.e2e-spec.ts`/`zones.e2e-spec.ts`/`zones-admin.e2e-spec.ts`/
 * `addresses.e2e-spec.ts`/`dev-seed.ts`.
 *
 * Igual que `orders-tracking.e2e-spec.ts`, los pedidos se insertan directo
 * por SQL con su snapshot ya armado: lo que se prueba acá es la máquina de
 * estados (`OrdersService.transition` y el kanban admin), no la creación
 * (`orders-create.e2e-spec.ts`) ni la lectura de seguimiento
 * (`orders-tracking.e2e-spec.ts`).
 */
const SQUARE_KITCHEN =
  'POLYGON((-68.700 -31.700, -68.700 -31.690, -68.690 -31.690, -68.690 -31.700, -68.700 -31.700))';
const TEST_POINT = { lat: -31.695, lng: -68.695 };

describe('Kanban de cocina y máquina de estados (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let customerId: string;
  let staffUserId: string;
  let adminUserId: string;

  let customerToken: string;
  let staffToken: string;
  let adminToken: string;

  let zoneId: string;
  let addressId: string;

  let pedidoEfectivoId: string;
  let otroEfectivoId: string;
  let entregadoId: string;
  let pendingPaymentId: string;
  let adminMoveId: string;
  let listoId: string;
  let enCaminoId: string;
  let canceladoId: string;
  let rechazadoId: string;
  let expiradoId: string;

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdUserIds: string[] = [];
  const staffEmails: string[] = [];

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

  const whitelistStaff = async (email: string, role: 'admin' | 'staff'): Promise<void> => {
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
  }

  /**
   * Inserta un pedido completo (pedido + 1 ítem + 1 mitad `full` + 1 pago +
   * la primera fila de `order_status_history`, como la deja
   * `OrdersService.createOrder`) directo por SQL, ya en el estado pedido —
   * no hace falta pasar por todas las transiciones intermedias para armar
   * el fixture de un test.
   */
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
        'Av. Kitchen 1',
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
      [orderId, PaymentMethod.CASH, PaymentStatus.PENDING, 870000, opts.idempotencyKey],
    );

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, opts.status],
    );

    return orderId;
  };

  /** Deja `orderId` como recién creado: vuelve a `status` y su única fila de historial inicial. */
  const resetOrder = async (orderId: string, status: OrderStatus): Promise<void> => {
    await dataSource.query(`update orders set status = $1 where id = $2`, [
      status,
      orderId,
    ]);
    await dataSource.query(`delete from order_status_history where order_id = $1`, [
      orderId,
    ]);
    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, status],
    );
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

    customerId = await seedUser('cliente-kitchen@gmail.com', 'g-kitchen-1');
    staffUserId = await seedUser(
      'staff-kitchen@pizzeria.com',
      'g-kitchen-staff',
      UserRole.STAFF,
    );
    adminUserId = await seedUser(
      'admin-kitchen@pizzeria.com',
      'g-kitchen-admin',
      UserRole.ADMIN,
    );

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-kitchen@gmail.com');
    staffToken = signToken(staffUserId, UserRole.STAFF, 'staff-kitchen@pizzeria.com');
    adminToken = signToken(adminUserId, UserRole.ADMIN, 'admin-kitchen@pizzeria.com');
    await whitelistStaff('staff-kitchen@pizzeria.com', 'staff');
    await whitelistStaff('admin-kitchen@pizzeria.com', 'admin');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro kitchen', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_KITCHEN],
    );
    zoneId = zone.id;

    addressId = await seedAddress(customerId, 'Av. Kitchen 1');

    pedidoEfectivoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.PENDING_ACCEPTANCE,
      idempotencyKey: 'kitchen-k-efectivo',
    });
    otroEfectivoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.PENDING_ACCEPTANCE,
      idempotencyKey: 'kitchen-k-otro-efectivo',
    });
    entregadoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.DELIVERED,
      idempotencyKey: 'kitchen-k-entregado',
    });
    pendingPaymentId = await seedOrder({
      userId: customerId,
      status: OrderStatus.PENDING_PAYMENT,
      idempotencyKey: 'kitchen-k-pending-payment',
    });
    adminMoveId = await seedOrder({
      userId: customerId,
      status: OrderStatus.ACCEPTED,
      idempotencyKey: 'kitchen-k-admin-move',
    });
    // Final review, Important 4: un pedido por cada estado restante, para
    // probar exactamente qué entra y qué no al kanban.
    listoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.READY,
      idempotencyKey: 'kitchen-k-listo',
    });
    enCaminoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.ON_THE_WAY,
      idempotencyKey: 'kitchen-k-en-camino',
    });
    canceladoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.CANCELLED,
      idempotencyKey: 'kitchen-k-cancelado',
    });
    rechazadoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.REJECTED,
      idempotencyKey: 'kitchen-k-rechazado',
    });
    expiradoId = await seedOrder({
      userId: customerId,
      status: OrderStatus.EXPIRED,
      idempotencyKey: 'kitchen-k-expirado',
    });
  });

  /**
   * `pedidoEfectivoId` es el único pedido que varios tests mueven (algunos
   * exitosamente): se vuelve a dejar en `pending_acceptance`, con su única
   * fila de historial inicial, antes de CADA test — así cada test es
   * independiente del orden de ejecución, sin importar qué transición haya
   * aplicado el test anterior.
   */
  beforeEach(async () => {
    await resetOrder(pedidoEfectivoId, OrderStatus.PENDING_ACCEPTANCE);
  });

  afterAll(async () => {
    // Task 6/7 del plan de marketing: `loyalty_redemptions`/
    // `loyalty_stamp_events` tienen FK `on delete no action` hacia `orders`
    // (el otorgamiento de `grantForDelivered` en "recorre el camino
    // completo hasta entregado" las siembra) — tienen que borrarse ANTES
    // de los pedidos, mismo motivo que `orders-discounts.e2e-spec.ts`/
    // `loyalty.e2e-spec.ts`.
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

  it('el kanban no muestra pedidos esperando pago', async () => {
    const res = await request(server).get('/admin/orders').set(auth(staffToken));
    expect(res.status).toBe(200);
    const ids = res.body.map((o: OrderDto) => o.id);
    expect(ids).toContain(pedidoEfectivoId);
    expect(ids).not.toContain(pendingPaymentId);
  });

  it('el kanban ordena del más viejo al más nuevo (created_at asc)', async () => {
    const res = await request(server).get('/admin/orders').set(auth(staffToken));
    expect(res.status).toBe(200);
    const ids: string[] = res.body.map((o: OrderDto) => o.id);
    const indexOf = (id: string) => ids.indexOf(id);
    // Todos los seeds de este archivo se insertaron en este orden; los que
    // no están filtrados (los activos) deben conservarlo.
    expect(indexOf(pedidoEfectivoId)).toBeGreaterThanOrEqual(0);
    expect(indexOf(pedidoEfectivoId)).toBeLessThan(indexOf(otroEfectivoId));
    expect(indexOf(otroEfectivoId)).toBeLessThan(indexOf(adminMoveId));
    expect(indexOf(adminMoveId)).toBeLessThan(indexOf(listoId));
    expect(indexOf(listoId)).toBeLessThan(indexOf(enCaminoId));
  });

  /**
   * Final review, Important 4: antes el kanban filtraba SÓLO
   * `pending_payment`, y devolvía cada pedido terminado de la historia del
   * local en cada carga.
   */
  it('el kanban muestra sólo pedidos activos: ni terminados ni esperando pago', async () => {
    const res = await request(server).get('/admin/orders').set(auth(staffToken));
    expect(res.status).toBe(200);
    const ids: string[] = res.body.map((o: OrderDto) => o.id);

    for (const activo of [pedidoEfectivoId, adminMoveId, listoId, enCaminoId]) {
      expect(ids).toContain(activo);
    }
    for (const fuera of [pendingPaymentId, entregadoId, canceladoId, rechazadoId, expiradoId]) {
      expect(ids).not.toContain(fuera);
    }
    // Y ningún otro pedido de la base (de otros specs en paralelo) en un
    // estado no activo se cuela tampoco.
    const statuses = new Set(res.body.map((o: OrderDto) => o.status));
    for (const status of statuses) {
      expect(['pending_acceptance', 'accepted', 'ready', 'on_the_way']).toContain(status);
    }
  });

  /**
   * Final review, Important 4: un pedido borrado entre el select de ids y
   * la carga del detalle (en la práctica, la limpieza de otro spec e2e
   * corriendo en paralelo) se descarta en vez de tirar abajo el kanban
   * entero con un non-null assertion.
   */
  it('el kanban tolera un pedido borrado entre el select de ids y la carga del detalle', async () => {
    const fugazId = await seedOrder({
      userId: customerId,
      status: OrderStatus.PENDING_ACCEPTANCE,
      idempotencyKey: 'kitchen-k-fugaz',
    });

    const ordersService = app.get(OrdersService);
    const internals = ordersService as unknown as {
      loadOrderDtos: (ids: string[]) => Promise<Map<string, OrderDto>>;
    };
    const original = internals.loadOrderDtos.bind(ordersService);
    const spy = jest
      .spyOn(internals, 'loadOrderDtos')
      .mockImplementation(async (ids: string[]) => {
        expect(ids).toContain(fugazId);
        await dataSource.query(`delete from payments where order_id = $1`, [fugazId]);
        await dataSource.query(`delete from orders where id = $1`, [fugazId]);
        return original(ids);
      });

    try {
      const res = await request(server).get('/admin/orders').set(auth(staffToken));
      expect(res.status).toBe(200);
      const ids: string[] = res.body.map((o: OrderDto) => o.id);
      expect(ids).not.toContain(fugazId);
      expect(ids).toContain(otroEfectivoId);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('aceptar mueve el estado y queda registrado quién lo movió', async () => {
    await request(server).post(`/admin/orders/${pedidoEfectivoId}/accept`)
      .set(auth(staffToken)).expect(200);
    const hist = await dataSource.query(
      `select status, changed_by_user_id from order_status_history
       where order_id = $1 order by created_at asc`, [pedidoEfectivoId]);
    expect(hist.map((h: any) => h.status)).toEqual(['pending_acceptance', 'accepted']);
    expect(hist[1].changed_by_user_id).toBe(staffUserId);
  });

  it('recorre el camino completo hasta entregado', async () => {
    for (const paso of ['accept', 'ready', 'on-the-way', 'delivered']) {
      await request(server).post(`/admin/orders/${pedidoEfectivoId}/${paso}`)
        .set(auth(staffToken)).expect(200);
    }
    const [o] = await dataSource.query(`select status from orders where id = $1`, [pedidoEfectivoId]);
    expect(o.status).toBe('delivered');
  });

  it('una transición inválida responde 409 y no cambia nada', async () => {
    const [{ count: countAntes }] = await dataSource.query(
      `select count(*)::int as count from order_status_history where order_id = $1`,
      [entregadoId],
    );

    const res = await request(server).post(`/admin/orders/${entregadoId}/accept`).set(auth(staffToken));
    expect(res.status).toBe(409);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [entregadoId]);
    expect(o.status).toBe('delivered');
    const [{ count: countDespues }] = await dataSource.query(
      `select count(*)::int as count from order_status_history where order_id = $1`,
      [entregadoId],
    );
    expect(countDespues).toBe(countAntes);
  });

  it('rechazar un pedido en efectivo lo deja rechazado', async () => {
    await request(server).post(`/admin/orders/${otroEfectivoId}/reject`).set(auth(staffToken)).expect(200);
    const [o] = await dataSource.query(`select status from orders where id = $1`, [otroEfectivoId]);
    expect(o.status).toBe('rejected');
  });

  it('un cliente no puede mover pedidos', async () => {
    await request(server).post(`/admin/orders/${pedidoEfectivoId}/accept`)
      .set(auth(customerToken)).expect(403);
  });

  it('sin token es 401, no 403', async () => {
    await request(server).post(`/admin/orders/${pedidoEfectivoId}/accept`).expect(401);
  });

  it('admin también puede mover pedidos (misma matriz de permisos que staff)', async () => {
    await request(server).post(`/admin/orders/${adminMoveId}/ready`)
      .set(auth(adminToken)).expect(200);
    const [o] = await dataSource.query(`select status from orders where id = $1`, [adminMoveId]);
    expect(o.status).toBe('ready');
    const hist = await dataSource.query(
      `select status, changed_by_user_id from order_status_history
       where order_id = $1 order by created_at asc`, [adminMoveId]);
    expect(hist.map((h: any) => h.status)).toEqual(['accepted', 'ready']);
    expect(hist[1].changed_by_user_id).toBe(adminUserId);
  });
});
