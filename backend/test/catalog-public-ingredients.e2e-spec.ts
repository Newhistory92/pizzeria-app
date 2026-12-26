import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';

/**
 * `GET /catalog/products/:id` (Task 5 del plan de receta de producto, y
 * Task 4 de la rebanada de la app móvil): el cliente sólo ve los
 * ingredientes con `visible_to_customer = true`, cada uno una sola vez
 * como entrada de nivel superior (sin importar cuántas filas por tamaño
 * tenga en la receta), pero con una entrada en `perSize` por cada tamaño
 * activo donde aplica — `removable` ya no se combina por AND, viaja el
 * valor real de cada tamaño (ver `catalog-ingredients-per-size.e2e-spec.ts`
 * para la cobertura completa de `perSize`). Ruta pública, sin JWT — mismo
 * patrón de harness que `catalog-public.e2e-spec.ts`.
 */
describe('Ingredientes visibles del endpoint público (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;

  const seededIngredientIds: string[] = [];
  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
  const seededSizeIds: string[] = [];

  const seedIngredient = async (name: string, unit: string): Promise<string> => {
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
      [`Categoria ingredientes publicos ${suffix}`],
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

  const seedProductWithSizes = async (
    name: string,
    sizeNames: string[],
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
    for (const sizeName of sizeNames) {
      const sizeId = await seedSize(sizeName);
      sizeIds.push(sizeId);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents, active)
         values ($1, $2, $3, true)`,
        [productId, sizeId, 500000],
      );
    }

    return { productId, sizeIds };
  };

  const seedProductIngredient = async (
    productId: string,
    sizeId: string | null,
    ingredientId: string,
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
        '0.100',
        options.removable ?? false,
        options.visibleToCustomer ?? true,
      ],
    );
  };

  beforeAll(async () => {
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
    await dataSource.destroy();
    await app.close();
  });

  it('no devuelve los ingredientes marcados como no visibles', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const masaId = await seedIngredient(`Masa ${suffix}`, 'kg');
    const muzzarellaId = await seedIngredient(`Muzzarella ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto no visible ${suffix}`,
      [`Chica no visible ${suffix}`],
    );
    const [chicaId] = sizeIds;
    await seedProductIngredient(productId, chicaId, masaId, {
      visibleToCustomer: false,
    });
    await seedProductIngredient(productId, chicaId, muzzarellaId, {
      visibleToCustomer: true,
    });

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const names = response.body.ingredients.map((i: any) => i.name);
    expect(names).toContain(`Muzzarella ${suffix}`);
    expect(names).not.toContain(`Masa ${suffix}`);
  });

  it('devuelve un ingrediente una sola vez como entrada de nivel superior, con una entrada en perSize por cada tamaño', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto colapso ${suffix}`,
      [`Chica colapso ${suffix}`, `Grande colapso ${suffix}`],
    );
    const [chicaId, grandeId] = sizeIds;
    await seedProductIngredient(productId, chicaId, muzzarellaId);
    await seedProductIngredient(productId, grandeId, muzzarellaId);

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const muzzarella = response.body.ingredients.filter(
      (i: any) => i.name === `Muzzarella ${suffix}`,
    );
    expect(muzzarella).toHaveLength(1);
    const perSizeIds = muzzarella[0].perSize.map((p: any) => p.sizeId).sort();
    expect(perSizeIds).toEqual([chicaId, grandeId].sort());
  });

  it('removable viaja el valor real de cada tamaño, sin combinar por AND', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const cebollaId = await seedIngredient(`Cebolla ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto removable ${suffix}`,
      [`Chica removable ${suffix}`, `Grande removable ${suffix}`],
    );
    const [chicaId, grandeId] = sizeIds;
    await seedProductIngredient(productId, chicaId, cebollaId, {
      removable: true,
    });
    await seedProductIngredient(productId, grandeId, cebollaId, {
      removable: false,
    });

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const cebolla = response.body.ingredients.find(
      (i: any) => i.name === `Cebolla ${suffix}`,
    );
    const removableBySizeId = new Map(
      cebolla.perSize.map((p: any) => [p.sizeId, p.removable]),
    );
    expect(removableBySizeId.get(chicaId)).toBe(true);
    expect(removableBySizeId.get(grandeId)).toBe(false);
  });
});
