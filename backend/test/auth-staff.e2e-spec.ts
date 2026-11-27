import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { GOOGLE_OAUTH_CLIENT } from '../src/modules/auth/auth.service';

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

  const mockGoogleVerify = (payload: FakeGooglePayload): void => {
    verifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });
  };

  /** Header `Authorization: Bearer <token>` para pasarle a supertest con `.set(...)`. */
  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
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
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from users where google_id = 'g-staff-admin-check'`,
    );
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike 'mostrador@pizzeria.com'`,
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
});
