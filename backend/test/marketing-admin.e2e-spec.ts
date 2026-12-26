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
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';

/**
 * Task 5 del plan de dashboard de marketing: `GET /admin/marketing/summary`,
 * admin-only. Mismo armado que `test/finance-expenses.e2e-spec.ts` (admin y
 * staff seedeados vía JWT firmado a mano + `staff_allowed_emails`, mismo
 * `overrideProvider(getRepositoryToken(StoreSettings))`). Los datos del
 * resumen los cubre `marketing-summary.e2e-spec.ts`; acá sólo se prueba la
 * capa HTTP: validación de `period`/`date` y el guard de rol.
 */
describe('Resumen de marketing para admin (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminId: string;
  let adminEmail: string;
  let adminAuth: Record<string, string>;
  let staffId: string;
  let staffEmail: string;
  let staffAuth: Record<string, string>;

  const signAuth = (
    userId: string,
    role: UserRole,
    email: string,
  ): Record<string, string> => ({
    Authorization: `Bearer ${jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    })}`,
  });

  const seedUser = async (
    email: string,
    googleId: string,
    role: UserRole,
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

    const s = Math.random().toString(36).slice(2, 10);

    adminEmail = `admin-mkt-summary-${s}@pizzeria.com`;
    adminId = await seedUser(adminEmail, `g-mkt-admin-${s}`, UserRole.ADMIN);
    await whitelistStaff(adminEmail, 'admin');
    adminAuth = signAuth(adminId, UserRole.ADMIN, adminEmail);

    staffEmail = `staff-mkt-summary-${s}@pizzeria.com`;
    staffId = await seedUser(staffEmail, `g-mkt-staff-${s}`, UserRole.STAFF);
    await whitelistStaff(staffEmail, 'staff');
    staffAuth = signAuth(staffId, UserRole.STAFF, staffEmail);
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email = any($1)`,
      [[adminEmail, staffEmail]],
    );
    await dataSource.query(`delete from users where id = any($1)`, [
      [adminId, staffId],
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('devuelve el resumen con el día comercial en curso', async () => {
    const res = await request(server)
      .get('/admin/marketing/summary?period=daily')
      .set(adminAuth)
      .expect(200);
    expect(res.body.currentBusinessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.period.kind).toBe('daily');
  });

  it('rechaza period ausente', async () => {
    await request(server)
      .get('/admin/marketing/summary')
      .set(adminAuth)
      .expect(400);
  });

  it('rechaza un period fuera del catálogo', async () => {
    await request(server)
      .get('/admin/marketing/summary?period=anual')
      .set(adminAuth)
      .expect(400);
  });

  it('rechaza un date mal formado en vez de caer al default', async () => {
    await request(server)
      .get('/admin/marketing/summary?period=daily&date=ayer')
      .set(adminAuth)
      .expect(400);
  });

  it('rechaza a un staff', async () => {
    await request(server)
      .get('/admin/marketing/summary?period=daily')
      .set(staffAuth)
      .expect(403);
  });
});
