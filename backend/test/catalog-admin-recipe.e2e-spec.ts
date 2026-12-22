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

  const seedCategory = async (): Promise<string> => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const [row] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria receta test ${suffix}`],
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

  /**
   * Producto con sus tamaños (todos activos por default). Devuelve el id
   * del producto y los ids de tamaño en el mismo orden que `sizes`, para que
   * los tests puedan desestructurar `[chicaId, grandeId] = sizeIds`.
   */
  const seedProductWithSizes = async (
    name: string,
    sizes: Array<{
      name: string;
      sortOrder: number;
      basePriceCents: number;
      active?: boolean;
    }>,
  ): Promise<{ productId: string; sizeIds: string[] }> => {
    const categoryId = await seedCategory();
    const [row] = await dataSource.query(
      `insert into products (category_id, name, active)
       values ($1, $2, true) returning id`,
      [categoryId, name],
    );
    const productId = row.id as string;
    seededProductIds.push(productId);

    const sizeIds: string[] = [];
    for (const sizeSpec of sizes) {
      const sizeId = await seedSize(sizeSpec.name, sizeSpec.sortOrder);
      sizeIds.push(sizeId);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents, active)
         values ($1, $2, $3, $4)`,
        [productId, sizeId, sizeSpec.basePriceCents, sizeSpec.active ?? true],
      );
    }

    return { productId, sizeIds };
  };

  const seedProductIngredient = async (
    productId: string,
    sizeId: string | null,
    ingredientId: string,
    quantity: number,
    options: { visibleToCustomer?: boolean; removable?: boolean } = {},
  ): Promise<void> => {
    await dataSource.query(
      `insert into product_ingredients
         (product_id, size_id, ingredient_id, quantity, removable, visible_to_customer)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        productId,
        sizeId,
        ingredientId,
        quantity.toFixed(3),
        options.removable ?? false,
        options.visibleToCustomer ?? true,
      ],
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
    if (seededProductIds.length > 0) {
      await dataSource.query(
        `delete from product_ingredients where product_id = any($1)`,
        [seededProductIds],
      );
      await dataSource.query(
        `delete from product_sizes where product_id = any($1)`,
        [seededProductIds],
      );
      await dataSource.query(`delete from products where id = any($1)`, [
        seededProductIds,
      ]);
    }
    if (seededSizeIds.length > 0) {
      await dataSource.query(`delete from sizes where id = any($1)`, [
        seededSizeIds,
      ]);
    }
    if (seededCategoryIds.length > 0) {
      await dataSource.query(`delete from categories where id = any($1)`, [
        seededCategoryIds,
      ]);
    }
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

  /**
   * `GET /admin/products/:id` (Task 3 del plan de receta de producto): la
   * receta viaja expandida a una entrada por tamaño activo.
   */
  it('devuelve la receta con una cantidad por tamaño activo', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta tamaños ${suffix}`,
      [
        { name: `Chica receta ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
        { name: `Grande receta ${suffix}`, sortOrder: 20, basePriceCents: 800000 },
      ],
    );
    const [chicaId, grandeId] = sizeIds;
    await seedProductIngredient(productId, chicaId, muzzarellaId, 0.2);
    await seedProductIngredient(productId, grandeId, muzzarellaId, 0.4);

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    expect(response.body.ingredients).toEqual([
      {
        ingredientId: muzzarellaId,
        ingredientName: `Muzzarella ${suffix}`,
        unit: 'kg',
        visibleToCustomer: true,
        quantities: [
          { sizeId: chicaId, quantityThousandths: 200 },
          { sizeId: grandeId, quantityThousandths: 400 },
        ],
      },
    ]);
  });

  it('expande una fila con size_id null a todos los tamaños activos', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const masaId = await seedIngredient(`Masa null ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta masa null ${suffix}`,
      [
        { name: `Chica masa null ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
        { name: `Grande masa null ${suffix}`, sortOrder: 20, basePriceCents: 800000 },
      ],
    );
    const [chicaId, grandeId] = sizeIds;
    await seedProductIngredient(productId, null, masaId, 0.1);

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    const masa = response.body.ingredients.find(
      (i: any) => i.ingredientId === masaId,
    );
    expect(masa.quantities).toEqual([
      { sizeId: chicaId, quantityThousandths: 100 },
      { sizeId: grandeId, quantityThousandths: 100 },
    ]);
  });

  it('la fila puntual del tamaño le gana a la genérica', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const masaId = await seedIngredient(`Masa override ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta masa override ${suffix}`,
      [
        { name: `Chica masa override ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
        { name: `Grande masa override ${suffix}`, sortOrder: 20, basePriceCents: 800000 },
      ],
    );
    const [chicaId, grandeId] = sizeIds;
    await seedProductIngredient(productId, null, masaId, 0.1);
    await seedProductIngredient(productId, grandeId, masaId, 0.15);

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    const masa = response.body.ingredients.find(
      (i: any) => i.ingredientId === masaId,
    );
    expect(masa.quantities).toEqual([
      { sizeId: chicaId, quantityThousandths: 100 },
      { sizeId: grandeId, quantityThousandths: 150 },
    ]);
  });

  it('un producto sin receta devuelve ingredients vacío', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const { productId } = await seedProductWithSizes(
      `Receta vacía ${suffix}`,
      [{ name: `Chica vacía ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    expect(response.body.ingredients).toEqual([]);
  });

  /**
   * `PATCH /admin/products/:id` (Task 4 del plan de receta de producto):
   * la receta se reemplaza, acotada a los tamaños activos del producto.
   */
  it('guarda una cantidad distinta por tamaño', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella patch ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta patch ${suffix}`,
      [
        { name: `Chica patch ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
        { name: `Grande patch ${suffix}`, sortOrder: 20, basePriceCents: 800000 },
      ],
    );
    const [chicaId, grandeId] = sizeIds;

    const okResponse = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [
              { sizeId: chicaId, quantityThousandths: 200 },
              { sizeId: grandeId, quantityThousandths: 400 },
            ],
          },
        ],
      });
    expect(okResponse.status).toBe(200);

    const getResponse = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    expect(getResponse.body.ingredients).toEqual([
      {
        ingredientId: muzzarellaId,
        ingredientName: `Muzzarella patch ${suffix}`,
        unit: 'kg',
        visibleToCustomer: true,
        quantities: [
          { sizeId: chicaId, quantityThousandths: 200 },
          { sizeId: grandeId, quantityThousandths: 400 },
        ],
      },
    ]);

    // Un PATCH que falla la validación (sizeId que no es del producto) no
    // debe tocar la receta ya guardada.
    const badResponse = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [
              { sizeId: '00000000-0000-0000-0000-000000000000', quantityThousandths: 999 },
            ],
          },
        ],
      });
    expect(badResponse.status).toBe(400);

    const afterBadResponse = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    expect(afterBadResponse.body.ingredients).toEqual(getResponse.body.ingredients);
  });

  it('sacar un ingrediente del payload lo borra de la receta', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella sacar ${suffix}`, 'kg');
    const jamonId = await seedIngredient(`Jamón sacar ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta sacar ${suffix}`,
      [{ name: `Chica sacar ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;
    await seedProductIngredient(productId, chicaId, muzzarellaId, 0.2);
    await seedProductIngredient(productId, chicaId, jamonId, 0.1);

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 200 }],
          },
        ],
      });
    expect(response.status).toBe(200);

    const getResponse = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    expect(
      getResponse.body.ingredients.map((i: any) => i.ingredientId),
    ).toEqual([muzzarellaId]);
  });

  it('no toca la receta cuando ingredients viene undefined', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella undefined ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta undefined ${suffix}`,
      [{ name: `Chica undefined ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;
    await seedProductIngredient(productId, chicaId, muzzarellaId, 0.2);

    await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({ name: `Otro nombre ${suffix}` });

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    expect(response.body.ingredients).toHaveLength(1);
  });

  it('no borra la receta de un tamaño inactivo', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella inactivo ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta inactivo ${suffix}`,
      [
        { name: `Chica inactivo ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
        {
          name: `Grande inactivo ${suffix}`,
          sortOrder: 20,
          basePriceCents: 800000,
          active: false,
        },
      ],
    );
    const [chicaId, grandeId] = sizeIds;
    await seedProductIngredient(productId, grandeId, muzzarellaId, 0.4);

    await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 200 }],
          },
        ],
      });

    const [row] = await dataSource.query(
      `select quantity from product_ingredients where product_id = $1 and size_id = $2 and ingredient_id = $3`,
      [productId, grandeId, muzzarellaId],
    );
    expect(row.quantity).toBe('0.400');
  });

  it('no borra la fila con size_id null', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const masaId = await seedIngredient(`Masa null patch ${suffix}`, 'kg');
    const muzzarellaId = await seedIngredient(`Muzzarella null patch ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta null patch ${suffix}`,
      [{ name: `Chica null patch ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;
    await seedProductIngredient(productId, null, masaId, 0.1);

    await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 200 }],
          },
        ],
      });

    const [row] = await dataSource.query(
      `select quantity from product_ingredients where product_id = $1 and size_id is null and ingredient_id = $2`,
      [productId, masaId],
    );
    expect(row.quantity).toBe('0.100');
  });

  it('preserva removable al reescribir la receta', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const cebollaId = await seedIngredient(`Cebolla removable ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta removable ${suffix}`,
      [{ name: `Chica removable ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;
    await seedProductIngredient(productId, chicaId, cebollaId, 0.05, {
      removable: true,
    });

    await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: cebollaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 60 }],
          },
        ],
      });

    const [row] = await dataSource.query(
      `select removable from product_ingredients where product_id = $1 and size_id = $2 and ingredient_id = $3`,
      [productId, chicaId, cebollaId],
    );
    expect(row.removable).toBe(true);
  });

  it('rechaza con 400 un ingredientId inexistente', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta ingrediente inexistente ${suffix}`,
      [
        {
          name: `Chica ingrediente inexistente ${suffix}`,
          sortOrder: 10,
          basePriceCents: 500000,
        },
      ],
    );
    const [chicaId] = sizeIds;

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: '00000000-0000-0000-0000-000000000000',
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 200 }],
          },
        ],
      });
    expect(response.status).toBe(400);
  });

  it('rechaza con 400 un sizeId que no es del producto', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella size ajeno ${suffix}`, 'kg');
    const { productId } = await seedProductWithSizes(
      `Receta size ajeno ${suffix}`,
      [
        {
          name: `Chica size ajeno ${suffix}`,
          sortOrder: 10,
          basePriceCents: 500000,
        },
      ],
    );
    const otroSizeId = await seedSize(`Tamaño ajeno ${suffix}`, 30);

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: otroSizeId, quantityThousandths: 200 }],
          },
        ],
      });
    expect(response.status).toBe(400);
  });

  it('rechaza con 400 un par (ingrediente, tamaño) duplicado', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella duplicado ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta duplicado ${suffix}`,
      [
        {
          name: `Chica duplicado ${suffix}`,
          sortOrder: 10,
          basePriceCents: 500000,
        },
      ],
    );
    const [chicaId] = sizeIds;

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 200 }],
          },
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 300 }],
          },
        ],
      });
    expect(response.status).toBe(400);
  });

  /**
   * Revisión final (Critical 1): `POST /admin/products` ignoraba
   * `ingredients` en silencio — el admin cargaba la receta al crear,
   * guardaba sin error, y al reabrir el producto la receta no estaba.
   */
  it('POST /admin/products guarda la receta inicial (Critical 1)', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const categoryId = await seedCategory();
    const chicaSizeId = await seedSize(`Chica alta receta ${suffix}`, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella alta ${suffix}`, 'kg');

    const createResponse = await request(server)
      .post('/admin/products')
      .set(auth(adminToken))
      .send({
        categoryId,
        name: `Receta en alta ${suffix}`,
        sizes: [{ sizeId: chicaSizeId, basePriceCents: 500000, active: true }],
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaSizeId, quantityThousandths: 200 }],
          },
        ],
      });
    expect(createResponse.status).toBe(201);
    seededProductIds.push(createResponse.body.id);

    const getResponse = await request(server)
      .get(`/admin/products/${createResponse.body.id}`)
      .set(auth(adminToken));
    expect(getResponse.status).toBe(200);
    expect(getResponse.body.ingredients).toEqual([
      {
        ingredientId: muzzarellaId,
        ingredientName: `Muzzarella alta ${suffix}`,
        unit: 'kg',
        visibleToCustomer: true,
        quantities: [{ sizeId: chicaSizeId, quantityThousandths: 200 }],
      },
    ]);
  });

  it('rechaza con 400 un ingredientId inexistente en el alta y no crea el producto huérfano', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const categoryId = await seedCategory();
    const chicaSizeId = await seedSize(`Chica alta invalida ${suffix}`, 10);

    const response = await request(server)
      .post('/admin/products')
      .set(auth(adminToken))
      .send({
        categoryId,
        name: `Receta en alta invalida ${suffix}`,
        sizes: [{ sizeId: chicaSizeId, basePriceCents: 500000, active: true }],
        ingredients: [
          {
            ingredientId: '00000000-0000-0000-0000-000000000000',
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaSizeId, quantityThousandths: 200 }],
          },
        ],
      });
    expect(response.status).toBe(400);

    const [row] = await dataSource.query(
      `select id from products where category_id = $1`,
      [categoryId],
    );
    expect(row).toBeUndefined();
  });

  /**
   * Revisión final (Important 2): `visibleToCustomer` es una propiedad del
   * INGREDIENTE (Decisión 5), pero `writeRecipe` sólo reescribía las filas
   * de tamaños activos. Una fila legacy `size_id is null` del mismo insumo
   * se quedaba con el flag viejo (`true` por default) y el endpoint público
   * seguía mostrando el insumo al cliente aunque el admin lo hubiera
   * destildado y guardado.
   */
  it('destildar "visible para el cliente" apaga TODAS las filas del ingrediente, incluida una legacy size_id null (Important 2)', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const masaId = await seedIngredient(`Masa visibilidad ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta visibilidad ${suffix}`,
      [{ name: `Chica visibilidad ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;
    // Fila legacy con size_id null, visible_to_customer = true (el default
    // de la columna) — nunca tocada por el editor hasta este PATCH.
    await seedProductIngredient(productId, null, masaId, 0.1, {
      visibleToCustomer: true,
    });

    const patchResponse = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: masaId,
            visibleToCustomer: false,
            quantities: [{ sizeId: chicaId, quantityThousandths: 100 }],
          },
        ],
      });
    expect(patchResponse.status).toBe(200);

    // (a) el admin GET muestra visibleToCustomer: false.
    const getResponse = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    const masa = getResponse.body.ingredients.find(
      (i: any) => i.ingredientId === masaId,
    );
    expect(masa.visibleToCustomer).toBe(false);

    // La fila legacy `size_id is null`, nunca tocada por el DELETE+INSERT
    // (acotado a tamaños activos), también quedó en `false` por el UPDATE
    // nuevo — no sólo la fila activa recién reescrita.
    const [legacyRow] = await dataSource.query(
      `select visible_to_customer from product_ingredients
       where product_id = $1 and size_id is null and ingredient_id = $2`,
      [productId, masaId],
    );
    expect(legacyRow.visible_to_customer).toBe(false);

    // (b) el público ya no lo incluye.
    const publicResponse = await request(server).get(
      `/catalog/products/${productId}`,
    );
    expect(publicResponse.status).toBe(200);
    const names = publicResponse.body.ingredients.map((i: any) => i.name);
    expect(names).not.toContain(`Masa visibilidad ${suffix}`);
  });

  /**
   * Revisión final (Important 3): un ingrediente cuyas filas sólo aplican a
   * un tamaño inactivo del producto (sin fila `size_id null` ni fila de
   * tamaño activo) no se resuelve a ninguna cantidad — antes se devolvía
   * igual con `quantities: []`, una fila "fantasma" que el editor mostraba
   * editable pero sin ninguna celda completable, bloqueando cualquier
   * guardado futuro.
   */
  it('no ofrece una fila fantasma para un ingrediente que sólo tiene filas de un tamaño inactivo (Important 3)', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const jamonId = await seedIngredient(`Jamón fantasma ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta fantasma ${suffix}`,
      [
        { name: `Chica fantasma ${suffix}`, sortOrder: 10, basePriceCents: 500000 },
        {
          name: `Grande fantasma ${suffix}`,
          sortOrder: 20,
          basePriceCents: 800000,
          active: false,
        },
      ],
    );
    const [, grandeId] = sizeIds;
    // Única fila: tamaño INACTIVO. Ninguna fila activa ni `size_id null`.
    await seedProductIngredient(productId, grandeId, jamonId, 0.3);

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    expect(response.status).toBe(200);
    expect(
      response.body.ingredients.some((i: any) => i.ingredientId === jamonId),
    ).toBe(false);
  });

  /**
   * Revisión final (Minor 5): el spec pide "mayor a 0", no sólo "no
   * negativo" — `0` se colaba.
   */
  it('rechaza con 400 quantityThousandths = 0 (Minor 5)', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella cero ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta cero ${suffix}`,
      [{ name: `Chica cero ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 0 }],
          },
        ],
      });
    expect(response.status).toBe(400);
  });

  /**
   * Revisión final (Minor 6): `product_ingredients.quantity` es
   * `numeric(10,3)` (máximo 9.999.999,999 → 9_999_999_999 en milésimas).
   * Antes, un valor por encima de ese tope llegaba al `INSERT` y Postgres
   * tiraba un overflow crudo (500) a mitad de la transacción.
   */
  it('rechaza con 400 (no 500) una cantidad fuera del rango de numeric(10,3) (Minor 6)', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella overflow ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Receta overflow ${suffix}`,
      [{ name: `Chica overflow ${suffix}`, sortOrder: 10, basePriceCents: 500000 }],
    );
    const [chicaId] = sizeIds;

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: muzzarellaId,
            visibleToCustomer: true,
            quantities: [{ sizeId: chicaId, quantityThousandths: 10_000_000_000 }],
          },
        ],
      });
    expect(response.status).toBe(400);
  });
});
