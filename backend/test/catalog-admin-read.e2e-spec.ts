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
 * `GET /admin/products/:id` (Task 2 del plan del dashboard de Productos):
 * detalle de un producto con TODOS sus tamaños, incluidos los inactivos
 * (`active: false`), que el endpoint público esconde a propósito. Es
 * admin-only: a diferencia de `GET /admin/products`, staff no lo puede leer.
 */
describe('GET /admin/products/:id (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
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

  const seedCategory = async (): Promise<string> => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const [row] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria admin read test ${suffix}`],
    );
    seededCategoryIds.push(row.id);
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

  const seedProduct = async (
    name: string,
    sizes: Array<{
      name: string;
      sortOrder: number;
      basePriceCents: number;
      active?: boolean;
    }> = [],
  ): Promise<string> => {
    const categoryId = await seedCategory();
    const [row] = await dataSource.query(
      `insert into products (category_id, name, active)
       values ($1, $2, true) returning id`,
      [categoryId, name],
    );
    const productId = row.id as string;
    seededProductIds.push(productId);

    for (const sizeSpec of sizes) {
      const sizeId = await seedSize(sizeSpec.name, sizeSpec.sortOrder);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents, active)
         values ($1, $2, $3, $4)`,
        [productId, sizeId, sizeSpec.basePriceCents, sizeSpec.active ?? true],
      );
    }

    return productId;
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

    await seedStaffEmail('admin-catalogo-read@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-catalogo-read@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-catalogo-read@pizzeria.com');
    staffToken = signToken(
      UserRole.STAFF,
      'mostrador-catalogo-read@pizzeria.com',
    );
  });

  afterEach(async () => {
    if (seededProductIds.length > 0) {
      await dataSource.query(
        `delete from product_sizes where product_id = any($1)`,
        [seededProductIds],
      );
      await dataSource.query(`delete from products where id = any($1)`, [
        seededProductIds,
      ]);
      seededProductIds.length = 0;
    }
    if (seededCategoryIds.length > 0) {
      await dataSource.query(`delete from categories where id = any($1)`, [
        seededCategoryIds,
      ]);
      seededCategoryIds.length = 0;
    }
    if (seededSizeIds.length > 0) {
      await dataSource.query(
        `delete from crust_prices where size_id = any($1)`,
        [seededSizeIds],
      );
      await dataSource.query(
        `delete from modifier_option_prices where size_id = any($1)`,
        [seededSizeIds],
      );
      await dataSource.query(`delete from sizes where id = any($1)`, [
        seededSizeIds,
      ]);
      seededSizeIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email in
       ('admin-catalogo-read@pizzeria.com', 'mostrador-catalogo-read@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('devuelve el producto con todos sus tamaños, ordenados por sort_order', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const productId = await seedProduct(`Orden read ${suffix}`, [
      { name: `Familiar read ${suffix}`, sortOrder: 30, basePriceCents: 900000 },
      { name: `Chica read ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
      { name: `Mediana read ${suffix}`, sortOrder: 20, basePriceCents: 700000 },
    ]);

    const res = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(productId);
    expect(res.body.name).toBe(`Orden read ${suffix}`);
    expect(res.body.sizes.map((s: any) => s.sizeName)).toEqual([
      `Chica read ${suffix}`,
      `Mediana read ${suffix}`,
      `Familiar read ${suffix}`,
    ]);
    expect(res.body.sizes[0]).toEqual({
      sizeId: expect.any(String),
      sizeName: `Chica read ${suffix}`,
      basePriceCents: 500000,
      active: true,
    });
  });

  it('incluye los tamaños con active = false', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const productId = await seedProduct(`Pausado read ${suffix}`, [
      { name: `Chica pausada read ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
      {
        name: `Familiar pausada read ${suffix}`,
        sortOrder: 20,
        basePriceCents: 900000,
        active: false,
      },
    ]);

    const res = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(res.status).toBe(200);
    const familiar = res.body.sizes.find(
      (s: any) => s.sizeName === `Familiar pausada read ${suffix}`,
    );
    expect(familiar).toBeDefined();
    expect(familiar.active).toBe(false);
    expect(familiar.basePriceCents).toBe(900000);
  });

  it('404 si el producto no existe', async () => {
    await request(server)
      .get('/admin/products/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .expect(404);
  });

  it('403 para staff (admin-only, a diferencia de la lista)', async () => {
    const productId = await seedProduct(
      `Solo admin read ${Math.random().toString(36).slice(2, 10)}`,
    );
    await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(staffToken))
      .expect(403);
  });
});
