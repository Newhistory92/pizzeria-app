import 'dotenv/config';
import { NotFoundException } from '@nestjs/common';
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
import { GOOGLE_OAUTH_CLIENT } from '../src/modules/auth/auth.service';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StaffWhitelistService } from '../src/modules/auth/staff-whitelist.service';
import { OrdersService } from '../src/modules/orders/orders.service';

/** Forma mínima de lo que `OAuth2Client.verifyIdToken` resuelve en producción. */
interface FakeGooglePayload {
  email: string;
  sub: string;
  name: string;
}

interface SeedStaffEmailInput {
  email: string;
  role: 'admin' | 'staff' | 'rider';
  active: boolean;
}

describe('Lista blanca de personal y guard de roles (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let verifyIdToken: jest.Mock;
  let staffToken: string;
  let adminToken: string;
  let env: ReturnType<typeof loadEnv>;

  const mockGoogleVerify = (payload: FakeGooglePayload): void => {
    verifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });
  };

  /** Header `Authorization: Bearer <token>` para pasarle a supertest con `.set(...)`. */
  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /** JWT firmado a mano (sin pasar por `/auth/google`) para el admin del ABM. */
  const signToken = (role: UserRole, email: string): string =>
    jwt.sign({ sub: 'test-admin-staff-abm', email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedStaffEmail = async (input: SeedStaffEmailInput): Promise<void> => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, $2, $3)
       on conflict (email) do update set role = excluded.role, active = excluded.active`,
      [input.email, input.role, input.active],
    );
  };

  const deactivateStaffEmail = async (email: string): Promise<void> => {
    await dataSource.query(
      `update staff_allowed_emails set active = false where email = $1`,
      [email],
    );
  };

  beforeAll(async () => {
    env = loadEnv();
    verifyIdToken = jest.fn();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GOOGLE_OAUTH_CLIENT)
      .useValue({ verifyIdToken })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    // Usado por el test "staff no puede tocar endpoints de admin": un
    // empleado `staff` real, logueado de antemano, cuyo token se reutiliza
    // en ese `it`.
    await seedStaffEmail({
      email: 'mostrador@pizzeria.com',
      role: 'staff',
      active: true,
    });
    mockGoogleVerify({
      email: 'mostrador@pizzeria.com',
      sub: 'g-staff-admin-check',
      name: 'Mostrador',
    });
    const { body } = await request(server)
      .post('/auth/google')
      .send({ idToken: 'x' });
    staffToken = body.accessToken;
    verifyIdToken.mockReset();

    // Usado por los tests de ABM de personal (Task 3): un admin firmado a
    // mano (sin pasar por `/auth/google`), por una fila propia en la lista
    // blanca para no competir con `mostrador@pizzeria.com`.
    await seedStaffEmail({
      email: 'admin-staff-abm@pizzeria.com',
      role: 'admin',
      active: true,
    });
    adminToken = signToken(UserRole.ADMIN, 'admin-staff-abm@pizzeria.com');
  });

  afterEach(async () => {
    verifyIdToken.mockReset();
    // Limpia lo que insertan estos tests para que la suite se pueda correr
    // repetidamente contra la misma base.
    // Nota: ni 'g-10' ni 'g-20' ni 'g-3' están en la lista de cleanup de
    // `auth-customer.e2e-spec.ts` (que borra 'g-1' y 'g-2' de forma
    // defensiva en su propio afterEach) — reusar cualquiera de esos dos
    // ids acá hacía que, al correr ambos archivos en paralelo, el cleanup
    // de aquel archivo borrara a mitad de este test un usuario que este
    // mismo test recién había creado.
    await dataSource.query(
      `delete from users where google_id in ('g-10', 'g-20', 'g-3')`,
    );
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike 'caja@pizzeria.com'`,
    );
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike 'nuevo@pizzeria.com'`,
    );
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from users where google_id = 'g-staff-admin-check'`,
    );
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike 'mostrador@pizzeria.com'`,
    );
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike 'admin-staff-abm@pizzeria.com'`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('un email en la lista blanca entra con su rol', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'staff', active: true });
    mockGoogleVerify({ email: 'caja@pizzeria.com', sub: 'g-20', name: 'Caja' });
    const res = await request(server).post('/auth/google').send({ idToken: 'x' });
    expect(res.body.user.role).toBe('staff');
  });

  it('un email que no está en la lista blanca entra como cliente, no como staff', async () => {
    mockGoogleVerify({ email: 'random@gmail.com', sub: 'g-3', name: 'R' });
    const res = await request(server).post('/auth/google').send({ idToken: 'x' });
    expect(res.body.user.role).toBe('customer');
  });

  // Review Focus 1
  it('un empleado desactivado pierde el acceso aunque su JWT siga vigente', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'staff', active: true });
    mockGoogleVerify({ email: 'caja@pizzeria.com', sub: 'g-20', name: 'Caja' });
    const { body } = await request(server).post('/auth/google').send({ idToken: 'x' });
    const token = body.accessToken;

    await request(server).get('/auth/me').set(auth(token)).expect(200);
    await deactivateStaffEmail('caja@pizzeria.com');

    const res = await request(server).get('/auth/me').set(auth(token));
    expect(res.status).toBe(403);
  });

  it('un cliente con token vigente no se ve afectado por la lista blanca', async () => {
    // Nota: `ana@gmail.com`/`g-1` son el fixture de `auth-customer.e2e-spec.ts`
    // (Task 3); se usa `ana2@gmail.com`/`g-10` acá para no competir por la
    // misma fila contra la misma base real cuando Jest corre ambos archivos
    // de test en paralelo.
    mockGoogleVerify({ email: 'ana2@gmail.com', sub: 'g-10', name: 'Ana' });
    const { body } = await request(server).post('/auth/google').send({ idToken: 'x' });
    await request(server).get('/auth/me').set(auth(body.accessToken)).expect(200);
  });

  it('staff no puede tocar endpoints de admin', async () => {
    const res = await request(server).post('/admin/staff-emails')
      .set(auth(staffToken)).send({ email: 'x@y.com', role: 'staff' });
    expect(res.status).toBe(403);
  });

  it('rechaza un alta con email inválido', async () => {
    const res = await request(server)
      .post('/admin/staff-emails')
      .set(auth(adminToken))
      .send({ email: 'no-es-un-email', role: 'staff' });
    expect(res.status).toBe(400);
  });

  it('rechaza un alta con un rol que no es de personal', async () => {
    const resCustomer = await request(server)
      .post('/admin/staff-emails')
      .set(auth(adminToken))
      .send({ email: 'caja@pizzeria.com', role: 'customer' });
    expect(resCustomer.status).toBe(400);

    const resPizzero = await request(server)
      .post('/admin/staff-emails')
      .set(auth(adminToken))
      .send({ email: 'caja@pizzeria.com', role: 'pizzero' });
    expect(resPizzero.status).toBe(400);
  });

  it('rechaza un alta duplicada con 409, sin importar mayúsculas', async () => {
    await request(server)
      .post('/admin/staff-emails')
      .set(auth(adminToken))
      .send({ email: 'nuevo@pizzeria.com', role: 'staff' })
      .expect(201);

    const res = await request(server)
      .post('/admin/staff-emails')
      .set(auth(adminToken))
      .send({ email: 'Nuevo@Pizzeria.com', role: 'staff' });
    expect(res.status).toBe(409);
    expect(res.body.message).toEqual(expect.any(String));
    expect(res.body.message.length).toBeGreaterThan(0);
  });

  it('cambia el rol de un email ya habilitado', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'admin', active: true });

    const res = await request(server)
      .patch('/admin/staff-emails/caja@pizzeria.com')
      .set(auth(adminToken))
      .send({ role: 'staff' });

    expect(res.status).toBe(200);
    expect(res.body.role).toBe('staff');
    expect(res.body.active).toBe(true);
  });

  it('un PATCH vacío o con rol inválido es 400', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'admin', active: true });

    const resEmpty = await request(server)
      .patch('/admin/staff-emails/caja@pizzeria.com')
      .set(auth(adminToken))
      .send({});
    expect(resEmpty.status).toBe(400);

    const resInvalidRole = await request(server)
      .patch('/admin/staff-emails/caja@pizzeria.com')
      .set(auth(adminToken))
      .send({ role: 'pizzero' });
    expect(resInvalidRole.status).toBe(400);
  });

  it('bajar de rol corta el acceso de admin en el request siguiente', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'admin', active: true });
    const token = signToken(UserRole.ADMIN, 'caja@pizzeria.com');
    await request(server).get('/admin/store-settings').set(auth(token)).expect(200);

    await request(server)
      .patch('/admin/staff-emails/caja@pizzeria.com')
      .set(auth(adminToken))
      .send({ role: 'staff' })
      .expect(200);

    const res = await request(server).get('/admin/store-settings').set(auth(token));
    expect(res.status).toBe(403);
  });

  it('subir de rol habilita sin volver a loguearse', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'staff', active: true });
    const token = signToken(UserRole.STAFF, 'caja@pizzeria.com');
    await request(server).get('/admin/store-settings').set(auth(token)).expect(403);

    await request(server)
      .patch('/admin/staff-emails/caja@pizzeria.com')
      .set(auth(adminToken))
      .send({ role: 'admin' })
      .expect(200);

    const res = await request(server).get('/admin/store-settings').set(auth(token));
    expect(res.status).toBe(200);
  });

  it('un cliente con token vigente no consulta la lista blanca al chequear el rol', async () => {
    // La fila `admin` activa es a propósito: si el guard resolviera el rol
    // vigente también para un token `customer`, este pedido pasaría.
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'admin', active: true });
    const token = signToken(UserRole.CUSTOMER, 'caja@pizzeria.com');
    const resolveRole = jest.spyOn(app.get(StaffWhitelistService), 'resolveRole');

    try {
      const res = await request(server).get('/admin/store-settings').set(auth(token));
      expect(res.status).toBe(403);
      expect(resolveRole).not.toHaveBeenCalled();
    } finally {
      resolveRole.mockRestore();
    }
  });

  it('la revocación tiene prioridad sobre la falta de permiso por rol', async () => {
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'staff', active: false });
    const token = signToken(UserRole.STAFF, 'caja@pizzeria.com');

    const res = await request(server).get('/admin/store-settings').set(auth(token));
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('El acceso de personal fue revocado');
  });

  it('`request.user.role` lleva el rol vigente a los handlers, no el del token', async () => {
    // `GET /orders/:id` no tiene `@Roles(...)`: la regla de acceso la decide
    // `findByIdFor` leyendo `request.user.role`, así que lo que se mira es
    // con qué `requester` lo llama el controller.
    await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'rider', active: true });
    const token = signToken(UserRole.STAFF, 'caja@pizzeria.com');
    const findByIdFor = jest
      .spyOn(app.get(OrdersService), 'findByIdFor')
      .mockRejectedValue(new NotFoundException());

    try {
      const orderId = '00000000-0000-4000-8000-000000000000';
      await request(server).get(`/orders/${orderId}`).set(auth(token)).expect(404);
      expect(findByIdFor).toHaveBeenCalledWith(
        orderId,
        expect.objectContaining({
          sub: 'test-admin-staff-abm',
          email: 'caja@pizzeria.com',
          role: UserRole.RIDER,
        }),
      );
    } finally {
      findByIdFor.mockRestore();
    }
  });
});
