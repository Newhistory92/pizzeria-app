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

interface SeedProductOptions {
  name: string;
  active?: boolean;
  deletedAt?: Date;
  sizes?: Array<{ name: string; basePriceCents: number; active?: boolean }>;
}

interface SeededProduct {
  id: string;
  categoryId: string;
}

/**
 * `GET /admin/products` (Task 3 del plan de fundaciones del dashboard):
 * a diferencia de `GET /catalog` (público, filtra inactivos y borrados),
 * este endpoint existe para que admin/staff puedan VER lo que el catálogo
 * público esconde — si no, un producto desactivado desaparece de toda
 * interfaz posible y no hay forma de reactivarlo.
 */
describe('GET /admin/products (e2e)', () => {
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
      [`Categoria admin list test ${suffix}`],
    );
    seededCategoryIds.push(row.id);
    return row.id;
  };

  const seedSize = async (name: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into sizes (name) values ($1) returning id`,
      [name],
    );
    seededSizeIds.push(row.id);
    return row.id;
  };

  const seedProduct = async (
    options: SeedProductOptions,
  ): Promise<SeededProduct> => {
    const categoryId = await seedCategory();
    const [row] = await dataSource.query(
      `insert into products (category_id, name, active, deleted_at)
       values ($1, $2, $3, $4) returning id`,
      [
        categoryId,
        options.name,
        options.active ?? true,
        options.deletedAt ?? null,
      ],
    );
    const productId = row.id as string;
    seededProductIds.push(productId);

    for (const sizeSpec of options.sizes ?? []) {
      const sizeId = await seedSize(sizeSpec.name);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents, active)
         values ($1, $2, $3, $4)`,
        [productId, sizeId, sizeSpec.basePriceCents, sizeSpec.active ?? true],
      );
    }

    return { id: productId, categoryId };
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

    await seedStaffEmail('admin-catalogo-list@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-catalogo-list@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-catalogo-list@pizzeria.com');
    staffToken = signToken(
      UserRole.STAFF,
      'mostrador-catalogo-list@pizzeria.com',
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
       ('admin-catalogo-list@pizzeria.com', 'mostrador-catalogo-list@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('incluye productos inactivos, que el catálogo público esconde', async () => {
    const pausado = await seedProduct({ name: 'Pausada', active: false });
    const res = await request(server)
      .get('/admin/products')
      .set(auth(adminToken));
    expect(res.status).toBe(200);
    const ids = res.body.map((p: any) => p.id);
    expect(ids).toContain(pausado.id);
    expect(res.body.find((p: any) => p.id === pausado.id).active).toBe(false);
  });

  it('excluye los borrados salvo que se pidan', async () => {
    const borrado = await seedProduct({ name: 'Vieja', deletedAt: new Date() });
    const sin = await request(server)
      .get('/admin/products')
      .set(auth(adminToken));
    expect(sin.body.map((p: any) => p.id)).not.toContain(borrado.id);
    const con = await request(server)
      .get('/admin/products?includeDeleted=true')
      .set(auth(adminToken));
    expect(con.body.map((p: any) => p.id)).toContain(borrado.id);
  });

  // Review Focus 5
  it('marca los borrados para que la interfaz no los ofrezca como vivos', async () => {
    const borrado = await seedProduct({ name: 'Vieja', deletedAt: new Date() });
    const res = await request(server)
      .get('/admin/products?includeDeleted=true')
      .set(auth(adminToken));
    expect(res.body.find((p: any) => p.id === borrado.id).deletedAt).not.toBeNull();
  });

  it('staff puede listar (necesita verlos para activar y desactivar)', async () => {
    await request(server)
      .get('/admin/products')
      .set(auth(staffToken))
      .expect(200);
  });

  it('fromPriceCents es el precio activo más bajo, null si no tiene ninguno', async () => {
    const sinPrecio = await seedProduct({ name: 'Sin precio' });
    const conPrecios = await seedProduct({
      name: 'Con precios',
      sizes: [
        { name: 'Chica list test', basePriceCents: 500000 },
        { name: 'Grande list test', basePriceCents: 900000 },
        { name: 'Promo inactiva list test', basePriceCents: 100000, active: false },
      ],
    });

    const res = await request(server)
      .get('/admin/products')
      .set(auth(adminToken));

    expect(res.body.find((p: any) => p.id === sinPrecio.id).fromPriceCents).toBeNull();
    expect(res.body.find((p: any) => p.id === conPrecios.id).fromPriceCents).toBe(
      500000,
    );
  });

  it('devuelve activeSizeCount con la cantidad de tamaños activos con precio', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const tresTamanos = await seedProduct({
      name: 'Tres tamaños',
      sizes: [
        { name: `Chica count ${suffix}`, basePriceCents: 500000 },
        { name: `Mediana count ${suffix}`, basePriceCents: 700000 },
        { name: `Familiar inactiva count ${suffix}`, basePriceCents: 900000, active: false },
      ],
    });
    const unTamano = await seedProduct({
      name: 'Un tamaño',
      sizes: [{ name: `Unica count ${suffix}`, basePriceCents: 300000 }],
    });
    const sinTamanos = await seedProduct({ name: 'Sin tamaños' });

    const res = await request(server)
      .get('/admin/products')
      .set(auth(adminToken));

    const byId = (id: string): any => res.body.find((p: any) => p.id === id);
    expect(byId(tresTamanos.id).activeSizeCount).toBe(2);
    expect(byId(unTamano.id).activeSizeCount).toBe(1);
    expect(byId(sinTamanos.id).activeSizeCount).toBe(0);
    expect(byId(sinTamanos.id).fromPriceCents).toBeNull();
  });
});
