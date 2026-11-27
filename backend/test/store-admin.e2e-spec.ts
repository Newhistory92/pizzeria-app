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

describe('Configuración del local para admin (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  const seededHourIds: string[] = [];

  /** Header `Authorization: Bearer <token>` para supertest. */
  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /**
   * Firma un JWT exactamente como `AuthService.issueAccessToken` (mismo
   * secreto, mismo payload `{ sub, email, role }`), igual que
   * `catalog-admin.e2e-spec.ts`: se ejercita el `RolesGuard` real sobre un
   * token real, no un guard mockeado.
   */
  const signToken = (role: UserRole, email: string): string =>
    jwt.sign({ sub: 'test-user', email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedStaffEmail = async (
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

    await seedStaffEmail('admin-store@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-store@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-store@pizzeria.com');
    staffToken = signToken(UserRole.STAFF, 'mostrador-store@pizzeria.com');
  });

  afterEach(async () => {
    // Deja el singleton de `store_settings` y `business_hours` como estaban
    // antes de cada test, para no contaminar otras specs (ej.
    // `store-status.e2e-spec.ts`) que también tocan esas tablas.
    await dataSource.query(
      `update store_settings
       set accepting_orders = true, min_order_amount_cents = 0,
           report_day_cutoff_hour = 6, timezone = 'America/Argentina/Buenos_Aires'
       where id = 1`,
    );
    if (seededHourIds.length > 0) {
      await dataSource.query(`delete from business_hours where id = any($1)`, [
        seededHourIds,
      ]);
      seededHourIds.length = 0;
    } else {
      await dataSource.query(`delete from business_hours`);
    }
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-store@pizzeria.com', 'mostrador-store@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('admin pausa y reanuda la toma de pedidos', async () => {
    await request(server)
      .post('/admin/orders/pause')
      .set(auth(adminToken))
      .expect(200);
    expect((await request(server).get('/store/status')).body.acceptingOrders).toBe(
      false,
    );

    await request(server)
      .post('/admin/orders/resume')
      .set(auth(adminToken))
      .expect(200);
    expect((await request(server).get('/store/status')).body.acceptingOrders).toBe(
      true,
    );
  });

  it('staff también puede pausar pedidos cuando la cocina se saturó', async () => {
    await request(server)
      .post('/admin/orders/pause')
      .set(auth(staffToken))
      .expect(200);
  });

  it('staff no puede cambiar horarios ni el mínimo de compra', async () => {
    await request(server)
      .patch('/admin/store-settings')
      .set(auth(staffToken))
      .send({ minOrderAmountCents: 500000 })
      .expect(403);
    await request(server)
      .put('/admin/business-hours')
      .set(auth(staffToken))
      .send({ hours: [] })
      .expect(403);
  });

  it('rechaza un horario con formato inválido', async () => {
    await request(server)
      .put('/admin/business-hours')
      .set(auth(adminToken))
      .send({
        hours: [{ dayOfWeek: 9, openTime: '99:99', closeTime: '23:00' }],
      })
      .expect(400);
  });

  it('admin puede cambiar el mínimo de compra', async () => {
    const res = await request(server)
      .patch('/admin/store-settings')
      .set(auth(adminToken))
      .send({ minOrderAmountCents: 500000 })
      .expect(200);
    expect(res.body.minOrderAmountCents).toBe(500000);

    const row = await dataSource.query(
      `select min_order_amount_cents from store_settings where id = 1`,
    );
    expect(Number(row[0].min_order_amount_cents)).toBe(500000);
  });

  it('admin reemplaza el set completo de horarios', async () => {
    const res = await request(server)
      .put('/admin/business-hours')
      .set(auth(adminToken))
      .send({
        hours: [
          { dayOfWeek: 1, openTime: '19:00', closeTime: '23:30' },
          { dayOfWeek: 2, openTime: '19:00', closeTime: '23:30' },
        ],
      })
      .expect(200);
    expect(res.body).toHaveLength(2);

    const rows = await dataSource.query(`select day_of_week from business_hours`);
    expect(rows).toHaveLength(2);
  });

  it('un cliente no puede pausar pedidos', async () => {
    const customerToken = signToken(UserRole.CUSTOMER, 'cliente-store@gmail.com');
    await request(server)
      .post('/admin/orders/pause')
      .set(auth(customerToken))
      .expect(403);
  });

  it('un request sin token es 401, no 403', async () => {
    await request(server).post('/admin/orders/pause').expect(401);
  });
});
