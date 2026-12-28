import 'dotenv/config';
import { randomUUID } from 'node:crypto';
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
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { PaymentStatus } from '../src/modules/payments/entities/payment.entity';
import { currentBusinessDate } from '../src/modules/finance/business-day';

const TZ = 'America/Argentina/Buenos_Aires';
const CUTOFF_HOUR = 6;

/**
 * Cuadrado propio de este archivo (ver el comentario de la misma constante en
 * `finance-report.e2e-spec.ts`): este rango ([-68.360,-68.350] x
 * [-31.360,-31.350]) cae en el hueco libre entre `orders-order-number.e2e-spec.ts`
 * ([-68.330,-68.320]) e `inventory-admin-screen.e2e-spec.ts`
 * ([-68.380,-68.370]), sin tocar ninguno de los dos.
 */
const SQUARE_SERIES =
  'POLYGON((-68.360 -31.360, -68.360 -31.350, -68.350 -31.350, -68.350 -31.360, -68.360 -31.360))';
const TEST_POINT = { lat: -31.355, lng: -68.355 };

/**
 * Task 1 del plan de Finanzas en el dashboard: `FinanceService.series` y
 * `GET /admin/finance/series`, la serie diaria que alimenta el gráfico de
 * tendencia (Tasks 9-11, fuera de esta tarea). A diferencia de
 * `finance-report.e2e-spec.ts`, acá los pedidos/pagos/movimientos se
 * insertan DIRECTO por SQL (sin pasar por el checkout real): la serie sólo
 * agrega filas ya existentes, no ejercita `PricingService` ni
 * `applyConsumption`, así que no hace falta catálogo de productos — sólo un
 * usuario, una dirección y un ingrediente para satisfacer las FK.
 *
 * El contrato de consistencia con el reporte (brief: "la consistencia no se
 * garantiza por código compartido sino por el test del paso 1") es el primer
 * test de este archivo.
 */
describe('Serie diaria financiera (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminId: string;
  let adminEmail: string;
  let adminToken: string;
  let staffId: string;
  let staffEmail: string;
  let staffToken: string;
  let customerId: string;

  let zoneId: string;
  let addressId: string;
  let ingredientId: string;

  /** Día comercial "hoy", resuelto una sola vez (mismo motivo que `finance-report.e2e-spec.ts`). */
  let hoyComercial: string;

  const createdOrderIds: string[] = [];
  const createdMovementIds: string[] = [];
  const createdExpenseIds: string[] = [];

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
    return rows[0].id;
  };

  const whitelistStaff = async (
    email: string,
    role: 'admin' | 'staff',
  ): Promise<void> => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  const getSeries = (from: string, to: string): Promise<request.Response> =>
    request(server)
      .get(`/admin/finance/series?from=${from}&to=${to}`)
      .set(auth(adminToken));

  const getReport = (period: string, date: string): Promise<request.Response> =>
    request(server)
      .get(`/admin/finance/report?period=${period}&date=${date}`)
      .set(auth(adminToken));

  /**
   * Inserta un pedido-venta (status `accepted`) directo por SQL, con
   * `created_at` forzado al instante dado. No pasa por `PricingService`: los
   * montos vienen dados, igual que el test de reembolso de
   * `finance-report.e2e-spec.ts`.
   */
  const crearPedido = async (opts: {
    totalCents: number;
    createdAtIso: string;
    status?: OrderStatus;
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
        'Av. Series 123',
        null,
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        opts.status ?? OrderStatus.ACCEPTED,
        opts.totalCents,
        0,
        0,
        opts.totalCents,
        PaymentMethod.CASH,
        `finance-series-${randomUUID()}`,
      ],
    );
    createdOrderIds.push(order.id);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      opts.createdAtIso,
      order.id,
    ]);
    return order.id;
  };

  const crearPago = async (opts: {
    orderId: string;
    feeCents: number;
  }): Promise<void> => {
    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, fee_cents, idempotency_key)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        opts.orderId,
        PaymentMethod.CASH,
        PaymentStatus.APPROVED,
        0,
        opts.feeCents,
        `finance-series-pago-${randomUUID()}`,
      ],
    );
  };

  const crearMovimiento = async (opts: {
    type: 'consumption' | 'waste';
    quantity: string;
    unitCostCents: number;
    orderId?: string;
    createdAtIso: string;
  }): Promise<void> => {
    const [mov] = await dataSource.query(
      `insert into stock_movements (ingredient_id, type, quantity, order_id, unit_cost_cents)
       values ($1, $2, $3, $4, $5)
       returning id`,
      [ingredientId, opts.type, opts.quantity, opts.orderId ?? null, opts.unitCostCents],
    );
    createdMovementIds.push(mov.id);
    await dataSource.query(
      `update stock_movements set created_at = $1 where id = $2`,
      [opts.createdAtIso, mov.id],
    );
  };

  const crearGasto = async (opts: {
    amountCents: number;
    date: string;
  }): Promise<void> => {
    const res = await request(server)
      .post('/admin/finance/expenses')
      .set(auth(adminToken))
      .send({ category: 'otros', description: 'x', ...opts });
    expect(res.status).toBe(201);
    createdExpenseIds.push(res.body.id);
  };

  /** Gasto de $0: la API lo rechaza (`amountCents` tiene que ser > 0), así que se inserta directo por SQL. */
  const crearGastoCero = async (date: string): Promise<void> => {
    const [expense] = await dataSource.query(
      `insert into expenses (category, amount_cents, description, date)
       values ($1, 0, $2, $3)
       returning id`,
      ['otros', 'gasto cero', date],
    );
    createdExpenseIds.push(expense.id);
  };

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(getRepositoryToken(StoreSettings))
      .useValue({
        findOneBy: async () => ({
          id: 1,
          acceptingOrders: true,
          minOrderAmountCents: 0,
          reportDayCutoffHour: CUTOFF_HOUR,
          timezone: TZ,
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    // `FinanceService` lee `store_settings` por SQL cruda (ver su propio
    // comentario) — mismo motivo que `finance-report.e2e-spec.ts`.
    await dataSource.query(
      `update store_settings
       set report_day_cutoff_hour = $1, timezone = $2
       where id = 1`,
      [CUTOFF_HOUR, TZ],
    );

    hoyComercial = currentBusinessDate(new Date(), TZ, CUTOFF_HOUR);

    const s = Math.random().toString(36).slice(2, 10);

    customerId = await seedUser('cliente-series@gmail.com', `g-series-customer-${s}`);

    adminEmail = `admin-series-${s}@pizzeria.com`;
    adminId = await seedUser(adminEmail, `g-series-admin-${s}`, UserRole.ADMIN);
    await whitelistStaff(adminEmail, 'admin');
    adminToken = signToken(adminId, UserRole.ADMIN, adminEmail);

    staffEmail = `staff-series-${s}@pizzeria.com`;
    staffId = await seedUser(staffEmail, `g-series-staff-${s}`, UserRole.STAFF);
    await whitelistStaff(staffEmail, 'staff');
    staffToken = signToken(staffId, UserRole.STAFF, staffEmail);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro series', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 30, 45, true)
       returning id`,
      [SQUARE_SERIES, 150000],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Series 123', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;

    const [ingredient] = await dataSource.query(
      `insert into ingredients (name, unit, cost_per_unit_cents)
       values ($1, 'kg', 1000)
       returning id`,
      [`Queso series ${s}`],
    );
    ingredientId = ingredient.id;
  });

  afterEach(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(
        `delete from payments where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(
        `delete from stock_movements where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }

    if (createdMovementIds.length > 0) {
      await dataSource.query(`delete from stock_movements where id = any($1)`, [
        createdMovementIds,
      ]);
      createdMovementIds.length = 0;
    }

    if (createdExpenseIds.length > 0) {
      await dataSource.query(`delete from expenses where id = any($1)`, [
        createdExpenseIds,
      ]);
      createdExpenseIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from ingredients where id = $1`, [ingredientId]);
    await dataSource.query(`delete from staff_allowed_emails where email = any($1)`, [
      [adminEmail, staffEmail],
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, adminId, staffId],
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('la serie de un día coincide exactamente con el reporte de ese mismo día', async () => {
    const dia = '2031-08-10';
    const orderId = await crearPedido({ totalCents: 650000, createdAtIso: `${dia}T15:00:00Z` });
    await crearPago({ orderId, feeCents: 55075 });
    await crearMovimiento({
      type: 'consumption',
      quantity: '-0.300',
      unitCostCents: 1000,
      orderId,
      createdAtIso: `${dia}T15:00:00Z`,
    });
    await crearMovimiento({
      type: 'waste',
      quantity: '1',
      unitCostCents: 400,
      createdAtIso: `${dia}T15:00:00Z`,
    });
    await crearGasto({ amountCents: 1000, date: dia });

    const serie = (await getSeries(dia, dia)).body;
    const reporte = (await getReport('daily', dia)).body;

    expect(serie.days).toHaveLength(1);
    expect(serie.days[0].date).toBe(dia);
    expect(serie.days[0].ventasCents).toBe(reporte.ventas.totalCents);
    expect(serie.days[0].costosCents).toBe(
      reporte.comisionCents + reporte.costoInsumosCents + reporte.mermaCents + reporte.gastosCents,
    );
    expect(serie.days[0].margenCents).toBe(reporte.margenCents);
    expect(serie.days[0].tieneGastos).toBe(true);
  });

  it('respeta el corte de día comercial: un pedido a las 03:00 cuenta en el día anterior', async () => {
    const dia = '2031-09-14';
    const diaAnterior = '2031-09-13';
    // 03:00 local (UTC-3, sin horario de verano) == 06:00 UTC, antes del corte de las 06:00 locales.
    await crearPedido({ totalCents: 321000, createdAtIso: `${dia}T06:00:00Z` });

    const res = await getSeries(diaAnterior, dia);
    const porFecha = Object.fromEntries(
      res.body.days.map((d: { date: string; ventasCents: number }) => [d.date, d.ventasCents]),
    );
    expect(porFecha[diaAnterior]).toBe(321000);
    expect(porFecha[dia]).toBe(0);
  });

  it('devuelve una fila por día del rango, incluso los días sin actividad, en cero', async () => {
    const res = await getSeries('2033-01-01', '2033-01-05');
    expect(res.status).toBe(200);
    expect(res.body.days).toHaveLength(5);
    expect(res.body.days.map((d: { date: string }) => d.date)).toEqual([
      '2033-01-01',
      '2033-01-02',
      '2033-01-03',
      '2033-01-04',
      '2033-01-05',
    ]);
    for (const day of res.body.days) {
      expect(day).toMatchObject({
        ventasCents: 0,
        costosCents: 0,
        margenCents: 0,
        tieneGastos: false,
      });
    }
  });

  it('tieneGastos distingue un día sin gastos de uno con un gasto de $0', async () => {
    const diaConGastoCero = '2031-10-05';
    const diaSinGastos = '2031-10-06';
    await crearGastoCero(diaConGastoCero);

    const res = await getSeries(diaConGastoCero, diaSinGastos);
    const porFecha = Object.fromEntries(
      res.body.days.map((d: { date: string; tieneGastos: boolean; costosCents: number }) => [
        d.date,
        d,
      ]),
    );
    expect(porFecha[diaConGastoCero].tieneGastos).toBe(true);
    expect(porFecha[diaConGastoCero].costosCents).toBe(0);
    expect(porFecha[diaSinGastos].tieneGastos).toBe(false);
  });

  it('devuelve currentBusinessDate según store_settings, no la fecha del reloj', async () => {
    const res = await getSeries('2020-01-01', '2020-01-01');
    expect(res.status).toBe(200);
    expect(res.body.currentBusinessDate).toBe(hoyComercial);
  });

  it('un rango que excede el tope de días devuelve 400', async () => {
    const res = await getSeries('2031-01-01', '2031-04-15'); // 105 días > 92
    expect(res.status).toBe(400);
  });

  it('from posterior a to devuelve 400', async () => {
    const res = await getSeries('2031-05-10', '2031-05-01');
    expect(res.status).toBe(400);
  });

  it('una fecha mal formada devuelve 400, no cae al default en silencio', async () => {
    const res = await getSeries('2031-13-45', '2031-05-01');
    expect(res.status).toBe(400);
  });

  it('staff no puede leer la serie (403)', async () => {
    const res = await request(server)
      .get('/admin/finance/series?from=2031-05-01&to=2031-05-01')
      .set(auth(staffToken));
    expect(res.status).toBe(403);
  });
});
