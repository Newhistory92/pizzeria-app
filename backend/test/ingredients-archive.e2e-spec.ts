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
import { PricingService } from '../src/modules/pricing/pricing.service';

/**
 * Task 1 del plan de la pantalla de Stock: `ingredients.deleted_at`
 * (archivado lógico). El corazón de este archivo son los últimos dos tests:
 * archivar un insumo NO puede romper un producto que ya lo tenía en su
 * receta — ni el precio (`pricing.service.ts`, que no filtra `deleted_at`
 * a propósito) ni el detalle de admin (`loadRecipeForAdmin`, idem). El
 * filtro sólo va en los listados/selectores: `GET /admin/ingredients`,
 * `GET /admin/inventory/stock` y la validación de recetas al guardar.
 */
describe('Archivado de insumos (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let pricing: PricingService;

  let adminToken: string;
  let staffToken: string;

  const seededIngredientIds: string[] = [];
  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
  const seededSizeIds: string[] = [];
  const seededCrustIds: string[] = [];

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

  /** Finding 1 (ronda final): una fila cruda en `stock_movements`, para probar el candado de unidad sin pasar por `InventoryService`. */
  const seedMovement = async (ingredientId: string): Promise<void> => {
    await dataSource.query(
      `insert into stock_movements (ingredient_id, type, quantity, reason, unit_cost_cents)
       values ($1, 'adjustment', 1, 'seed de test', 0)`,
      [ingredientId],
    );
  };

  const archiveIngredient = async (ingredientId: string): Promise<void> => {
    await dataSource.query(
      `update ingredients set deleted_at = now() where id = $1`,
      [ingredientId],
    );
  };

  const seedCategory = async (): Promise<string> => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const [row] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria archivado ${suffix}`],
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

  const seedCrust = async (name: string, sizeId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into crusts (name) values ($1) returning id`,
      [name],
    );
    seededCrustIds.push(row.id);
    await dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents) values ($1, $2, 0)`,
      [row.id, sizeId],
    );
    return row.id;
  };

  /** Producto con un único tamaño activo, usado por los tests de receta/precio/detalle. */
  const seedProductWithSize = async (
    name: string,
    sizeId: string,
    basePriceCents: number,
  ): Promise<string> => {
    const categoryId = await seedCategory();
    const [row] = await dataSource.query(
      `insert into products (category_id, name, active)
       values ($1, $2, true) returning id`,
      [categoryId, name],
    );
    const productId = row.id as string;
    seededProductIds.push(productId);
    await dataSource.query(
      `insert into product_sizes (product_id, size_id, base_price_cents, active)
       values ($1, $2, $3, true)`,
      [productId, sizeId, basePriceCents],
    );
    return productId;
  };

  const seedProductIngredient = async (
    productId: string,
    ingredientId: string,
    quantity: number,
    options: { removable?: boolean } = {},
  ): Promise<void> => {
    await dataSource.query(
      `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
       values ($1, null, $2, $3, $4)`,
      [productId, ingredientId, quantity.toFixed(3), options.removable ?? false],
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
    pricing = app.get(PricingService);

    await dataSource.initialize();

    await seedStaffEmail('admin-archivado@pizzeria.com', 'admin');
    adminToken = signToken(UserRole.ADMIN, 'admin-archivado@pizzeria.com');
    await seedStaffEmail('staff-archivado@pizzeria.com', 'staff');
    staffToken = signToken(UserRole.STAFF, 'staff-archivado@pizzeria.com');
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
    if (seededCrustIds.length > 0) {
      await dataSource.query(
        `delete from crust_prices where crust_id = any($1)`,
        [seededCrustIds],
      );
      await dataSource.query(`delete from crusts where id = any($1)`, [
        seededCrustIds,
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
      // Finding 1: `stock_movements.ingredient_id` tiene FK `ON DELETE
      // RESTRICT` — hay que limpiar los movimientos sembrados antes de
      // poder borrar el insumo.
      await dataSource.query(
        `delete from stock_movements where ingredient_id = any($1)`,
        [seededIngredientIds],
      );
      await dataSource.query(`delete from ingredients where id = any($1)`, [
        seededIngredientIds,
      ]);
    }
    await dataSource.query(
      `delete from staff_allowed_emails where email = any($1)`,
      [['admin-archivado@pizzeria.com', 'staff-archivado@pizzeria.com']],
    );
    await dataSource.destroy();
    await app.close();
  });

  it('listIngredientsForAdmin no devuelve un insumo archivado', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const vivoId = await seedIngredient(`Vivo ${suffix}`, 'kg');
    const archivadoId = await seedIngredient(`Archivado ${suffix}`, 'kg');
    await archiveIngredient(archivadoId);

    const response = await request(server)
      .get('/admin/ingredients')
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    const ids = response.body.map((row: any) => row.id);
    expect(ids).toContain(vivoId);
    expect(ids).not.toContain(archivadoId);
  });

  it('listStock no devuelve un insumo archivado', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const vivoId = await seedIngredient(`Stock vivo ${suffix}`, 'kg');
    const archivadoId = await seedIngredient(`Stock archivado ${suffix}`, 'kg');
    await archiveIngredient(archivadoId);

    const response = await request(server)
      .get('/admin/inventory/stock')
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    const ids = response.body.map((row: any) => row.ingredientId);
    expect(ids).toContain(vivoId);
    expect(ids).not.toContain(archivadoId);
  });

  it('guardar una receta con un insumo archivado nuevo devuelve 400 y lo nombra como archivado', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica receta archivada ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto receta archivada ${suffix}`,
      sizeId,
      500000,
    );
    const archivadoNombre = `Receta archivada ${suffix}`;
    const archivadoId = await seedIngredient(archivadoNombre, 'kg');
    await archiveIngredient(archivadoId);

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: archivadoId,
            visibleToCustomer: true,
            quantities: [{ sizeId, quantityThousandths: 100 }],
          },
        ],
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(archivadoNombre);
    expect(response.body.message).toContain('archivado');
  });

  // --- Finding 5 (ronda final): guardar un producto pausado sin tocar un
  // insumo archivado que YA estaba, sin cambios, en su receta persistida.

  it('guardar nombre/precio de un producto pausado con un insumo archivado intacto en su receta funciona', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica patch pausado ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto patch pausado ${suffix}`,
      sizeId,
      500000,
    );
    const archivadoId = await seedIngredient(
      `Patch pausado archivado ${suffix}`,
      'kg',
    );
    await seedProductIngredient(productId, archivadoId, 0.2, {
      removable: true,
    });
    await dataSource.query(`update products set active = false where id = $1`, [
      productId,
    ]);
    await archiveIngredient(archivadoId);

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        name: `Producto patch pausado renombrado ${suffix}`,
        ingredients: [
          {
            ingredientId: archivadoId,
            visibleToCustomer: true,
            quantities: [{ sizeId, quantityThousandths: 200 }],
          },
        ],
      });

    expect(response.status).toBe(200);
    expect(response.body.name).toBe(
      `Producto patch pausado renombrado ${suffix}`,
    );
  });

  it('agregar un insumo archivado nuevo a la receta de un producto pausado también devuelve 400 nombrándolo como archivado', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica patch pausado alta ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto patch pausado alta ${suffix}`,
      sizeId,
      500000,
    );
    const vivoId = await seedIngredient(
      `Patch pausado vivo ${suffix}`,
      'kg',
    );
    await seedProductIngredient(productId, vivoId, 0.2, { removable: true });
    await dataSource.query(`update products set active = false where id = $1`, [
      productId,
    ]);
    const archivadoNombre = `Patch pausado alta archivado ${suffix}`;
    const archivadoId = await seedIngredient(archivadoNombre, 'kg');
    await archiveIngredient(archivadoId);

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId: vivoId,
            visibleToCustomer: true,
            quantities: [{ sizeId, quantityThousandths: 200 }],
          },
          {
            ingredientId: archivadoId,
            visibleToCustomer: true,
            quantities: [{ sizeId, quantityThousandths: 100 }],
          },
        ],
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain(archivadoNombre);
    expect(response.body.message).toContain('archivado');
  });

  /**
   * Estos dos tests ("el precio... se sigue resolviendo" y "el detalle de
   * admin... sigue mostrando") comparten el mismo escenario a propósito: un
   * producto cuya receta YA incluía el insumo ANTES de archivarlo. El join
   * de `pricing.service.ts` (~282) y el de `loadRecipeForAdmin`
   * (`catalog.service.ts` ~575) no llevan `deleted_at is null` — si alguno
   * lo tuviera, estos dos tests fallarían.
   *
   * Revisión (Important): `ingredientRows` (el resultado de ese join en
   * `pricing.service.ts`) sólo se consulta desde el loop de
   * `removedIngredientIds` (`pricing.service.ts` ~357-380) — nunca para
   * calcular `unitPriceCents`, que no lee `cost_per_unit_cents` en ningún
   * lado del archivo. Un test que sólo pidiera el precio de la pizza
   * entera, sin tocar `removedIngredientIds`, pasaría igual aunque el join
   * filtrara `deleted_at is null` (nunca llega a consultar esa fila). Por
   * eso este test pide QUITAR el insumo archivado (`removable: true` +
   * `removedIngredientIds`): sólo así se ejercita el camino que de verdad
   * depende de que el join lo siga resolviendo — si el join filtrara al
   * insumo archivado, `match` sería `undefined` y esto tiraría 400 ("no se
   * puede quitar"), no que el precio saliera mal.
   */
  it('el precio de un producto cuya receta tiene un insumo archivado se sigue resolviendo', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica precio archivado ${suffix}`);
    const crustId = await seedCrust(`Comun precio archivado ${suffix}`, sizeId);
    const productId = await seedProductWithSize(
      `Producto precio archivado ${suffix}`,
      sizeId,
      650000,
    );
    const archivadoNombre = `Precio archivado ${suffix}`;
    const archivadoId = await seedIngredient(archivadoNombre, 'kg');
    await seedProductIngredient(productId, archivadoId, 0.2, {
      removable: true,
    });
    await archiveIngredient(archivadoId);

    const priced = await pricing.priceOrder({
      items: [
        {
          sizeId,
          crustId,
          quantity: 1,
          halves: [{ productId, removedIngredientIds: [archivadoId] }],
        },
      ],
      deliveryFeeCents: 0,
    });

    expect(priced.items[0].unitPriceCents).toBe(650000);
    expect(priced.items[0].halves[0].modifiers).toEqual([
      {
        kind: 'remove',
        optionId: null,
        ingredientId: archivadoId,
        nameSnapshot: archivadoNombre,
        priceCents: 0,
      },
    ]);
  });

  it('el detalle de admin de ese producto sigue mostrando el ingrediente archivado', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica detalle archivado ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto detalle archivado ${suffix}`,
      sizeId,
      500000,
    );
    const archivadoId = await seedIngredient(
      `Detalle archivado ${suffix}`,
      'kg',
    );
    await seedProductIngredient(productId, archivadoId, 0.1);
    await archiveIngredient(archivadoId);

    const response = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    const ingredient = response.body.ingredients.find(
      (i: any) => i.ingredientId === archivadoId,
    );
    expect(ingredient).toBeDefined();
    expect(ingredient.quantities).toEqual([
      { sizeId, quantityThousandths: 100 },
    ]);
  });

  // --- Task 2: archivar y reactivar (POST /admin/ingredients/:id/archive y /restore) ---

  it('archivar un insumo que no está en ninguna receta lo saca de los listados', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Archivable ${suffix}`, 'kg');

    const response = await request(server)
      .post(`/admin/ingredients/${ingredientId}/archive`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });

    const list = await request(server)
      .get('/admin/ingredients')
      .set(auth(adminToken));
    const ids = list.body.map((row: any) => row.id);
    expect(ids).not.toContain(ingredientId);
  });

  it('archivar un insumo que está en la receta de un producto activo devuelve 409 y nombra los productos', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica conflicto ${suffix}`);
    const productName = `Producto conflicto ${suffix}`;
    const productId = await seedProductWithSize(productName, sizeId, 500000);
    const ingredientId = await seedIngredient(`Conflicto ${suffix}`, 'kg');
    await seedProductIngredient(productId, ingredientId, 0.1);

    const response = await request(server)
      .post(`/admin/ingredients/${ingredientId}/archive`)
      .set(auth(adminToken));

    expect(response.status).toBe(409);
    expect(response.body.message).toContain(productName);
  });

  it('archivar un insumo que solo está en la receta de un producto desactivado funciona', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica desactivado ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto desactivado ${suffix}`,
      sizeId,
      500000,
    );
    await dataSource.query(`update products set active = false where id = $1`, [
      productId,
    ]);
    const ingredientId = await seedIngredient(`Desactivado ${suffix}`, 'kg');
    await seedProductIngredient(productId, ingredientId, 0.1);

    const response = await request(server)
      .post(`/admin/ingredients/${ingredientId}/archive`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
  });

  it('archivar un insumo que solo está en la receta de un producto borrado funciona', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica borrado ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto borrado ${suffix}`,
      sizeId,
      500000,
    );
    await dataSource.query(`update products set deleted_at = now() where id = $1`, [
      productId,
    ]);
    const ingredientId = await seedIngredient(`Borrado ${suffix}`, 'kg');
    await seedProductIngredient(productId, ingredientId, 0.1);

    const response = await request(server)
      .post(`/admin/ingredients/${ingredientId}/archive`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
  });

  it('reactivar un insumo archivado lo devuelve a los listados', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Reactivable ${suffix}`, 'kg');
    await archiveIngredient(ingredientId);

    const response = await request(server)
      .post(`/admin/ingredients/${ingredientId}/restore`)
      .set(auth(adminToken));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });

    const list = await request(server)
      .get('/admin/ingredients')
      .set(auth(adminToken));
    const ids = list.body.map((row: any) => row.id);
    expect(ids).toContain(ingredientId);
  });

  it('archivar un insumo inexistente devuelve 404', async () => {
    const response = await request(server)
      .post('/admin/ingredients/00000000-0000-0000-0000-000000000000/archive')
      .set(auth(adminToken));

    expect(response.status).toBe(404);
  });

  it('staff no puede archivar un insumo (403)', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Staff ${suffix}`, 'kg');

    const response = await request(server)
      .post(`/admin/ingredients/${ingredientId}/archive`)
      .set(auth(staffToken));

    expect(response.status).toBe(403);
  });

  // --- Task 3: freno al reactivar un producto con insumos archivados ---

  it('reactivar un producto cuya receta tiene un insumo archivado devuelve 409 y nombra los insumos', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica reactivar ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto reactivar ${suffix}`,
      sizeId,
      500000,
    );
    const ingredientName = `Reactivar archivado ${suffix}`;
    const ingredientId = await seedIngredient(ingredientName, 'kg');
    await seedProductIngredient(productId, ingredientId, 0.1);
    await dataSource.query(`update products set active = false where id = $1`, [
      productId,
    ]);
    await archiveIngredient(ingredientId);

    const response = await request(server)
      .patch(`/admin/products/${productId}/availability`)
      .set(auth(adminToken))
      .send({ active: true });

    expect(response.status).toBe(409);
    expect(response.body.message).toContain(ingredientName);
  });

  it('desactivar ese mismo producto sigue funcionando', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica desactivar archivado ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto desactivar archivado ${suffix}`,
      sizeId,
      500000,
    );
    const ingredientId = await seedIngredient(
      `Desactivar archivado ${suffix}`,
      'kg',
    );
    await seedProductIngredient(productId, ingredientId, 0.1);
    await archiveIngredient(ingredientId);

    const response = await request(server)
      .patch(`/admin/products/${productId}/availability`)
      .set(auth(adminToken))
      .send({ active: false });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it('reactivarlo después de restaurar el insumo funciona', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica reactivar restaurado ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto reactivar restaurado ${suffix}`,
      sizeId,
      500000,
    );
    const ingredientId = await seedIngredient(
      `Reactivar restaurado ${suffix}`,
      'kg',
    );
    await seedProductIngredient(productId, ingredientId, 0.1);
    await dataSource.query(`update products set active = false where id = $1`, [
      productId,
    ]);
    await archiveIngredient(ingredientId);

    const restore = await request(server)
      .post(`/admin/ingredients/${ingredientId}/restore`)
      .set(auth(adminToken));
    expect(restore.status).toBe(200);

    const response = await request(server)
      .patch(`/admin/products/${productId}/availability`)
      .set(auth(adminToken))
      .send({ active: true });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it('PATCH del producto con active true y un insumo archivado en la receta devuelve 409 y nombra el insumo', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica patch reactivar ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto patch reactivar ${suffix}`,
      sizeId,
      500000,
    );
    const ingredientName = `Patch reactivar archivado ${suffix}`;
    const ingredientId = await seedIngredient(ingredientName, 'kg');
    await seedProductIngredient(productId, ingredientId, 0.1);
    await dataSource.query(`update products set active = false where id = $1`, [
      productId,
    ]);
    await archiveIngredient(ingredientId);

    const response = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({ active: true });

    expect(response.status).toBe(409);
    expect(response.body.message).toContain(ingredientName);
  });

  // --- Finding 1 (ronda final): el candado de unidad también en el backend ---

  it('cambiar la unidad de un insumo con movimientos devuelve 409', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Candado movimiento ${suffix}`, 'kg');
    await seedMovement(ingredientId);

    const response = await request(server)
      .patch(`/admin/ingredients/${ingredientId}`)
      .set(auth(adminToken))
      .send({ unit: 'unidad' });

    expect(response.status).toBe(409);
  });

  it('cambiar la unidad de un insumo que está en una receta devuelve 409', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const sizeId = await seedSize(`Chica candado receta ${suffix}`);
    const productId = await seedProductWithSize(
      `Producto candado receta ${suffix}`,
      sizeId,
      500000,
    );
    const ingredientId = await seedIngredient(`Candado receta ${suffix}`, 'kg');
    await seedProductIngredient(productId, ingredientId, 0.1);

    const response = await request(server)
      .patch(`/admin/ingredients/${ingredientId}`)
      .set(auth(adminToken))
      .send({ unit: 'unidad' });

    expect(response.status).toBe(409);
  });

  it('mandar la misma unidad de siempre en un insumo con movimientos funciona', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Candado sin cambio ${suffix}`, 'kg');
    await seedMovement(ingredientId);

    const response = await request(server)
      .patch(`/admin/ingredients/${ingredientId}`)
      .set(auth(adminToken))
      .send({ unit: 'kg', name: `Candado sin cambio renombrado ${suffix}` });

    expect(response.status).toBe(200);
    expect(response.body.unit).toBe('kg');
    expect(response.body.name).toBe(`Candado sin cambio renombrado ${suffix}`);
  });

  it('cambiar la unidad de un insumo sin movimientos ni recetas funciona', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Candado libre ${suffix}`, 'kg');

    const response = await request(server)
      .patch(`/admin/ingredients/${ingredientId}`)
      .set(auth(adminToken))
      .send({ unit: 'unidad' });

    expect(response.status).toBe(200);
    expect(response.body.unit).toBe('unidad');
  });
});
