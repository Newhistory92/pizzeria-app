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
import { createCatalogFixture, CatalogFixture } from './fixtures/catalog-fixtures';

/**
 * Cuadrado propio de este archivo (ver el mismo patrón, y la misma razón,
 * en `addresses.e2e-spec.ts`/`zones.e2e-spec.ts`/`zones-admin.e2e-spec.ts`):
 * Jest corre los specs e2e en workers separados contra la misma base, y
 * `ZoneResolverService.resolveZoneForPoint` desempata por
 * `delivery_fee_cents ASC` entre *todas* las zonas activas que cubren un
 * punto, así que un cuadrado que se superponga con el de otro archivo podría
 * resolver a la zona de ese otro archivo. Este rango
 * (lng [-68.620,-68.610], lat [-31.620,-31.610]) no se superpone con
 * ninguno de los usados por esos archivos ni por `dev-seed.ts`.
 *
 * Este archivo NO toca `store_settings`/`business_hours` (ver la nota del
 * brief de Task 4 y el comentario al tope de `store.e2e-spec.ts`): esas
 * filas son un singleton global que el plan 1 ya tuvo que dejar de mutar en
 * paralelo desde specs de archivos distintos para no reabrir una carrera
 * real. Y no basta con no ESCRIBIRLAS: `store.e2e-spec.ts` sí las muta (ésa
 * es la configuración/horarios que prueba), y como Jest corre los specs e2e
 * en workers concurrentes contra la misma base, un simple READ de
 * `accepting_orders` desde este archivo podía caer, por pura mala suerte de
 * timing, justo en el instante en que ese otro archivo la había puesto en
 * `false` para su propio test — lo que de hecho se observó como un 409
 * intermitente al correr `npm test` completo. Por eso `StoreHoursService`
 * Y el repositorio de `StoreSettings` se reemplazan acá por stubs fijos
 * (ver `overrideProvider` más abajo, mismo mecanismo que
 * `auth-customer.e2e-spec.ts` usa para `GOOGLE_OAUTH_CLIENT`): así los
 * tests de este archivo no dependen en absoluto de las filas reales de
 * `business_hours`/`store_settings`. Los tres tests que sí necesitan
 * ejercitar el chequeo real de horario/pausa/mínimo contra la base viven en
 * el describe nuevo al final de `store.e2e-spec.ts`.
 */
const SQUARE_C =
  'POLYGON((-68.620 -31.620, -68.620 -31.610, -68.610 -31.610, -68.610 -31.620, -68.620 -31.620))';
const TEST_POINT = { lat: -31.615, lng: -68.615 };
const DEFAULT_ZONE_FEE_CENTS = 150000;

describe('Creación de pedido en efectivo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;

  let customerId: string;
  let otroUsuarioId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;
  let direccionDeOtro: string;

  let grande: string;
  let comun: string;
  let napolitana: string;

  /** Pedidos creados por los tests, borrados scoped por id en `afterEach`. */
  const createdOrderIds: string[] = [];
  /** Zonas extra creadas por tests puntuales; se desactivan en `afterEach` y se borran en `afterAll`. */
  const extraZoneIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /** Firma un JWT como `AuthService.issueAccessToken`, con `sub` = id real de `users`. */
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

  /** Pedido válido mínimo: 1 pizza grande napolitana, masa común, pago en efectivo. */
  const pedidoValido = (idempotencyKey: string): Record<string, unknown> => ({
    idempotencyKey,
    addressId,
    paymentMethod: 'cash',
    items: [
      { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
    ],
  });

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Ver comentario de `SQUARE_C` arriba: este archivo no depende de
      // las filas reales de `business_hours`/`store_settings`.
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

    customerId = await seedUser('cliente-pedidos@gmail.com', 'g-pedidos-1');
    otroUsuarioId = await seedUser('otro-pedidos@gmail.com', 'g-pedidos-2');
    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      'cliente-pedidos@gmail.com',
    );

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro pedidos', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 30, 45, true)
       returning id`,
      [SQUARE_C, DEFAULT_ZONE_FEE_CENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Siempre Viva 742', 'Portón azul', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;

    const [otraDireccion] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Otra', $2, $3, 'Otra dirección', $4)
       returning id`,
      [otroUsuarioId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    direccionDeOtro = otraDireccion.id;
  });

  afterEach(async () => {
    // Varios tests mutan el fee/estado de la zona compartida para probar la
    // reconciliación de envío y el rechazo por zona inactiva: se deja como
    // al principio para que el orden de los tests no importe.
    if (extraZoneIds.length > 0) {
      await dataSource.query(
        `update delivery_zones set active = false where id = any($1)`,
        [extraZoneIds],
      );
    }
    await dataSource.query(
      `update delivery_zones
       set delivery_fee_cents = $2, active = true, polygon = ST_SetSRID(ST_GeomFromText($3), 4326)
       where id = $1`,
      [zoneId, DEFAULT_ZONE_FEE_CENTS, SQUARE_C],
    );

    if (createdOrderIds.length > 0) {
      // `payments.order_id` no tiene `ON DELETE CASCADE` (a diferencia de
      // `order_items`/`order_status_history`): hay que borrarlo a mano antes
      // de borrar `orders`, o la FK rechaza el delete.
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
    await dataSource.query(`delete from addresses where id = any($1)`, [
      [addressId, direccionDeOtro],
    ]);
    await dataSource.query(`delete from delivery_zones where id = any($1)`, [
      [zoneId, ...extraZoneIds],
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, otroUsuarioId],
    ]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  it('un pedido en efectivo queda esperando que la cocina lo acepte', async () => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey: 'k-1',
        addressId,
        paymentMethod: 'cash',
        cashChangeForCents: 1000000,
        quotedDeliveryFeeCents: 150000,
        items: [
          { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
        ],
      });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body).toMatchObject({
      status: 'pending_acceptance',
      paymentStatus: 'pending',
      subtotalCents: 720000,
      deliveryFeeCents: 150000,
      totalCents: 870000,
    });

    const [pago] = await dataSource.query(
      `select provider, status, cash_change_for_cents from payments where order_id = $1`,
      [res.body.id],
    );
    expect(pago).toMatchObject({
      provider: 'cash',
      status: 'pending',
      cash_change_for_cents: 1000000,
    });
  });

  it('el mismo idempotencyKey dos veces devuelve el mismo pedido', async () => {
    const body = {
      idempotencyKey: 'k-2',
      addressId,
      paymentMethod: 'cash',
      items: [
        { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
      ],
    };
    const a = await request(server).post('/orders').set(auth(customerToken)).send(body);
    expect(a.status).toBe(201);
    createdOrderIds.push(a.body.id);

    const b = await request(server).post('/orders').set(auth(customerToken)).send(body);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);

    const filas = await dataSource.query(
      `select id from orders where idempotency_key = 'k-2'`,
    );
    expect(filas).toHaveLength(1);

    const pagos = await dataSource.query(
      `select id from payments where order_id = $1`,
      [a.body.id],
    );
    expect(pagos).toHaveLength(1);
  });

  it('si la zona de la dirección salió más caro, se cobra el envío que vio el cliente', async () => {
    await dataSource.query(
      `update delivery_zones set delivery_fee_cents = 300000 where id = $1`,
      [zoneId],
    );
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('k-6'), quotedDeliveryFeeCents: 150000 });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body.deliveryFeeCents).toBe(150000);
  });

  it('si salió más barato, el cliente paga el más barato', async () => {
    await dataSource.query(
      `update delivery_zones set delivery_fee_cents = 100000 where id = $1`,
      [zoneId],
    );
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('k-7'), quotedDeliveryFeeCents: 150000 });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body.deliveryFeeCents).toBe(100000);
  });

  /**
   * Final review, Critical 1: `Math.min(quoted, zoneFee)` con un `quoted`
   * negativo siempre ganaba, y el cliente se restaba del total lo que
   * quisiera. Se prueba el borde exacto (-1, no sólo un valor extremo) y que
   * no quede NINGÚN pedido creado con esa clave.
   */
  it.each([
    ['-1', -1, 'k-neg-1'],
    ['un valor muy negativo', -999999999, 'k-neg-2'],
  ])(
    'un quotedDeliveryFeeCents negativo (%s) se rechaza con 400 y no crea pedido',
    async (_label, quoted, key) => {
      const res = await request(server)
        .post('/orders')
        .set(auth(customerToken))
        .send({ ...pedidoValido(key), quotedDeliveryFeeCents: quoted });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/quotedDeliveryFeeCents/);

      const filas = await dataSource.query(
        `select id from orders where idempotency_key = $1`,
        [key],
      );
      expect(filas).toHaveLength(0);
    },
  );

  it('un quotedDeliveryFeeCents de 0 (el borde válido) sólo anula el envío, nunca resta del subtotal', async () => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('k-neg-0'), quotedDeliveryFeeCents: 0 });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body.deliveryFeeCents).toBe(0);
    expect(res.body.totalCents).toBe(res.body.subtotalCents);
    expect(res.body.totalCents).toBe(720000);
  });

  it('la base rechaza un pedido con envío o total negativo aunque se saltee la API', async () => {
    const insertar = (deliveryFee: number, total: number, key: string) =>
      dataSource.query(
        `insert into orders (
           user_id, address_id, address_formatted_snapshot, address_lat, address_lng,
           delivery_zone_id, eta_min_minutes, eta_max_minutes, status, subtotal_cents,
           delivery_fee_cents, discount_total_cents, total_cents, payment_method, idempotency_key
         ) values ($1,$2,'x',$3,$4,$5,30,45,'pending_acceptance',720000,$6,0,$7,'cash',$8)`,
        [customerId, addressId, TEST_POINT.lat, TEST_POINT.lng, zoneId, deliveryFee, total, key],
      );
    await expect(insertar(-1, 719999, 'k-neg-db-1')).rejects.toThrow(
      /CHK_orders_delivery_fee_cents_non_negative/,
    );
    await expect(insertar(0, -1, 'k-neg-db-2')).rejects.toThrow(
      /CHK_orders_total_cents_non_negative/,
    );
  });

  it('una dirección cuya zona quedó inactiva no puede pedir', async () => {
    await dataSource.query(
      `update delivery_zones set active = false where id = $1`,
      [zoneId],
    );
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoValido('k-8'));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/área de reparto/i);
  });

  /**
   * Final review, Important 5: la zona se vuelve a resolver por el punto de
   * la dirección al pedir, no se confía en el `delivery_zone_id` guardado
   * cuando se creó la dirección. Los dos polígonos de abajo caen DENTRO del
   * cuadrado propio de este archivo (`SQUARE_C`), así que no se superponen
   * con ningún otro spec e2e corriendo en paralelo.
   */
  it('si la zona se redibujó y la dirección quedó afuera, no puede pedir', async () => {
    // La zona sigue activa, pero ahora es un cuadradito en una esquina de
    // SQUARE_C que ya no cubre TEST_POINT (-31.615, -68.615).
    await dataSource.query(
      `update delivery_zones
       set polygon = ST_SetSRID(ST_GeomFromText($2), 4326)
       where id = $1`,
      [
        zoneId,
        'POLYGON((-68.620 -31.620, -68.620 -31.618, -68.618 -31.618, -68.618 -31.620, -68.620 -31.620))',
      ],
    );
    const [{ zona_guardada }] = await dataSource.query(
      `select delivery_zone_id as zona_guardada from addresses where id = $1`,
      [addressId],
    );
    expect(zona_guardada).toBe(zoneId); // la dirección todavía apunta a la zona vieja

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoValido('k-zona-1'));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/área de reparto/i);
    const filas = await dataSource.query(
      `select id from orders where idempotency_key = 'k-zona-1'`,
    );
    expect(filas).toHaveLength(0);
  });

  it('si ahora la cubre OTRA zona, el pedido usa la zona, el envío y la ETA de hoy', async () => {
    // La zona original con la que se guardó la dirección se desactiva, y
    // una zona nueva (más barata y con otra ETA) cubre hoy el punto.
    await dataSource.query(`update delivery_zones set active = false where id = $1`, [
      zoneId,
    ]);
    const [nueva] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro pedidos redibujada', ST_SetSRID(ST_GeomFromText($1), 4326), 120000, 20, 35, true)
       returning id`,
      [
        'POLYGON((-68.6155 -31.6155, -68.6155 -31.6145, -68.6145 -31.6145, -68.6145 -31.6155, -68.6155 -31.6155))',
      ],
    );
    extraZoneIds.push(nueva.id);

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      // El cliente vio el envío de la zona vieja (150000): la regla de
      // siempre (min(cotizado, zona de hoy)) le cobra el de la zona nueva.
      .send({ ...pedidoValido('k-zona-2'), quotedDeliveryFeeCents: 150000 });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body.deliveryFeeCents).toBe(120000);
    expect(res.body).toMatchObject({ etaMinMinutes: 20, etaMaxMinutes: 35 });

    const [o] = await dataSource.query(
      `select delivery_zone_id from orders where id = $1`,
      [res.body.id],
    );
    expect(o.delivery_zone_id).toBe(nueva.id);
  });

  it('la dirección de otro usuario no se puede usar', async () => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('k-9'), addressId: direccionDeOtro });
    expect(res.status).toBe(404);
  });

  it('no acepta un importe enviado por el cliente', async () => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({ ...pedidoValido('k-11'), totalCents: 1 });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    expect(res.body.totalCents).toBe(870000);
  });

  // Último a propósito: muta el catálogo (precio y nombre de `napolitana`)
  // de forma permanente. Si corriera antes de los tests de arriba, estos
  // dejarían de recibir el precio original (720000) que esperan.
  it('el pedido guarda snapshot: cambiar el catálogo después no lo altera', async () => {
    const [{ name: nombreOriginal }] = await dataSource.query(
      `select name from products where id = $1`,
      [napolitana],
    );

    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send(pedidoValido('k-10'));
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);

    await dataSource.query(
      `update product_sizes set base_price_cents = 999000
       where product_id = $1 and size_id = $2`,
      [napolitana, grande],
    );
    await dataSource.query(`update products set name = 'Renombrada' where id = $1`, [
      napolitana,
    ]);

    const vuelto = await request(server)
      .get(`/orders/${res.body.id}`)
      .set(auth(customerToken));
    expect(vuelto.status).toBe(200);
    expect(vuelto.body.totalCents).toBe(res.body.totalCents);
    expect(vuelto.body.items[0].halves[0].productNameSnapshot).toBe(
      nombreOriginal,
    );
  });
});
