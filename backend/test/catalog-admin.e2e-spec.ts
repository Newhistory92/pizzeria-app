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
  sizes?: Array<{ size: string; basePriceCents: number }>;
}

interface SeededProduct {
  id: string;
  categoryId: string;
}

describe('ABM de catálogo para admin (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;
  let customerToken: string;

  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
  const seededSizeIds: string[] = [];

  /** Header `Authorization: Bearer <token>` para supertest. */
  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /**
   * Firma un JWT exactamente como `AuthService.issueAccessToken` (mismo
   * secreto, mismo payload `{ sub, email, role }`) sin pasar por el mock de
   * Google: lo que se ejercita acá es `RolesGuard` real sobre un token real,
   * no un guard mockeado.
   */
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
      [`Categoria admin test ${suffix}`],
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
      `insert into products (category_id, name) values ($1, $2) returning id`,
      [categoryId, options.name],
    );
    const productId = row.id as string;
    seededProductIds.push(productId);

    for (const sizeSpec of options.sizes ?? []) {
      const sizeId = await seedSize(sizeSpec.size);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents)
         values ($1, $2, $3)`,
        [productId, sizeId, sizeSpec.basePriceCents],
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

    await seedStaffEmail('admin-catalogo@pizzeria.com', 'admin');
    await seedStaffEmail('mostrador-catalogo@pizzeria.com', 'staff');

    adminToken = signToken(UserRole.ADMIN, 'admin-catalogo@pizzeria.com');
    staffToken = signToken(UserRole.STAFF, 'mostrador-catalogo@pizzeria.com');
    // Un cliente no necesita fila en la lista blanca: `RolesGuard` no la
    // consulta para rol `customer`.
    customerToken = signToken(UserRole.CUSTOMER, 'cliente-catalogo@gmail.com');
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
       ('admin-catalogo@pizzeria.com', 'mostrador-catalogo@pizzeria.com')`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('admin crea un producto con precios por tamaño', async () => {
    const categoryId = await seedCategory();
    const sizeId = await seedSize('Grande admin test');

    const res = await request(server)
      .post('/admin/products')
      .set(auth(adminToken))
      .send({
        categoryId,
        name: 'Fugazzeta',
        allowsHalves: true,
        sizes: [{ sizeId, basePriceCents: 690000 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Fugazzeta');
    seededProductIds.push(res.body.id);

    const row = await dataSource.query(
      `select base_price_cents from product_sizes where product_id = $1 and size_id = $2`,
      [res.body.id, sizeId],
    );
    expect(Number(row[0].base_price_cents)).toBe(690000);
  });

  it('DELETE marca deleted_at y no borra la fila', async () => {
    const p = await seedProduct({ name: 'X' });
    await request(server)
      .delete(`/admin/products/${p.id}`)
      .set(auth(adminToken))
      .expect(200);
    const row = await dataSource.query(
      `select deleted_at from products where id = $1`,
      [p.id],
    );
    expect(row[0].deleted_at).not.toBeNull();
  });

  it('staff puede activar/desactivar un producto pero no cambiar su precio', async () => {
    const sizeId = await seedSize('Chica admin test');
    const p = await seedProduct({
      name: 'X',
      sizes: [{ size: 'Mediana admin test', basePriceCents: 500000 }],
    });

    await request(server)
      .patch(`/admin/products/${p.id}/availability`)
      .set(auth(staffToken))
      .send({ active: false })
      .expect(200);

    const row = await dataSource.query(
      `select active from products where id = $1`,
      [p.id],
    );
    expect(row[0].active).toBe(false);

    await request(server)
      .patch(`/admin/products/${p.id}`)
      .set(auth(staffToken))
      .send({ sizes: [{ sizeId, basePriceCents: 1 }] })
      .expect(403);
  });

  it('un cliente no puede tocar el ABM', async () => {
    await request(server)
      .post('/admin/products')
      .set(auth(customerToken))
      .send({})
      .expect(403);
  });

  it('un cliente no puede tocar ni siquiera el toggle de disponibilidad', async () => {
    const p = await seedProduct({ name: 'X' });
    await request(server)
      .patch(`/admin/products/${p.id}/availability`)
      .set(auth(customerToken))
      .send({ active: false })
      .expect(403);
  });

  it('un request sin token es 401, no 403', async () => {
    await request(server).post('/admin/products').send({}).expect(401);
  });

  it('admin da de alta tamaño, masa (con precio) e ingrediente', async () => {
    const sizeRes = await request(server)
      .post('/admin/sizes')
      .set(auth(adminToken))
      .send({ name: 'Familiar admin test' });
    expect(sizeRes.status).toBe(201);
    seededSizeIds.push(sizeRes.body.id);

    const crustRes = await request(server)
      .post('/admin/crusts')
      .set(auth(adminToken))
      .send({ name: 'Rellena admin test' });
    expect(crustRes.status).toBe(201);

    const priceRes = await request(server)
      .put(`/admin/crusts/${crustRes.body.id}/prices/${sizeRes.body.id}`)
      .set(auth(adminToken))
      .send({ extraPriceCents: 150000 });
    expect(priceRes.status).toBe(200);

    const priceRow = await dataSource.query(
      `select extra_price_cents from crust_prices where crust_id = $1 and size_id = $2`,
      [crustRes.body.id, sizeRes.body.id],
    );
    expect(Number(priceRow[0].extra_price_cents)).toBe(150000);

    const ingredientRes = await request(server)
      .post('/admin/ingredients')
      .set(auth(adminToken))
      .send({ name: 'Muzzarella admin test', unit: 'kg', costPerUnitCents: 320000 });
    expect(ingredientRes.status).toBe(201);

    // Limpieza puntual de lo que no cubre afterEach genérico.
    await dataSource.query(`delete from crust_prices where crust_id = $1`, [
      crustRes.body.id,
    ]);
    await dataSource.query(`delete from crusts where id = $1`, [
      crustRes.body.id,
    ]);
    await dataSource.query(`delete from ingredients where id = $1`, [
      ingredientRes.body.id,
    ]);
  });

  it('rechaza un precio no entero (float en centavos)', async () => {
    const categoryId = await seedCategory();
    const sizeId = await seedSize('Grande float test');
    const res = await request(server)
      .post('/admin/products')
      .set(auth(adminToken))
      .send({
        categoryId,
        name: 'ProductoFloat',
        sizes: [{ sizeId, basePriceCents: 1.5 }],
      });
    expect(res.status).toBe(400);
  });

  // --- Task 9 bugfix: `UPDATE ... RETURNING` vía `dataSource.query()` cruda
  // devuelve una tupla `[rows, rowCount]`, no las filas directamente (a
  // diferencia de `INSERT`/`SELECT`). Estos tests ejercitan el endpoint HTTP
  // real y aseveran el body de la respuesta, no sólo el status: así prueban
  // que el campo actualizado realmente vuelve, no `undefined`.

  it('PATCH /admin/sizes/:id devuelve el tamaño actualizado', async () => {
    const sizeId = await seedSize('Chica bug test');

    const res = await request(server)
      .patch(`/admin/sizes/${sizeId}`)
      .set(auth(adminToken))
      .send({ name: 'Chica renombrada', sortOrder: 7 });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(sizeId);
    expect(res.body.name).toBe('Chica renombrada');
    expect(res.body.sortOrder).toBe(7);
  });

  it('PATCH /admin/sizes/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/sizes/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ name: 'No existe' });

    expect(res.status).toBe(404);
  });

  it('PATCH /admin/crusts/:id devuelve la masa actualizada', async () => {
    const crustRes = await request(server)
      .post('/admin/crusts')
      .set(auth(adminToken))
      .send({ name: 'Masa bug test' });
    expect(crustRes.status).toBe(201);
    const crustId = crustRes.body.id as string;

    const res = await request(server)
      .patch(`/admin/crusts/${crustId}`)
      .set(auth(adminToken))
      .send({ name: 'Masa renombrada' });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(crustId);
    expect(res.body.name).toBe('Masa renombrada');

    await dataSource.query(`delete from crusts where id = $1`, [crustId]);
  });

  it('PATCH /admin/crusts/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/crusts/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ name: 'No existe' });

    expect(res.status).toBe(404);
  });

  it('PATCH /admin/ingredients/:id devuelve el ingrediente actualizado', async () => {
    const ingredientRes = await request(server)
      .post('/admin/ingredients')
      .set(auth(adminToken))
      .send({
        name: 'Ingrediente bug test',
        unit: 'kg',
        costPerUnitCents: 100000,
      });
    expect(ingredientRes.status).toBe(201);
    const ingredientId = ingredientRes.body.id as string;

    const res = await request(server)
      .patch(`/admin/ingredients/${ingredientId}`)
      .set(auth(adminToken))
      .send({ name: 'Ingrediente renombrado', costPerUnitCents: 250000 });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(ingredientId);
    expect(res.body.name).toBe('Ingrediente renombrado');
    expect(res.body.costPerUnitCents).toBe(250000);

    await dataSource.query(`delete from ingredients where id = $1`, [
      ingredientId,
    ]);
  });

  it('PATCH /admin/ingredients/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/ingredients/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ name: 'No existe' });

    expect(res.status).toBe(404);
  });

  it('PATCH /admin/modifier-groups/:id devuelve el grupo actualizado', async () => {
    const groupRes = await request(server)
      .post('/admin/modifier-groups')
      .set(auth(adminToken))
      .send({ name: 'Grupo bug test', minSelect: 0, maxSelect: 1 });
    expect(groupRes.status).toBe(201);
    const groupId = groupRes.body.id as string;

    const res = await request(server)
      .patch(`/admin/modifier-groups/${groupId}`)
      .set(auth(adminToken))
      .send({ name: 'Grupo renombrado', maxSelect: 3 });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(groupId);
    expect(res.body.name).toBe('Grupo renombrado');
    expect(res.body.maxSelect).toBe(3);

    await dataSource.query(`delete from modifier_groups where id = $1`, [
      groupId,
    ]);
  });

  it('PATCH /admin/modifier-groups/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/modifier-groups/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ name: 'No existe' });

    expect(res.status).toBe(404);
  });

  it('PATCH /admin/modifier-options/:id devuelve la opción actualizada', async () => {
    const groupRes = await request(server)
      .post('/admin/modifier-groups')
      .set(auth(adminToken))
      .send({ name: 'Grupo para opcion bug test', minSelect: 0, maxSelect: 1 });
    expect(groupRes.status).toBe(201);
    const groupId = groupRes.body.id as string;

    const optionRes = await request(server)
      .post('/admin/modifier-options')
      .set(auth(adminToken))
      .send({ modifierGroupId: groupId, name: 'Opcion bug test' });
    expect(optionRes.status).toBe(201);
    const optionId = optionRes.body.id as string;

    const res = await request(server)
      .patch(`/admin/modifier-options/${optionId}`)
      .set(auth(adminToken))
      .send({ name: 'Opcion renombrada' });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(optionId);
    expect(res.body.name).toBe('Opcion renombrada');

    await dataSource.query(`delete from modifier_options where id = $1`, [
      optionId,
    ]);
    await dataSource.query(`delete from modifier_groups where id = $1`, [
      groupId,
    ]);
  });

  it('PATCH /admin/modifier-options/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/modifier-options/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ name: 'No existe' });

    expect(res.status).toBe(404);
  });

  it('PATCH /admin/products/:id/availability con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/products/00000000-0000-0000-0000-000000000000/availability')
      .set(auth(adminToken))
      .send({ active: false });

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/sizes/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .delete('/admin/sizes/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken));

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/crusts/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .delete('/admin/crusts/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken));

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/ingredients/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .delete('/admin/ingredients/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken));

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/modifier-groups/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .delete('/admin/modifier-groups/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken));

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/modifier-options/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .delete('/admin/modifier-options/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken));

    expect(res.status).toBe(404);
  });

  it('POST /admin/categories crea una categoría activa por default', async () => {
    const res = await request(server)
      .post('/admin/categories')
      .set(auth(adminToken))
      .send({ name: 'Postres admin test', sortOrder: 3 });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Postres admin test');
    expect(res.body.sortOrder).toBe(3);
    expect(res.body.active).toBe(true);
    seededCategoryIds.push(res.body.id);
  });

  it('PATCH /admin/categories/:id devuelve la categoría actualizada', async () => {
    const categoryId = await seedCategory();

    const res = await request(server)
      .patch(`/admin/categories/${categoryId}`)
      .set(auth(adminToken))
      .send({ name: 'Categoría renombrada', sortOrder: 9, active: false });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(categoryId);
    expect(res.body.name).toBe('Categoría renombrada');
    expect(res.body.sortOrder).toBe(9);
    expect(res.body.active).toBe(false);
  });

  it('PATCH /admin/categories/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .patch('/admin/categories/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .send({ name: 'No existe' });

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/categories/:id borra una categoría sin productos', async () => {
    const categoryId = await seedCategory();

    const res = await request(server)
      .delete(`/admin/categories/${categoryId}`)
      .set(auth(adminToken));

    expect(res.status).toBe(200);
    const rows = await dataSource.query(
      `select id from categories where id = $1`,
      [categoryId],
    );
    expect(rows.length).toBe(0);
  });

  it('DELETE /admin/categories/:id con id inexistente es 404', async () => {
    const res = await request(server)
      .delete('/admin/categories/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken));

    expect(res.status).toBe(404);
  });

  it('DELETE /admin/categories/:id en uso por un producto es 409, no 500', async () => {
    const p = await seedProduct({ name: 'Producto con categoría en uso' });

    const res = await request(server)
      .delete(`/admin/categories/${p.categoryId}`)
      .set(auth(adminToken));

    expect(res.status).toBe(409);
  });

  it('un cliente no puede crear categorías', async () => {
    await request(server)
      .post('/admin/categories')
      .set(auth(customerToken))
      .send({ name: 'No debería crearse' })
      .expect(403);
  });
});
