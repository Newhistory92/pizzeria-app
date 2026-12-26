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

/**
 * `GET /admin/crusts` (Task 3 del plan del dashboard de Marketing): masas con
 * su precio por tamaño. Admin-only: staff recibe 403. Incluye masas sin
 * precios cargados, con `prices: []`.
 */
describe('GET /admin/crusts (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  const seededCrustIds: string[] = [];
  const seededSizeIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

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

  const seedCrust = async (name: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into crusts (name) values ($1) returning id`,
      [name],
    );
    seededCrustIds.push(row.id);
    return row.id;
  };

  const seedSize = async (name: string, sortOrder: number): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into sizes (name, sort_order) values ($1, $2) returning id`,
      [name, sortOrder],
    );
    seededSizeIds.push(row.id);
    return row.id;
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

    await seedStaffEmail('admin-crusts-list@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-crusts-list@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-crusts-list@pizzeria.com');
    staffToken = signToken(UserRole.STAFF, 'mostrador-crusts-list@pizzeria.com');
  });

  afterEach(async () => {
    if (seededCrustIds.length > 0) {
      await dataSource.query(
        `delete from crust_prices where crust_id = any($1)`,
        [seededCrustIds],
      );
      await dataSource.query(`delete from crusts where id = any($1)`, [
        seededCrustIds,
      ]);
      seededCrustIds.length = 0;
    }
    if (seededSizeIds.length > 0) {
      await dataSource.query(`delete from sizes where id = any($1)`, [
        seededSizeIds,
      ]);
      seededSizeIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-crusts-list@pizzeria.com', 'mostrador-crusts-list@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('devuelve las masas con su precio por tamaño', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const crustId = await seedCrust(`Clasica crusts ${suffix}`);
    const sizeId = await seedSize(`Mediana crusts ${suffix}`, 20);
    await dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents)
       values ($1, $2, $3)`,
      [crustId, sizeId, 150000],
    );

    const res = await request(server)
      .get('/admin/crusts')
      .set(auth(adminToken))
      .expect(200);

    const crust = res.body.find((c: { id: string }) => c.id === crustId);
    expect(crust).toEqual({
      id: crustId,
      name: `Clasica crusts ${suffix}`,
      prices: [{ sizeId, extraPriceCents: 150000 }],
    });
  });

  it('devuelve una masa sin precios cargados con prices vacío', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const crustId = await seedCrust(`Sin precio crusts ${suffix}`);

    const res = await request(server)
      .get('/admin/crusts')
      .set(auth(adminToken))
      .expect(200);

    const crust = res.body.find((c: { id: string }) => c.id === crustId);
    expect(crust).toEqual({
      id: crustId,
      name: `Sin precio crusts ${suffix}`,
      prices: [],
    });
  });

  it('rechaza a un staff', async () => {
    await request(server)
      .get('/admin/crusts')
      .set(auth(staffToken))
      .expect(403);
  });
});
