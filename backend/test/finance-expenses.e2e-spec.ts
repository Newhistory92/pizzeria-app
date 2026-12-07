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
import { ExpenseDto } from '../src/modules/finance/expenses.service';

/**
 * Task 5 del plan de reportes financieros: ABM de gastos, admin-only (ni
 * siquiera staff — el único controller del proyecto con esa restricción).
 * Mismo armado que `test/stock-movements.e2e-spec.ts` (admin/staff/customer
 * seedeados vía JWT firmado a mano + `staff_allowed_emails`, mismo
 * `overrideProvider(getRepositoryToken(StoreSettings))`), pero sin catálogo
 * ni zonas: este módulo no toca pedidos ni delivery.
 */
describe('ABM de gastos para admin (e2e)', () => {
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
  let customerToken: string;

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

  /** Crea el gasto vía API y, si salió 201, lo deja registrado para el `afterEach`. */
  const crear = async (
    body: Record<string, unknown>,
  ): Promise<request.Response> => {
    const res = await request(server)
      .post('/admin/finance/expenses')
      .set(auth(adminToken))
      .send(body);
    if (res.status === 201 && res.body.id) {
      createdExpenseIds.push(res.body.id);
    }
    return res;
  };

  const listar = (query: string): Promise<request.Response> =>
    request(server)
      .get(`/admin/finance/expenses${query}`)
      .set(auth(adminToken));

  const editar = (
    id: string,
    body: Record<string, unknown>,
  ): Promise<request.Response> =>
    request(server)
      .patch(`/admin/finance/expenses/${id}`)
      .set(auth(adminToken))
      .send(body);

  const borrar = (id: string): Promise<request.Response> =>
    request(server)
      .delete(`/admin/finance/expenses/${id}`)
      .set(auth(adminToken));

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

    adminEmail = `admin-finance-${s}@pizzeria.com`;
    adminId = await seedUser(adminEmail, `g-finance-admin-${s}`, UserRole.ADMIN);
    await whitelistStaff(adminEmail, 'admin');
    adminToken = signToken(adminId, UserRole.ADMIN, adminEmail);

    staffEmail = `staff-finance-${s}@pizzeria.com`;
    staffId = await seedUser(staffEmail, `g-finance-staff-${s}`, UserRole.STAFF);
    await whitelistStaff(staffEmail, 'staff');
    staffToken = signToken(staffId, UserRole.STAFF, staffEmail);

    // Un cliente no necesita fila en la lista blanca: `RolesGuard` no la
    // consulta para rol `customer`.
    customerId = await seedUser(
      `cliente-finance-${s}@gmail.com`,
      `g-finance-customer-${s}`,
      UserRole.CUSTOMER,
    );
    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      `cliente-finance-${s}@gmail.com`,
    );
  });

  afterEach(async () => {
    if (createdExpenseIds.length > 0) {
      await dataSource.query(`delete from expenses where id = any($1)`, [
        createdExpenseIds,
      ]);
      createdExpenseIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from staff_allowed_emails where email = any($1)`, [
      [adminEmail, staffEmail],
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [adminId, staffId, customerId],
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('crea un gasto y lo devuelve con id', async () => {
    const res = await crear({
      category: 'repartidores',
      amountCents: 450000,
      description: 'Turno sábado',
      date: '2026-12-05',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      category: 'repartidores',
      amountCents: 450000,
      date: '2026-12-05',
    });
    expect(res.body.id).toBeDefined();
  });

  it.each([
    ['categoría inventada', { category: 'mercaderia' }],
    ['categoría de mercadería', { category: 'insumos' }],
    ['monto cero', { amountCents: 0 }],
    ['monto negativo', { amountCents: -100 }],
    ['monto no entero', { amountCents: 10.5 }],
    ['fecha inexistente', { date: '2026-02-30' }],
    ['fecha mal formada', { date: '5/12/2026' }],
    ['descripción vacía', { description: '  ' }],
  ])('rechaza %s', async (_caso, patch) => {
    const res = await crear({
      category: 'otros',
      amountCents: 1000,
      description: 'x',
      date: '2026-12-05',
      ...patch,
    });
    expect(res.status).toBe(400);
  });

  it('lista filtrando por rango y categoría', async () => {
    await crear({
      category: 'alquiler',
      amountCents: 100,
      description: 'a',
      date: '2026-11-01',
    });
    await crear({
      category: 'sueldos',
      amountCents: 200,
      description: 'b',
      date: '2026-12-05',
    });
    const res = await listar('?from=2026-12-01&to=2026-12-31');
    expect(res.body.map((e: ExpenseDto) => e.category)).toEqual(['sueldos']);
    expect((await listar('?category=alquiler')).body).toHaveLength(1);
  });

  it('edita un gasto de un período ya cerrado', async () => {
    const { body } = await crear({
      category: 'otros',
      amountCents: 1000,
      description: 'tipeado mal',
      date: '2026-01-05',
    });
    const res = await editar(body.id, { amountCents: 2000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      amountCents: 2000,
      category: 'otros',
      date: '2026-01-05',
    });
  });

  it('borra un gasto', async () => {
    const { body } = await crear({
      category: 'otros',
      amountCents: 1000,
      description: 'x',
      date: '2026-12-05',
    });
    expect((await borrar(body.id)).status).toBe(200);
    expect((await listar('')).body).toHaveLength(0);
  });

  it('editar un gasto que no existe da 404', async () => {
    expect((await editar(randomUUID(), { amountCents: 500 })).status).toBe(404);
  });

  it('borrar un gasto que no existe da 404', async () => {
    expect((await borrar(randomUUID())).status).toBe(404);
  });

  it.each([
    ['staff', () => staffToken],
    ['customer', () => customerToken],
  ])('%s no entra a /admin/finance/expenses', async (_rol, token) => {
    await request(server)
      .get('/admin/finance/expenses')
      .set(auth(token()))
      .expect(403);
    await request(server)
      .post('/admin/finance/expenses')
      .set(auth(token()))
      .send({ category: 'otros', amountCents: 1, description: 'x', date: '2026-12-05' })
      .expect(403);
  });
});
