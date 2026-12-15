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
 * Task 1 (plan dashboard modo cocina y pedidos): `OrderDto.orderNumber`, el
 * número correlativo y legible que la cocina usa para nombrar un pedido en
 * voz alta en lugar del UUID.
 *
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e de `orders`: ver el comentario de `orders-kitchen.e2e-spec.ts`): este
 * rango (lng [-68.330,-68.320], lat [-31.330,-31.320]) no se superpone con
 * ninguno de los usados por otros specs (ver `grep POLYGON` sobre `test/`).
 *
 * Crea pedidos reales vía `POST /orders` (igual que
 * `orders-create.e2e-spec.ts`), no por SQL directo: lo que se prueba acá es
 * que la secuencia de la base efectivamente asigna un número creciente a
 * cada pedido nuevo, no sólo que el mapeo del DTO sepa leer la columna.
 */
const SQUARE_ORDER_NUMBER =
  'POLYGON((-68.330 -31.330, -68.330 -31.320, -68.320 -31.320, -68.320 -31.330, -68.330 -31.330))';
const TEST_POINT = { lat: -31.325, lng: -68.325 };

describe('Número de pedido correlativo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let fixture: CatalogFixture;

  let customerId: string;
  let adminUserId: string;
  let customerToken: string;
  let adminToken: string;
  let zoneId: string;
  let addressId: string;

  let grande: string;
  let comun: string;
  let napolitana: string;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const staffEmails: string[] = [];

  let idempotencySeq = 0;
  const nextIdempotencyKey = (): string => `order-number-${++idempotencySeq}`;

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

  const whitelistStaff = async (email: string, role: 'admin' | 'staff'): Promise<void> => {
    staffEmails.push(email);
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email, role],
    );
  };

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Mismo motivo que `orders-create.e2e-spec.ts`: este archivo no
      // depende de las filas reales de `business_hours`/`store_settings`.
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

    customerId = await seedUser('cliente-order-number@gmail.com', 'g-order-number-1');
    adminUserId = await seedUser(
      'admin-order-number@pizzeria.com',
      'g-order-number-admin',
      UserRole.ADMIN,
    );
    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-order-number@gmail.com');
    adminToken = signToken(adminUserId, UserRole.ADMIN, 'admin-order-number@pizzeria.com');
    await whitelistStaff('admin-order-number@pizzeria.com', 'admin');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro order-number', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_ORDER_NUMBER],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Order Number 1', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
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
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(
      `delete from staff_allowed_emails where email = any($1)`,
      [staffEmails],
    );
    await dataSource.query(`delete from users where id = any($1)`, [
      createdUserIds,
    ]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  const crearPedido = async (): Promise<Record<string, any>> => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey: nextIdempotencyKey(),
        addressId,
        paymentMethod: 'cash',
        items: [
          { sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] },
        ],
      });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    return res.body;
  };

  const getOrder = async (id: string): Promise<Record<string, any>> => {
    const res = await request(server).get(`/orders/${id}`).set(auth(customerToken));
    expect(res.status).toBe(200);
    return res.body;
  };

  const getKitchenQueue = async (): Promise<Array<Record<string, any>>> => {
    const res = await request(server).get('/admin/orders').set(auth(adminToken));
    expect(res.status).toBe(200);
    return res.body;
  };

  it('asigna un número correlativo y creciente a cada pedido', async () => {
    const primero = await crearPedido();
    const segundo = await crearPedido();
    expect(Number.isInteger(primero.orderNumber)).toBe(true);
    expect(primero.orderNumber).toBeGreaterThan(0);
    expect(segundo.orderNumber).toBe(primero.orderNumber + 1);
  });

  it('devuelve el mismo número al leer el pedido', async () => {
    const creado = await crearPedido();
    const leido = await getOrder(creado.id);
    expect(leido.orderNumber).toBe(creado.orderNumber);
  });

  it('expone el número en la cola de cocina', async () => {
    const creado = await crearPedido();
    const cola = await getKitchenQueue();
    expect(cola.find((o) => o.id === creado.id)?.orderNumber).toBe(creado.orderNumber);
  });
});
