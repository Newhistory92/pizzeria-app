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
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e: ver el comentario de `orders-kitchen.e2e-spec.ts`): este rango
 * (lng [-68.490,-68.480], lat [-31.490,-31.480]) no se superpone con
 * ninguno de los usados por otros specs (ver `grep POLYGON` sobre `test/`).
 */
const SQUARE_HISTORY =
  'POLYGON((-68.490 -31.490, -68.490 -31.480, -68.480 -31.480, -68.480 -31.490, -68.490 -31.490))';
const TEST_POINT = { lat: -31.485, lng: -68.485 };

/**
 * `store_settings.report_day_cutoff_hour`/`timezone` reales (ver el default
 * de la migración `identity-and-store`: `6`/`America/Argentina/Buenos_Aires`)
 * — no hace falta forzarlos en este archivo porque `GET .../history` lee
 * `store_settings` por SQL cruda, igual que `FinanceService` (ver su
 * comentario), nunca el repositorio mockeable.
 */
const TZ_OFFSET_HOURS = 3; // America/Argentina/Buenos_Aires es UTC-3 todo el año (sin horario de verano).

/**
 * Día comercial lejos de cualquier "hoy" real y de cualquier fecha que ya
 * use otro spec e2e (ver `finance-report.e2e-spec.ts`) — usado por los
 * tests que hacen una aserción EXACTA (por estado) sobre un subconjunto de
 * la base, para que pedidos de otros specs e2e corriendo en paralelo (jest
 * con `--maxWorkers=2`, sin `runInBand`) no se cuelen en la ventana.
 */
const FUTURE_DAY = '2033-02-14';
/** Instante bien adentro del día comercial `FUTURE_DAY` (mediodía local, lejos de cualquier borde de corte). */
const FUTURE_DAY_INSTANT = `${FUTURE_DAY}T15:00:00Z`;

/**
 * Dos días de calendario consecutivos (lunes 2032-05-03 / martes 2032-05-04,
 * ver el comentario de `businessDay`/`localDate` más abajo), lejos de
 * cualquier otra fecha en uso — para el test del corte de las 06:00 locales
 * (`report_day_cutoff_hour = 6`).
 */
const CUTOFF_MONDAY = '2032-05-03';
const CUTOFF_TUESDAY = '2032-05-04';

describe('Historial de pedidos con filtros (e2e)', () => {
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

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdUserIds: string[] = [];
  const staffEmails: string[] = [];

  let idempotencySeq = 0;
  const nextIdempotencyKey = (): string => `history-${++idempotencySeq}`;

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

  const whitelistStaff = async (
    email: string,
    role: 'admin' | 'staff',
  ): Promise<void> => {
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
    status: OrderStatus;
    /** Timestamp UTC (`YYYY-MM-DDTHH:mm:ssZ`) para forzar `created_at`; ausente deja el `now()` real del insert. */
    createdAt?: string;
  }

  /**
   * Inserta un pedido completo (pedido + 1 ítem + 1 mitad `full` + 1 pago +
   * la primera fila de `order_status_history`, como la deja
   * `OrdersService.createOrder`) directo por SQL, ya en el estado pedido —
   * mismo patrón que `orders-kitchen.e2e-spec.ts`. Lo que se prueba acá es
   * `OrdersService.findHistory`/`GET /admin/orders/history`, no la creación.
   */
  const seedOrder = async (opts: SeedOrderOptions): Promise<string> => {
    const idempotencyKey = nextIdempotencyKey();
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
        'Av. History 1',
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
        idempotencyKey,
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
      [orderId, PaymentMethod.CASH, PaymentStatus.PENDING, 870000, idempotencyKey],
    );

    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, opts.status],
    );

    if (opts.createdAt) {
      await dataSource.query(`update orders set created_at = $1 where id = $2`, [
        opts.createdAt,
        orderId,
      ]);
    }

    return orderId;
  };

  const seedOrders = async (
    count: number,
    opts: SeedOrderOptions,
  ): Promise<string[]> => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      ids.push(await seedOrder(opts));
    }
    return ids;
  };

  /**
   * Convierte "<día de la semana> HH:mm" (hora LOCAL, Buenos Aires) a un
   * timestamp UTC concreto, usando `CUTOFF_MONDAY`/`CUTOFF_TUESDAY` como las
   * únicas dos fechas de calendario que este archivo necesita para el test
   * del corte — ver el comentario de esas constantes.
   */
  const localDate = (spec: 'lunes 10:00' | 'martes 02:00'): string => {
    const calendarDay = spec.startsWith('lunes') ? CUTOFF_MONDAY : CUTOFF_TUESDAY;
    const [, time] = spec.split(' ');
    const [hourStr, minuteStr] = time.split(':');
    const localHour = Number(hourStr);
    const minute = Number(minuteStr);
    const utcHour = localHour + TZ_OFFSET_HOURS;
    return `${calendarDay}T${String(utcHour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`;
  };

  /** Día comercial de referencia para este archivo: sólo `'lunes'` hace falta (ver el test del corte). */
  const businessDay = (_dia: 'lunes'): string => CUTOFF_MONDAY;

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

    customerId = await seedUser('cliente-history@gmail.com', 'g-history-1');
    staffUserId = await seedUser(
      'staff-history@pizzeria.com',
      'g-history-staff',
      UserRole.STAFF,
    );
    adminUserId = await seedUser(
      'admin-history@pizzeria.com',
      'g-history-admin',
      UserRole.ADMIN,
    );

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-history@gmail.com');
    staffToken = signToken(staffUserId, UserRole.STAFF, 'staff-history@pizzeria.com');
    adminToken = signToken(adminUserId, UserRole.ADMIN, 'admin-history@pizzeria.com');
    await whitelistStaff('staff-history@pizzeria.com', 'staff');
    await whitelistStaff('admin-history@pizzeria.com', 'admin');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro history', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_HISTORY],
    );
    zoneId = zone.id;

    addressId = await seedAddress(customerId, 'Av. History 1');
  });

  afterAll(async () => {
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

  it('devuelve pedidos terminales, que la cola de cocina no trae', async () => {
    const entregadoId = await seedOrder({ status: OrderStatus.DELIVERED });
    const res = await request(server)
      .get('/admin/orders/history')
      .set(auth(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.orders.map((o: any) => o.id)).toContain(entregadoId);
  });

  it('filtra por estado', async () => {
    await seedOrder({ status: OrderStatus.DELIVERED, createdAt: FUTURE_DAY_INSTANT });
    const rechazadoId = await seedOrder({
      status: OrderStatus.REJECTED,
      createdAt: FUTURE_DAY_INSTANT,
    });

    const res = await request(server)
      .get(`/admin/orders/history?status=rejected&from=${FUTURE_DAY}&to=${FUTURE_DAY}`)
      .set(auth(adminToken));

    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(1);
    expect(res.body.orders[0].id).toBe(rechazadoId);
  });

  it('pagina y devuelve el total sin paginar', async () => {
    await seedOrders(5, { status: OrderStatus.DELIVERED, createdAt: FUTURE_DAY_INSTANT });

    const res = await request(server)
      .get(
        `/admin/orders/history?status=delivered&from=${FUTURE_DAY}&to=${FUTURE_DAY}&limit=2&offset=0`,
      )
      .set(auth(adminToken));

    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(2);
    expect(res.body.total).toBeGreaterThanOrEqual(5);
  });

  /**
   * `store_settings.report_day_cutoff_hour = 6` (default real, ver el
   * comentario de `TZ_OFFSET_HOURS`): un pedido de "martes 02:00" local cae
   * ANTES del corte, así que su día comercial es "lunes" (el día calendario
   * anterior) — `resolveBusinessDayWindowUtc` (helper de `finance`, Task 4/6
   * de ese plan) es quien traduce esto, `findHistory` nunca mira la
   * medianoche.
   */
  it('el filtro de fecha usa el día comercial, no la medianoche', async () => {
    const madrugadaId = await seedOrder({
      status: OrderStatus.DELIVERED,
      createdAt: localDate('martes 02:00'),
    });

    const res = await request(server)
      .get(
        `/admin/orders/history?from=${businessDay('lunes')}&to=${businessDay('lunes')}`,
      )
      .set(auth(adminToken));

    expect(res.status).toBe(200);
    expect(res.body.orders.map((o: any) => o.id)).toContain(madrugadaId);
  });

  it('staff también puede ver el historial', async () => {
    await request(server)
      .get('/admin/orders/history')
      .set(auth(staffToken))
      .expect(200);
  });

  it('un cliente no puede', async () => {
    await request(server)
      .get('/admin/orders/history')
      .set(auth(customerToken))
      .expect(403);
  });
});
