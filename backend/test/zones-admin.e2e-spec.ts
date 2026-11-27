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
 * Cuadrado válido de referencia (anillo cerrado, orden `lng lat`), igual
 * convención que `zones.e2e-spec.ts`.
 */
const SQUARE_A =
  'POLYGON((-68.560 -31.560, -68.560 -31.550, -68.550 -31.550, -68.550 -31.560, -68.560 -31.560))';

/** Mismo anillo que SQUARE_A pero sin el punto de cierre repetido. */
const OPEN_RING =
  'POLYGON((-68.560 -31.560, -68.560 -31.550, -68.550 -31.550, -68.550 -31.560))';

/** Anillo que se autointerseca (forma de "corbatín"), cierra pero es inválido. */
const SELF_INTERSECTING =
  'POLYGON((-68.560 -31.560, -68.550 -31.550, -68.560 -31.550, -68.550 -31.560, -68.560 -31.560))';

describe('ABM de zonas de entrega para admin (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  const seededZoneIds: string[] = [];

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

    await seedStaffEmail('admin-zonas@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-zonas@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-zonas@pizzeria.com');
    staffToken = signToken(UserRole.STAFF, 'mostrador-zonas@pizzeria.com');
  });

  afterEach(async () => {
    if (seededZoneIds.length > 0) {
      await dataSource.query(`delete from delivery_zones where id = any($1)`, [
        seededZoneIds,
      ]);
      seededZoneIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-zonas@pizzeria.com', 'mostrador-zonas@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('rechaza un polígono de zona que no cierra', async () => {
    const res = await request(server)
      .post('/admin/zones')
      .set(auth(adminToken))
      .send({
        name: 'Mala',
        polygon: OPEN_RING,
        deliveryFeeCents: 90000,
        etaMinMinutes: 20,
        etaMaxMinutes: 35,
      });
    expect(res.status).toBe(400);
  });

  it('rechaza una zona con ETA mínima mayor que la máxima', async () => {
    const res = await request(server)
      .post('/admin/zones')
      .set(auth(adminToken))
      .send({
        name: 'Mala',
        polygon: SQUARE_A,
        deliveryFeeCents: 90000,
        etaMinMinutes: 40,
        etaMaxMinutes: 20,
      });
    expect(res.status).toBe(400);
  });

  it('rechaza un polígono que se autointerseca', async () => {
    const res = await request(server)
      .post('/admin/zones')
      .set(auth(adminToken))
      .send({
        name: 'Mala',
        polygon: SELF_INTERSECTING,
        deliveryFeeCents: 90000,
        etaMinMinutes: 20,
        etaMaxMinutes: 35,
      });
    expect(res.status).toBe(400);
  });

  it('admin crea, lista, actualiza y desactiva una zona válida', async () => {
    const createRes = await request(server)
      .post('/admin/zones')
      .set(auth(adminToken))
      .send({
        name: 'Centro',
        polygon: SQUARE_A,
        deliveryFeeCents: 90000,
        etaMinMinutes: 20,
        etaMaxMinutes: 35,
      })
      .expect(201);
    expect(createRes.body.name).toBe('Centro');
    expect(createRes.body.active).toBe(true);
    seededZoneIds.push(createRes.body.id);

    const listRes = await request(server)
      .get('/admin/zones')
      .set(auth(adminToken))
      .expect(200);
    expect(
      listRes.body.some((z: { id: string }) => z.id === createRes.body.id),
    ).toBe(true);

    const patchRes = await request(server)
      .patch(`/admin/zones/${createRes.body.id}`)
      .set(auth(adminToken))
      .send({ deliveryFeeCents: 120000 })
      .expect(200);
    expect(patchRes.body.deliveryFeeCents).toBe(120000);

    await request(server)
      .delete(`/admin/zones/${createRes.body.id}`)
      .set(auth(adminToken))
      .expect(200);

    const row = await dataSource.query(
      `select active from delivery_zones where id = $1`,
      [createRes.body.id],
    );
    expect(row[0].active).toBe(false);
  });

  it('staff no puede crear zonas', async () => {
    await request(server)
      .post('/admin/zones')
      .set(auth(staffToken))
      .send({
        name: 'Centro',
        polygon: SQUARE_A,
        deliveryFeeCents: 90000,
        etaMinMinutes: 20,
        etaMaxMinutes: 35,
      })
      .expect(403);
  });

  it('un request sin token es 401, no 403', async () => {
    await request(server).get('/admin/zones').expect(401);
  });

  it('devuelve 404 al actualizar una zona que no existe', async () => {
    await request(server)
      .patch('/admin/zones/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ deliveryFeeCents: 1000 })
      .expect(404);
  });
});
