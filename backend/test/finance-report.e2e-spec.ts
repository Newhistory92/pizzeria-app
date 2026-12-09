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
import { StoreHoursService } from '../src/modules/store/store-hours.service';
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';
import { InventoryService } from '../src/modules/inventory/inventory.service';
import { MERCADO_PAGO_CLIENT } from '../src/modules/payments/mercado-pago.client';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { PaymentStatus } from '../src/modules/payments/entities/payment.entity';
import { currentBusinessDate } from '../src/modules/finance/business-day';

const TZ = 'America/Argentina/Buenos_Aires';
const CUTOFF_HOUR = 6;

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e: ver el comentario de `stock-movements.e2e-spec.ts`): este rango (lng
 * [-68.669,-68.661], lat [-31.669,-31.661]) cae en el hueco libre entre
 * `orders-mercadopago.e2e-spec.ts` ([-68.660,-68.650]) y
 * `orders-tracking.e2e-spec.ts` ([-68.680,-68.670]), sin tocar ninguno de
 * los dos.
 */
const SQUARE_FINANCE =
  'POLYGON((-68.669 -31.669, -68.669 -31.661, -68.661 -31.661, -68.661 -31.669, -68.669 -31.669))';
const TEST_POINT = { lat: -31.665, lng: -68.665 };

/** `500000` (precio base) + `150000` (envío) − `0` (sin descuento) = `650000`, ver `PricingService`. */
const BASE_PRICE_CENTS = 500000;
const DELIVERY_FEE_CENTS = 150000;
const TOTAL_CENTS = BASE_PRICE_CENTS + DELIVERY_FEE_CENTS;

/**
 * Día comercial lejos de cualquier "hoy" real y de cualquier fecha que ya
 * use otro spec e2e (ver `business-day.e2e-spec.ts`, `finance-expenses.e2e-spec.ts`
 * y las fechas forzadas de este mismo archivo) — usado por cada test de
 * abajo que hace una aserción EXACTA (conteo o total) sobre TODA la base,
 * para que pedidos/movimientos/gastos que otros specs e2e creen en paralelo
 * (jest corre los workers sin `runInBand`) no se cuelen en la ventana.
 */
const FUTURE_DAY = '2031-06-10';

/** Mismo motivo que `FUTURE_DAY`, para el test del corte de las 06:00: dos días comerciales consecutivos lejos de cualquier fecha en uso. */
const FUTURE_CUTOFF_DAY = '2031-07-14';
const FUTURE_CUTOFF_PREV_DAY = '2031-07-13';

/**
 * Task 6 del plan de reportes financieros: `FinanceService.report` y
 * `GET /admin/finance/report`, la agregación final que junta pedidos
 * (ventas), pagos (comisión), `stock_movements` (consumo/merma/compras) y
 * `expenses` (gastos) por día comercial (Task 4). Catálogo, zona y receta
 * propios (0.300 de queso por pizza, a 1000 c/u ⇒ 300 centavos de consumo),
 * mismo armado que `stock-movements.e2e-spec.ts`.
 *
 * `hoyComercial` se calcula una sola vez en el `beforeAll`, con el mismo
 * helper de Task 4 que usa el service — sólo lo usa el test que verifica que
 * omitir `date` cae en el día comercial en curso. Todo test que haga una
 * aserción EXACTA (conteo o total) sobre datos de toda la base fuerza su
 * propio `created_at` a `FUTURE_DAY`/`FUTURE_CUTOFF_DAY` (ver el comentario
 * de esas constantes) en vez de usar `hoyComercial`: bajo `npm test` (jest
 * en paralelo, sin `runInBand`), otros specs e2e crean pedidos/movimientos
 * "ahora" con `new Date()`, y esas filas se cuelan en la ventana del día
 * comercial real.
 *
 * Aislamiento entre tests: cada pedido/movimiento/gasto que un test crea
 * queda registrado en `createdOrderIds`/`createdMovementIds`/
 * `createdExpenseIds` y se borra en el `afterEach` — así ningún test ve
 * datos que otro dejó, y las aserciones con valores EXACTOS (no sólo
 * `toBeGreaterThan`) son válidas sin importar el orden en que Jest corra
 * los `it` de este archivo.
 */
describe('Reporte financiero por período (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let inventoryService: InventoryService;
  let refund: jest.Mock;

  let adminId: string;
  let adminEmail: string;
  let adminToken: string;
  let staffId: string;
  let staffEmail: string;
  let staffToken: string;
  let customerId: string;
  let customerToken: string;

  let categoryId: string;
  let grande: string;
  let comun: string;
  let napolitana: string;
  let queso: string;
  let zoneId: string;
  let addressId: string;

  /** Día comercial "hoy", resuelto una sola vez (ver el comentario de la clase). */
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

  const reporte = (period: string, date?: string): Promise<request.Response> => {
    const query = date === undefined ? `period=${period}` : `period=${period}&date=${date}`;
    return request(server)
      .get(`/admin/finance/report?${query}`)
      .set(auth(adminToken));
  };

  /** Crea un pedido en efectivo vía API (una pizza napolitana grande) y lo deja registrado para el `afterEach`. */
  const pedidoPendiente = async (): Promise<string> => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey: randomUUID(),
        addressId,
        paymentMethod: 'cash',
        items: [
          {
            sizeId: grande,
            crustId: comun,
            quantity: 1,
            halves: [{ productId: napolitana }],
          },
        ],
      });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    return res.body.id;
  };

  const aceptar = (orderId: string): Promise<request.Response> =>
    request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

  /** `cancel` es admin-only (ver `OrdersAdminController`), a diferencia de `accept`. */
  const cancelar = (orderId: string, reason: string): Promise<request.Response> =>
    request(server)
      .post(`/admin/orders/${orderId}/cancel`)
      .set(auth(adminToken))
      .send({ reason })
      .expect(200);

  /** Registra un movimiento manual de stock vía API y devuelve su id (la API no lo expone en la respuesta, así que se lo busca por SQL). */
  const registrarMovimiento = async (
    body: Record<string, unknown>,
  ): Promise<string> => {
    const res = await request(server)
      .post('/admin/inventory/movements')
      .set(auth(staffToken))
      .send(body);
    expect(res.status).toBe(201);
    const [mov] = await dataSource.query(
      `select id from stock_movements where ingredient_id = $1 order by created_at desc limit 1`,
      [body.ingredientId],
    );
    createdMovementIds.push(mov.id);
    return mov.id;
  };

  const registrarAjuste = (opts: { quantity: number; reason: string }): Promise<string> =>
    registrarMovimiento({ ingredientId: queso, type: 'adjustment', ...opts });

  const crearGasto = async (opts: {
    category: string;
    amountCents: number;
    date: string;
  }): Promise<void> => {
    const res = await request(server)
      .post('/admin/finance/expenses')
      .set(auth(adminToken))
      .send({ description: 'x', ...opts });
    expect(res.status).toBe(201);
    createdExpenseIds.push(res.body.id);
  };

  beforeAll(async () => {
    env = loadEnv();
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
          reportDayCutoffHour: CUTOFF_HOUR,
          timezone: TZ,
        }),
      })
      .overrideProvider(MERCADO_PAGO_CLIENT)
      .useValue({
        createPreference: jest.fn(),
        getPayment: jest.fn(),
        findPaymentByExternalReference: jest.fn(),
        refund,
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    inventoryService = moduleFixture.get(InventoryService);

    await dataSource.initialize();

    // `FinanceService` lee `store_settings` por SQL cruda, no por el
    // repositorio de arriba (ver su propio comentario) — se deja la fila
    // REAL en los valores esperados, igual que `store.e2e-spec.ts` hace en
    // su propio `beforeAll`, para no depender de en qué quedó tras otra
    // corrida.
    await dataSource.query(
      `update store_settings
       set accepting_orders = true, min_order_amount_cents = 0,
           report_day_cutoff_hour = $1, timezone = $2
       where id = 1`,
      [CUTOFF_HOUR, TZ],
    );

    hoyComercial = currentBusinessDate(new Date(), TZ, CUTOFF_HOUR);

    const s = Math.random().toString(36).slice(2, 10);

    const [category] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria finance ${s}`],
    );
    categoryId = category.id;

    const [size] = await dataSource.query(
      `insert into sizes (name) values ($1) returning id`,
      [`Grande finance ${s}`],
    );
    grande = size.id;

    const [crust] = await dataSource.query(
      `insert into crusts (name) values ($1) returning id`,
      [`Comun finance ${s}`],
    );
    comun = crust.id;
    await dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents) values ($1, $2, 0)`,
      [comun, grande],
    );

    const [product] = await dataSource.query(
      `insert into products (category_id, name, allows_halves, active, deleted_at)
       values ($1, $2, true, true, null)
       returning id`,
      [categoryId, `Napolitana finance ${s}`],
    );
    napolitana = product.id;
    await dataSource.query(
      `insert into product_sizes (product_id, size_id, base_price_cents, active)
       values ($1, $2, $3, true)`,
      [napolitana, grande, BASE_PRICE_CENTS],
    );

    const [ingredient] = await dataSource.query(
      `insert into ingredients (name, unit, cost_per_unit_cents)
       values ($1, 'kg', 1000)
       returning id`,
      [`Queso finance ${s}`],
    );
    queso = ingredient.id;
    // Receta fija: 0.300 de queso a 1000 c/u ⇒ 300 centavos de consumo por
    // pizza — el mismo número que los tests de "mismo día"/"sin consumo"
    // esperan literal.
    await dataSource.query(
      `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
       values ($1, null, $2, '0.300', false)`,
      [napolitana, queso],
    );

    customerId = await seedUser('cliente-finance@gmail.com', `g-finance-customer-${s}`);
    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-finance@gmail.com');

    adminEmail = `admin-finance-${s}@pizzeria.com`;
    adminId = await seedUser(adminEmail, `g-finance-admin-${s}`, UserRole.ADMIN);
    await whitelistStaff(adminEmail, 'admin');
    adminToken = signToken(adminId, UserRole.ADMIN, adminEmail);

    staffEmail = `staff-finance-${s}@pizzeria.com`;
    staffId = await seedUser(staffEmail, `g-finance-staff-${s}`, UserRole.STAFF);
    await whitelistStaff(staffEmail, 'staff');
    staffToken = signToken(staffId, UserRole.STAFF, staffEmail);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro finance', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 30, 45, true)
       returning id`,
      [SQUARE_FINANCE, DELIVERY_FEE_CENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Finance 123', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    jest.restoreAllMocks();

    if (createdOrderIds.length > 0) {
      // Orden de borrado por las FK sin cascade contra `orders`/`payments`
      // (mismo motivo que `stock-movements.e2e-spec.ts`/`payments-refund.e2e-spec.ts`):
      // `refunds` antes que `payments`, y `stock_movements` antes que
      // `orders`. `order_status_history`/`order_ingredient_consumptions` SÍ
      // tienen `onDelete: CASCADE` contra `orders`, así que no hace falta
      // borrarlas a mano.
      await dataSource.query(
        `delete from refunds where payment_id in (select id from payments where order_id = any($1))`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from stock_movements where order_id = any($1)`, [
        createdOrderIds,
      ]);
      // `order_discounts` tiene ON DELETE CASCADE, pero se borra explícito para
      // no depender de ello (mismo criterio que el resto de las filas de arriba).
      await dataSource.query(`delete from order_discounts where order_id = any($1)`, [
        createdOrderIds,
      ]);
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
    await dataSource.query(`delete from staff_allowed_emails where email = any($1)`, [
      [adminEmail, staffEmail],
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, adminId, staffId],
    ]);
    await dataSource.query(
      `delete from product_ingredients where product_id = $1`,
      [napolitana],
    );
    await dataSource.query(`delete from ingredients where id = $1`, [queso]);
    await dataSource.query(`delete from product_sizes where product_id = $1`, [
      napolitana,
    ]);
    await dataSource.query(`delete from crust_prices where crust_id = $1`, [comun]);
    await dataSource.query(`delete from products where id = $1`, [napolitana]);
    await dataSource.query(`delete from sizes where id = $1`, [grande]);
    await dataSource.query(`delete from crusts where id = $1`, [comun]);
    await dataSource.query(`delete from categories where id = $1`, [categoryId]);
    await dataSource.destroy();
    await app.close();
  });

  // Review Focus 1
  it('un período sin ningún dato devuelve ceros, no nulls', async () => {
    const res = await reporte('daily', '2020-01-01');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ventas: { subtotalCents: 0, deliveryFeeCents: 0, discountTotalCents: 0, totalCents: 0, pedidos: 0 },
      comisionCents: 0, comisionSinDato: 0, reembolsosCents: 0,
      costoInsumosCents: 0, costoInsumosSinDato: 0, pedidosSinConsumo: 0,
      mermaCents: 0, gastosCents: 0, gastosPorCategoria: [], comprasCents: 0, margenCents: 0,
    });
    expect(res.body.previous).toMatchObject({ margenCents: 0 });
  });

  // Review Focus 2
  it.each(['2026-13-45', '2026-02-30', 'abc', '2026-12-6', ''])(
    'rechaza date=%p con 400', async (date) => {
    expect((await reporte('daily', date)).status).toBe(400);
  });

  it.each(['anual', 'DAILY', ''])('rechaza period=%p con 400', async (period) => {
    expect((await request(server).get(`/admin/finance/report?period=${period}&date=2026-12-06`)
      .set(auth(adminToken))).status).toBe(400);
  });

  it('la venta, la comisión y el costo del mismo pedido caen en el mismo día', async () => {
    // pedido aceptado con receta de 0.300 de queso a 1000 c/u y comisión de 55075
    // Forzado a FUTURE_DAY (ver su comentario): esta aserción es EXACTA
    // sobre pedidos/totalCents/margenCents, así que no puede compartir el
    // día comercial real ("hoy") con pedidos-venta de otros specs e2e.
    const orderId = await pedidoPendiente();
    await aceptar(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_DAY}T15:00:00Z`,
      orderId,
    ]);
    await dataSource.query(
      `update payments set status = 'approved', fee_cents = 55075 where order_id = $1`,
      [orderId],
    );

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.ventas).toMatchObject({ totalCents: TOTAL_CENTS, pedidos: 1 });
    expect(res.body.comisionCents).toBe(55075);
    expect(res.body.costoInsumosCents).toBe(300);
    expect(res.body.margenCents).toBe(TOTAL_CENTS - 55075 - 300);
  });

  it('el costo de consumo se fecha por el día comercial DEL PEDIDO, no por el propio created_at del movimiento', async () => {
    // Regresión dedicada a la regla 3 del brief: sin este test, un `join`
    // que filtrara por `sm.created_at` en vez de `o.created_at` pasaría
    // igual el resto de la suite (todos los demás tests crean el pedido y
    // su consumo "ahora", en el mismo día comercial). Acá se los separa a
    // mano: el pedido queda fechado en el día D, y su movimiento de
    // consumo (ya escrito por `applyConsumption`, real) se fuerza por SQL
    // a D + 1 — si el service mirara `sm.created_at`, el costo aparecería
    // en D + 1 y NO en D; si mira `o.created_at` (lo correcto), es al
    // revés.
    const diaD = '2026-12-10';
    const diaDMasUno = '2026-12-11';
    const orderId = await pedidoPendiente();
    await aceptar(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${diaD}T15:00:00Z`, // mediodía local (UTC-3, sin horario de verano) del día D
      orderId,
    ]);
    await dataSource.query(
      `update stock_movements set created_at = $1 where order_id = $2 and type = 'consumption'`,
      [`${diaDMasUno}T15:00:00Z`, orderId], // mediodía local del día D + 1
    );

    expect((await reporte('daily', diaD)).body.costoInsumosCents).toBe(300);
    expect((await reporte('daily', diaDMasUno)).body.costoInsumosCents).toBe(0);
  });

  it('un pedido cancelado después de aceptado no es venta pero su costo cuenta', async () => {
    // aceptar (corre applyConsumption) y después cancelar
    // Forzado a FUTURE_DAY: `pedidos` se compara EXACTO contra 0, y no
    // puede serlo en el día real si otro spec e2e crea un pedido-venta en
    // paralelo durante el mismo día comercial.
    const orderId = await pedidoPendiente();
    await aceptar(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_DAY}T15:00:00Z`,
      orderId,
    ]);
    await cancelar(orderId, 'El cliente se arrepintió');

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.ventas.pedidos).toBe(0);
    expect(res.body.costoInsumosCents).toBeGreaterThan(0);
  });

  it('el reembolso no resta del margen, y se informa aparte', async () => {
    // pedido pago y reembolsado: refundOrder lo deja cancelled en la misma transacción
    // Forzado a FUTURE_DAY (pedido Y reembolso — `reembolsosLine` filtra por
    // el propio `created_at` de `refunds`, no por el del pedido): la
    // aserción de `costoInsumosCents` es EXACTA.
    const idempotencyKey = `finance-refund-${randomUUID()}`;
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
        'Av. Finance Refund 1',
        null,
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        OrderStatus.ACCEPTED,
        300000,
        0,
        0,
        300000,
        PaymentMethod.MERCADOPAGO,
        idempotencyKey,
      ],
    );
    const orderId = order.id;
    createdOrderIds.push(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_DAY}T15:00:00Z`,
      orderId,
    ]);
    await dataSource.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, null)`,
      [orderId, OrderStatus.ACCEPTED],
    );
    await dataSource.query(
      `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key, mp_payment_id)
       values ($1, $2, $3, $4, null, $5, $6)`,
      [
        orderId,
        PaymentMethod.MERCADOPAGO,
        PaymentStatus.APPROVED,
        300000,
        idempotencyKey,
        'mp-finance-refund-1',
      ],
    );
    // Este pedido se inserta directo por SQL (sin pasar por `createOrder`),
    // así que no tiene filas en `order_ingredient_consumptions` para que
    // `applyConsumption` resuelva — se escribe el movimiento de consumo a
    // mano, con costo CONOCIDO (300, misma cuenta que el resto del archivo:
    // 0.300 de queso a 1000 c/u), para que `costoInsumosCents` de este test
    // sea positivo y la aserción de abajo no dependa de comparar `-0` contra
    // `0` (que `toBe`, con la igualdad estricta de `Object.is`, distingue).
    // Queda registrado bajo `orderId` (no `createdMovementIds`): el
    // `afterEach` ya borra `stock_movements` por `order_id` para todo lo que
    // entra a `createdOrderIds`.
    await dataSource.query(
      `insert into stock_movements (ingredient_id, type, quantity, order_id, unit_cost_cents)
       values ($1, 'consumption', '-0.300', $2, 1000)`,
      [queso, orderId],
    );

    refund.mockResolvedValue({ id: 'mp-ref-finance-1', status: 'approved' });
    await cancelar(orderId, 'Cliente canceló, se reembolsa');
    // `reembolsosLine` cuenta por el propio `created_at` de `refunds`, no
    // por el del pedido — hay que forzarlo también para que caiga en la
    // misma ventana de FUTURE_DAY que se consulta abajo.
    await dataSource.query(
      `update refunds set created_at = $1 where payment_id in (select id from payments where order_id = $2)`,
      [`${FUTURE_DAY}T15:00:00Z`, orderId],
    );

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.reembolsosCents).toBeGreaterThan(0);
    expect(res.body.costoInsumosCents).toBe(300);
    expect(res.body.margenCents).toBe(-res.body.costoInsumosCents);
  });

  // Review Focus 3
  it('suma los costos conocidos y cuenta los nulos sin colapsar la línea', async () => {
    // dos movimientos de merma del mismo día: uno con unit_cost_cents 500, el otro forzado a null por SQL
    // Forzados a FUTURE_DAY por su propio `created_at` (`mermaCompraLine`
    // filtra por el `created_at` del propio movimiento, no por ningún
    // pedido): la aserción es EXACTA, así que no puede compartir fecha con
    // mermas que otros specs e2e (p. ej. `stock-movements.e2e-spec.ts`)
    // creen en paralelo "hoy".
    const movimientoConCosto = await registrarMovimiento({
      ingredientId: queso,
      type: 'waste',
      quantity: 1,
      reason: 'Se cayó',
      unitCostCents: 500,
    });
    const movimientoSinDato = await registrarMovimiento({
      ingredientId: queso,
      type: 'waste',
      quantity: 1,
      reason: 'Se pasó la fecha',
      unitCostCents: 999,
    });
    await dataSource.query(
      `update stock_movements set created_at = $1 where id = any($2)`,
      [`${FUTURE_DAY}T15:00:00Z`, [movimientoConCosto, movimientoSinDato]],
    );
    await dataSource.query(
      `update stock_movements set unit_cost_cents = null where id = $1`,
      [movimientoSinDato],
    );

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.mermaCents).toBe(500);
    expect(res.body.costoInsumosSinDato).toBe(1);
  });

  it('un pago aprobado sin comisión se cuenta, no se suma como cero', async () => {
    // Forzado a FUTURE_DAY: `comisionSinDato` es EXACTO (reviewer :603-606
    // de la versión original de este test).
    const orderId = await pedidoPendiente();
    await aceptar(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_DAY}T15:00:00Z`,
      orderId,
    ]);
    await dataSource.query(
      `update payments set status = 'approved' where order_id = $1`,
      [orderId],
    );

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.comisionCents).toBe(0);
    expect(res.body.comisionSinDato).toBe(1);
  });

  it('una compra no entra al margen, solo a su propia línea', async () => {
    // Forzados a FUTURE_DAY por su propio `created_at` (mismo motivo que el
    // test de arriba sobre `mermaCompraLine`): `mermaCents` es EXACTO.
    const compraId = await registrarMovimiento({
      ingredientId: queso,
      type: 'purchase',
      quantity: 5,
      unitCostCents: 800,
    });
    // Una merma CONOCIDA en la misma ventana (nunca cero): sin esto,
    // `mermaCents`/`gastosCents` serían ambos `0` y `-res.body.mermaCents -
    // res.body.gastosCents` daría `-0`, que `toBe` (igualdad estricta de
    // `Object.is`) distingue de `0` — la aserción de abajo tiene que
    // comparar un negativo real, no ese caso borde.
    const mermaId = await registrarMovimiento({
      ingredientId: queso,
      type: 'waste',
      quantity: 1,
      reason: 'Se cayó',
      unitCostCents: 200,
    });
    await dataSource.query(
      `update stock_movements set created_at = $1 where id = any($2)`,
      [`${FUTURE_DAY}T15:00:00Z`, [compraId, mermaId]],
    );

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.comprasCents).toBeGreaterThan(0);
    expect(res.body.mermaCents).toBe(200);
    expect(res.body.margenCents).toBe(-res.body.mermaCents - res.body.gastosCents);
  });

  it('un ajuste no aparece en ninguna línea de costo', async () => {
    // Ventana forzada a FUTURE_DAY: esta comparación "antes"/"después"
    // necesita que nada más escriba en el medio — en el día real ("hoy"),
    // un pedido o movimiento de OTRO spec e2e corriendo en paralelo podría
    // colarse entre las dos llamadas y romper la igualdad sin que el ajuste
    // tenga nada que ver.
    const antes = (await reporte('daily', FUTURE_DAY)).body;
    await registrarAjuste({ quantity: -5, reason: 'Recuento' });
    const despues = (await reporte('daily', FUTURE_DAY)).body;
    expect(despues.mermaCents).toBe(antes.mermaCents);
    expect(despues.comprasCents).toBe(antes.comprasCents);
    expect(despues.margenCents).toBe(antes.margenCents);
  });

  it('los gastos entran al margen y se desglosan por categoría', async () => {
    // Forzado a FUTURE_DAY (la columna `date` de `expenses` es un día
    // calendario puro, ver `gastosLine`): la suma es EXACTA.
    await crearGasto({ category: 'repartidores', amountCents: 450000, date: FUTURE_DAY });
    await crearGasto({ category: 'alquiler', amountCents: 200000, date: FUTURE_DAY });
    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.gastosCents).toBe(650000);
    expect(res.body.gastosPorCategoria).toEqual(expect.arrayContaining([
      { category: 'repartidores', amountCents: 450000 },
      { category: 'alquiler', amountCents: 200000 },
    ]));
  });

  it('un pedido aceptado sin movimiento de consumo se cuenta en pedidosSinConsumo', async () => {
    // aceptar con applyConsumption stubeado para que falle: `accept` se come el fallo
    // Forzado a FUTURE_DAY: `pedidosSinConsumo` es EXACTO (reviewer :663-664
    // de la versión original de este test).
    const orderId = await pedidoPendiente();
    jest
      .spyOn(inventoryService, 'applyConsumption')
      .mockRejectedValueOnce(new Error('stub: el descuento de stock falla a propósito'));
    await aceptar(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_DAY}T15:00:00Z`,
      orderId,
    ]);

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.pedidosSinConsumo).toBe(1);
    expect(res.body.costoInsumosCents).toBe(0);
  });

  // Review Focus 4, end-to-end
  it('el corte de las 06:00 separa dos pedidos de la misma fecha de calendario', async () => {
    // dos pedidos con created_at forzado por SQL a 05:59 y 06:01 locales del mismo día
    // Forzado a FUTURE_CUTOFF_DAY, no a 2026-12-06 (la fecha de calendario
    // real el día en que se escribió este plan — exactamente el peor caso,
    // porque "hoy" es el día en que muchos OTROS specs e2e crean pedidos
    // con `new Date()` por default).
    const antesDelCorte = await pedidoPendiente();
    await aceptar(antesDelCorte);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_CUTOFF_DAY}T08:59:00Z`,
      antesDelCorte,
    ]);

    const despuesDelCorte = await pedidoPendiente();
    await aceptar(despuesDelCorte);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_CUTOFF_DAY}T09:01:00Z`,
      despuesDelCorte,
    ]);

    expect((await reporte('daily', FUTURE_CUTOFF_PREV_DAY)).body.ventas.pedidos).toBe(1);
    expect((await reporte('daily', FUTURE_CUTOFF_DAY)).body.ventas.pedidos).toBe(1);
  });

  it('period y previous son las ventanas que corresponden', async () => {
    const res = await reporte('weekly', '2026-12-06');
    expect(res.body.period).toEqual({ kind: 'weekly', from: '2026-11-30', to: '2026-12-06' });
    expect(res.body.previous.period).toEqual({ kind: 'weekly', from: '2026-11-23', to: '2026-11-29' });
  });

  it('sin date usa el día comercial en curso', async () => {
    const res = await request(server).get('/admin/finance/report?period=daily').set(auth(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.period.from).toBe(hoyComercial);
  });

  /**
   * Pedido-venta (aceptado) fechado en `FUTURE_DAY`, listo para colgarle filas
   * de `order_discounts`. Las filas se insertan por SQL directo: el desglose
   * sólo lee esa tabla, no necesita pasar por `OrderDiscountsService`.
   */
  const pedidoVentaFuturo = async (): Promise<string> => {
    const orderId = await pedidoPendiente();
    await aceptar(orderId);
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      `${FUTURE_DAY}T15:00:00Z`,
      orderId,
    ]);
    return orderId;
  };

  const insertarDescuentos = async (
    orderId: string,
    descuentos: Array<{ origin: string; labelSnapshot: string; amountCents: number }>,
  ): Promise<void> => {
    for (const d of descuentos) {
      await dataSource.query(
        `insert into order_discounts (order_id, origin, source_id, label_snapshot, amount_cents)
         values ($1, $2, null, $3, $4)`,
        [orderId, d.origin, d.labelSnapshot, d.amountCents],
      );
    }
  };

  // Task 9: desglose de descuentos por causa (informativo, aditivo)
  it('agrupa los descuentos del período por causa', async () => {
    const pedidoA = await pedidoVentaFuturo();
    await insertarDescuentos(pedidoA, [
      { origin: 'promotion', labelSnapshot: 'TEST-FIN Martes', amountCents: 500 },
    ]);
    const pedidoB = await pedidoVentaFuturo();
    await insertarDescuentos(pedidoB, [
      { origin: 'coupon', labelSnapshot: 'TESTFIN10', amountCents: 300 },
      { origin: 'loyalty_reward', labelSnapshot: 'TEST-FIN Pizza', amountCents: 8000 },
    ]);

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.descuentosPorCausa).toEqual([
      { origin: 'loyalty_reward', labelSnapshot: 'TEST-FIN Pizza', amountCents: 8000 },
      { origin: 'promotion', labelSnapshot: 'TEST-FIN Martes', amountCents: 500 },
      { origin: 'coupon', labelSnapshot: 'TESTFIN10', amountCents: 300 },
    ]);
  });

  it('el desglose suma exactamente el discount_total_cents del período', async () => {
    const pedido = await pedidoVentaFuturo();
    await insertarDescuentos(pedido, [
      { origin: 'promotion', labelSnapshot: 'TEST-FIN Martes', amountCents: 500 },
      { origin: 'coupon', labelSnapshot: 'TESTFIN10', amountCents: 300 },
    ]);
    // El total de descuentos del pedido tiene que coincidir con sus filas,
    // como lo deja `createOrder` en la práctica.
    await dataSource.query(`update orders set discount_total_cents = 800 where id = $1`, [pedido]);

    const res = await reporte('daily', FUTURE_DAY);
    const suma = res.body.descuentosPorCausa.reduce(
      (acc: number, d: { amountCents: number }) => acc + d.amountCents,
      0,
    );
    expect(suma).toBe(800);
    expect(suma).toBe(res.body.ventas.discountTotalCents);
  });

  it('no cuenta los descuentos de pedidos que no son venta', async () => {
    const pedido = await pedidoVentaFuturo();
    await cancelar(pedido, 'Cancelado con descuento registrado');
    await insertarDescuentos(pedido, [
      { origin: 'promotion', labelSnapshot: 'TEST-FIN Cancelado', amountCents: 500 },
    ]);

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.descuentosPorCausa).toHaveLength(0);
  });

  it('separa quote_honor de la causa real', async () => {
    const pedido = await pedidoVentaFuturo();
    await insertarDescuentos(pedido, [
      { origin: 'quote_honor', labelSnapshot: 'Cotización respetada', amountCents: 500 },
    ]);

    const res = await reporte('daily', FUTURE_DAY);
    expect(res.body.descuentosPorCausa).toEqual([
      { origin: 'quote_honor', labelSnapshot: 'Cotización respetada', amountCents: 500 },
    ]);
  });

  it('devuelve el desglose vacío en un período sin descuentos', async () => {
    const res = await reporte('daily', '2020-01-01');
    expect(res.status).toBe(200);
    expect(res.body.descuentosPorCausa).toEqual([]);
  });

  it('no cambia el margen', async () => {
    // Mismo pedido, mismo total_cents: lo único que cambia son las filas de
    // `order_discounts`. El margen tiene que quedar idéntico.
    const pedido = await pedidoVentaFuturo();
    const sin = (await reporte('daily', FUTURE_DAY)).body;
    await insertarDescuentos(pedido, [
      { origin: 'promotion', labelSnapshot: 'TEST-FIN Margen', amountCents: 500 },
    ]);
    const con = (await reporte('daily', FUTURE_DAY)).body;

    expect(con.descuentosPorCausa).toHaveLength(1);
    expect(con.ventas.totalCents).toBe(sin.ventas.totalCents);
    expect(con.margenCents).toBe(sin.margenCents);
  });

  it.each([['staff', () => staffToken], ['customer', () => customerToken]])(
    '%s no ve el reporte', async (_rol, token) => {
    await request(server).get('/admin/finance/report?period=daily').set(auth(token())).expect(403);
  });
});
