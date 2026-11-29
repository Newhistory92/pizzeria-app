import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { dataSource } from '../src/database/data-source';
import { AppModule } from '../src/app.module';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { PaymentStatus } from '../src/modules/payments/entities/payment.entity';
import { OrderExpiryService } from '../src/modules/orders/order-expiry.service';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e de `orders`/`payments`): este rango (lng [-68.750,-68.740], lat
 * [-31.750,-31.740]) no se superpone con ninguno de los usados por los
 * demás archivos e2e.
 *
 * Igual que `orders-kitchen.e2e-spec.ts`/`payments-refund.e2e-spec.ts`, los
 * pedidos se insertan directo por SQL con su snapshot ya armado: lo que se
 * prueba acá es `OrderExpiryService.expireStalePendingPayments`, no la
 * creación del pedido (`orders-mercadopago.e2e-spec.ts`). El test llama al
 * método directo, nunca al `@Cron`: el reloj del job no se testea.
 */
const SQUARE_EXPIRY =
  'POLYGON((-68.750 -31.750, -68.750 -31.740, -68.740 -31.740, -68.740 -31.750, -68.750 -31.750))';
const TEST_POINT = { lat: -31.745, lng: -68.745 };
const TOTAL_CENTS = 870000;

describe('Expiración de pedidos con pago pendiente (e2e)', () => {
  let app: NestFastifyApplication;
  let expiry: OrderExpiryService;

  let customerId: string;
  let zoneId: string;
  let addressId: string;

  const createdOrderIds: string[] = [];

  const seedUser = async (email: string, googleId: string): Promise<string> => {
    const rows = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test')
       returning id`,
      [email, googleId],
    );
    return rows[0].id;
  };

  interface SeedOrderOptions {
    status: OrderStatus;
    idempotencyKey: string;
    /** `null` para un pedido en efectivo, que nunca expira. */
    expiresAt: Date | null;
  }

  /**
   * Inserta un pedido de Mercado Pago (pedido + pago + primera fila de
   * historial) directo por SQL, ya en el estado y con el `expires_at`
   * pedidos por el test — mismo patrón que `orders-kitchen.e2e-spec.ts`/
   * `payments-refund.e2e-spec.ts`.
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
        customerId,
        addressId,
        'Av. Expiración 1',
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
        opts.expiresAt,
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
      [orderId, PaymentMethod.MERCADOPAGO, PaymentStatus.PENDING, TOTAL_CENTS, opts.idempotencyKey],
    );

    return orderId;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await dataSource.initialize();

    customerId = await seedUser('cliente-expiry@gmail.com', 'g-expiry-1');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro Expiry', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_EXPIRY],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Siempre Viva 742', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;

    expiry = app.get(OrderExpiryService);
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
    }
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await dataSource.destroy();
    await app.close();
  });

  it('expira un pedido cuyo plazo de pago venció', async () => {
    const vencidoId = await seedOrder({
      status: OrderStatus.PENDING_PAYMENT,
      idempotencyKey: 'expiry-1',
      expiresAt: new Date(Date.now() - 60 * 1000),
    });

    const cuantos = await expiry.expireStalePendingPayments(new Date());
    expect(cuantos).toBe(1);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      vencidoId,
    ]);
    expect(o.status).toBe('expired');

    const hist = await dataSource.query(
      `select status, changed_by_user_id from order_status_history
       where order_id = $1 order by created_at desc limit 1`,
      [vencidoId],
    );
    expect(hist[0]).toMatchObject({ status: 'expired', changed_by_user_id: null });
  });

  it('no toca un pedido cuyo plazo sigue vigente', async () => {
    const vigenteId = await seedOrder({
      status: OrderStatus.PENDING_PAYMENT,
      idempotencyKey: 'expiry-2',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    await expiry.expireStalePendingPayments(new Date());

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      vigenteId,
    ]);
    expect(o.status).toBe('pending_payment');
  });

  it('no expira un pedido que ya se pagó justo antes del corte', async () => {
    const vencidoId = await seedOrder({
      status: OrderStatus.PENDING_PAYMENT,
      idempotencyKey: 'expiry-3',
      expiresAt: new Date(Date.now() - 60 * 1000),
    });

    // Simula al webhook ganando la carrera: el pago se confirma (y el
    // pedido avanza) justo antes de que corra el job.
    await dataSource.query(`update orders set status = 'pending_acceptance' where id = $1`, [
      vencidoId,
    ]);

    const cuantos = await expiry.expireStalePendingPayments(new Date());
    expect(cuantos).toBe(0);

    const [o] = await dataSource.query(`select status from orders where id = $1`, [
      vencidoId,
    ]);
    expect(o.status).toBe('pending_acceptance');
  });
});
