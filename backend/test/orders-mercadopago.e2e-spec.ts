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
import { MERCADO_PAGO_CLIENT } from '../src/modules/payments/mercado-pago.client';
import { createCatalogFixture, CatalogFixture } from './fixtures/catalog-fixtures';

/**
 * Cuadrado propio de este archivo (mismo motivo y mismo mecanismo que
 * `orders-create.e2e-spec.ts`/`orders-tracking.e2e-spec.ts`/etc.: Jest corre
 * los specs e2e en workers concurrentes contra la misma base, y
 * `ZoneResolverService.resolveZoneForPoint` desempata entre todas las zonas
 * activas que cubren un punto). Este rango (lng [-68.660,-68.650], lat
 * [-31.660,-31.650]) no se superpone con ninguno de los usados por los
 * demás archivos e2e.
 *
 * `StoreHoursService`/`Repository<StoreSettings>` se reemplazan por stubs
 * fijos, mismo motivo y mismo mecanismo que `orders-create.e2e-spec.ts`:
 * este archivo no depende de las filas reales de
 * `business_hours`/`store_settings`, que `store.e2e-spec.ts` muta en
 * paralelo.
 */
const SQUARE_MP =
  'POLYGON((-68.660 -31.660, -68.660 -31.650, -68.650 -31.650, -68.650 -31.660, -68.660 -31.660))';
const TEST_POINT = { lat: -31.655, lng: -68.655 };
const DEFAULT_ZONE_FEE_CENTS = 150000;

describe('Creación de pedido con Mercado Pago (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;
  let createPreference: jest.Mock;

  let customerId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;

  let grande: string;
  let comun: string;
  let napolitana: string;

  /** Pedidos creados por los tests, borrados scoped por id en `afterEach`. */
  const createdOrderIds: string[] = [];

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
    return rows[0].id;
  };

  /** Pedido válido mínimo: 1 pizza grande napolitana, masa común. */
  const pedidoValido = (idempotencyKey: string): Record<string, unknown> => ({
    idempotencyKey,
    addressId,
    items: [
      { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
    ],
  });

  beforeAll(async () => {
    env = loadEnv();
    createPreference = jest.fn();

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
      .overrideProvider(MERCADO_PAGO_CLIENT)
      .useValue({
        createPreference,
        getPayment: jest.fn(),
        findPaymentByExternalReference: jest.fn(),
        refund: jest.fn(),
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;

    customerId = await seedUser('cliente-mp@gmail.com', 'g-mp-1');
    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-mp@gmail.com');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro MP', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 30, 45, true)
       returning id`,
      [SQUARE_MP, DEFAULT_ZONE_FEE_CENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Siempre Viva 742', 'Portón azul', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    createPreference.mockReset();

    if (createdOrderIds.length > 0) {
      // `payments.order_id` no tiene `ON DELETE CASCADE`: hay que borrarlo a
      // mano antes de borrar `orders`, o la FK rechaza el delete.
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  it('un pedido de Mercado Pago queda esperando pago y devuelve el link de checkout', async () => {
    createPreference.mockResolvedValue({
      id: 'pref-1',
      initPoint: 'https://mp/checkout/pref-1',
    });
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('mp-1'), paymentMethod: 'mercadopago' });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body).toMatchObject({
      status: 'pending_payment',
      checkoutUrl: 'https://mp/checkout/pref-1',
    });
    expect(createPreference).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: res.body.id, totalCents: 870000 }),
    );

    const [pago] = await dataSource.query(
      `select provider, status, mp_payment_id from payments where order_id = $1`,
      [res.body.id],
    );
    expect(pago).toMatchObject({
      provider: 'mercadopago',
      status: 'pending',
      mp_payment_id: null,
    });
  });

  it('expira a los 30 minutos de creado', async () => {
    createPreference.mockResolvedValue({ id: 'pref-2', initPoint: 'https://mp/x' });
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('mp-2'), paymentMethod: 'mercadopago' });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);

    const [o] = await dataSource.query(
      `select expires_at - created_at as ventana from orders where id = $1`,
      [res.body.id],
    );
    expect(o.ventana).toMatchObject({ minutes: 30 });
  });

  /**
   * Final review, Critical 2: el link de pago tiene que vencer junto con el
   * pedido. Se compara contra el `expires_at` REAL guardado en la base (no
   * un "más o menos 30 minutos" calculado en el test).
   */
  it('la preferencia vence en el mismo instante que orders.expires_at', async () => {
    createPreference.mockResolvedValue({ id: 'pref-exp', initPoint: 'https://mp/exp' });
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('mp-exp'), paymentMethod: 'mercadopago' });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);

    const [o] = await dataSource.query(
      `select expires_at, created_at from orders where id = $1`,
      [res.body.id],
    );
    expect(createPreference).toHaveBeenCalledTimes(1);
    const [{ expiresAt }] = createPreference.mock.calls[0];
    expect(expiresAt).toBeInstanceOf(Date);
    expect(expiresAt.getTime()).toBe(new Date(o.expires_at).getTime());
    expect(expiresAt.getTime() - new Date(o.created_at).getTime()).toBe(30 * 60 * 1000);
  });

  /**
   * Final review, Important 3: el `checkoutUrl` sólo vivía en la respuesta
   * de la PRIMERA llamada. Un reintento con la misma `idempotencyKey`
   * (respuesta perdida en la red) devolvía el pedido `pending_payment` sin
   * ninguna forma de pagarlo.
   */
  it('un reintento idempotente y el GET devuelven el mismo checkoutUrl', async () => {
    createPreference.mockResolvedValue({
      id: 'pref-replay',
      initPoint: 'https://mp/checkout/pref-replay',
    });
    const primero = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('mp-replay'), paymentMethod: 'mercadopago' });
    expect(primero.status).toBe(201);
    createdOrderIds.push(primero.body.id);
    expect(primero.body.checkoutUrl).toBe('https://mp/checkout/pref-replay');

    const [pago] = await dataSource.query(
      `select mp_preference_id, checkout_url from payments where order_id = $1`,
      [primero.body.id],
    );
    expect(pago).toEqual({
      mp_preference_id: 'pref-replay',
      checkout_url: 'https://mp/checkout/pref-replay',
    });

    const repetido = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('mp-replay'), paymentMethod: 'mercadopago' });
    expect(repetido.status).toBe(201);
    expect(repetido.body.id).toBe(primero.body.id);
    expect(repetido.body.status).toBe('pending_payment');
    expect(repetido.body.checkoutUrl).toBe(primero.body.checkoutUrl);
    // El reintento no pide una preferencia nueva: el insert choca contra
    // el UNIQUE de la clave antes de llegar a Mercado Pago.
    expect(createPreference).toHaveBeenCalledTimes(1);

    const detalle = await request(server)
      .get(`/orders/${primero.body.id}`)
      .set(auth(customerToken));
    expect(detalle.status).toBe(200);
    expect(detalle.body.checkoutUrl).toBe('https://mp/checkout/pref-replay');

    const mios = await request(server).get('/orders/mine').set(auth(customerToken));
    expect(
      mios.body.find((o: { id: string }) => o.id === primero.body.id)?.checkoutUrl,
    ).toBe('https://mp/checkout/pref-replay');

    // Una vez que el pedido deja de esperar el pago, el link ya no se expone.
    await dataSource.query(`update orders set status = 'expired' where id = $1`, [
      primero.body.id,
    ]);
    const expirado = await request(server)
      .get(`/orders/${primero.body.id}`)
      .set(auth(customerToken));
    expect(expirado.body.checkoutUrl).toBeUndefined();
  });

  it('si Mercado Pago falla, no queda ningún pedido a medio crear', async () => {
    createPreference.mockRejectedValue(new Error('MP caído'));
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('mp-3'), paymentMethod: 'mercadopago' });
    expect(res.status).toBe(502);

    const filas = await dataSource.query(
      `select id from orders where idempotency_key = 'mp-3'`,
    );
    expect(filas).toHaveLength(0);
  });

  it('un pedido de Mercado Pago no acepta vuelto de efectivo', async () => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        ...pedidoValido('mp-4'),
        paymentMethod: 'mercadopago',
        cashChangeForCents: 500000,
      });
    expect(res.status).toBe(400);
    expect(createPreference).not.toHaveBeenCalled();
  });

  it('un pedido en efectivo sigue funcionando igual que antes', async () => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        ...pedidoValido('mp-5'),
        paymentMethod: 'cash',
        cashChangeForCents: 1000000,
      });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body).toMatchObject({
      status: 'pending_acceptance',
      paymentStatus: 'pending',
    });
    expect(res.body.checkoutUrl).toBeUndefined();
    expect(createPreference).not.toHaveBeenCalled();

    const [pago] = await dataSource.query(
      `select provider, cash_change_for_cents from payments where order_id = $1`,
      [res.body.id],
    );
    expect(pago).toMatchObject({ provider: 'cash', cash_change_for_cents: 1000000 });
  });
});
