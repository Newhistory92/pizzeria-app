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
 * `GET /admin/ingredients` (Task 2 del plan de receta de producto):
 * lista de insumos (id, nombre, unidad) para el selector del editor de
 * recetas. Admin-only, igual que `GET /admin/categories` y
 * `GET /admin/sizes`. Las pruebas de lectura/escritura de la receta en sí
 * (Tasks 3 y 4) se agregan a este mismo archivo más adelante.
 */
describe('GET /admin/ingredients (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  const seededIngredientIds: string[] = [];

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

  const seedIngredient = async (
    name: string,
    unit: string,
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into ingredients (name, unit, cost_per_unit_cents)
       values ($1, $2, 0) returning id`,
      [name, unit],
    );
    seededIngredientIds.push(row.id);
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

    await seedStaffEmail('admin-catalogo-receta@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-catalogo-receta@pizzeria.com', 'staff');

    adminToken = signToken(
      UserRole.ADMIN,
      'admin-catalogo-receta@pizzeria.com',
    );
    staffToken = signToken(
      UserRole.STAFF,
      'mostrador-catalogo-receta@pizzeria.com',
    );
  });

  afterAll(async () => {
    if (seededIngredientIds.length > 0) {
      await dataSource.query(`delete from ingredients where id = any($1)`, [
        seededIngredientIds,
      ]);
    }
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-catalogo-receta@pizzeria.com', 'mostrador-catalogo-receta@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('devuelve los insumos con id, nombre y unidad, ordenados por nombre', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    await seedIngredient(`Muzzarella ${suffix}`, 'kg');
    await seedIngredient(`Aceite ${suffix}`, 'l');

    const response = await request(server)
      .get('/admin/ingredients')
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    const seeded = response.body.filter((row: any) =>
      seededIngredientIds.includes(row.id),
    );
    expect(seeded).toEqual([
      { id: expect.any(String), name: `Aceite ${suffix}`, unit: 'l' },
      { id: expect.any(String), name: `Muzzarella ${suffix}`, unit: 'kg' },
    ]);
  });

  it('staff no puede leerlo', async () => {
    const response = await request(server)
      .get('/admin/ingredients')
      .set(auth(staffToken));
    expect(response.status).toBe(403);
  });
});
