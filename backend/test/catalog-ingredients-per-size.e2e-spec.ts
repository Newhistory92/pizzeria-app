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
 * `GET /catalog/products/:id` (Task 4 de la rebanada de la app móvil): cada
 * ingrediente viaja con `perSize`, una entrada por cada tamaño activo donde
 * está en la receta y es visible al cliente — ya no se colapsa a una sola
 * entrada por ingrediente. Ruta pública, sin JWT — mismo patrón de harness
 * que `catalog-public-ingredients.e2e-spec.ts`.
 */
describe('Ingredientes por tamaño del endpoint público (e2e)', () => {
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
      [`Categoria ingredientes por tamaño ${suffix}`],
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

  it('un ingrediente genérico aparece con una entrada por cada tamaño activo', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const muzzarellaId = await seedIngredient(`Muzzarella ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto genérico ${suffix}`,
      [
        `Individual ${suffix}`,
        `Familiar ${suffix}`,
        `Grande ${suffix}`,
      ],
    );
    await seedProductIngredient(productId, null, muzzarellaId);

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const muzzarella = response.body.ingredients.find(
      (i: any) => i.name === `Muzzarella ${suffix}`,
    );
    expect(muzzarella).toBeDefined();
    expect(muzzarella.perSize).toHaveLength(3);
    const perSizeIds = muzzarella.perSize.map((p: any) => p.sizeId).sort();
    expect(perSizeIds).toEqual([...sizeIds].sort());
  });

  it('un ingrediente cargado solo para un tamaño aparece con una sola entrada', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const jamonId = await seedIngredient(`Jamón ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto puntual ${suffix}`,
      [
        `Individual ${suffix}`,
        `Familiar ${suffix}`,
        `Grande ${suffix}`,
      ],
    );
    const [, familiarId] = sizeIds;
    await seedProductIngredient(productId, familiarId, jamonId);

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const jamon = response.body.ingredients.find(
      (i: any) => i.name === `Jamón ${suffix}`,
    );
    expect(jamon).toBeDefined();
    expect(jamon.perSize).toEqual([{ sizeId: familiarId, removable: false }]);
  });

  it('removable viaja real por tamaño, sin combinar por AND', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const cebollaId = await seedIngredient(`Cebolla ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto removable por tamaño ${suffix}`,
      [`Individual ${suffix}`, `Familiar ${suffix}`],
    );
    const [individualId, familiarId] = sizeIds;
    await seedProductIngredient(productId, individualId, cebollaId, {
      removable: false,
    });
    await seedProductIngredient(productId, familiarId, cebollaId, {
      removable: true,
    });

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const cebolla = response.body.ingredients.find(
      (i: any) => i.name === `Cebolla ${suffix}`,
    );
    expect(cebolla).toBeDefined();
    const bySizeId = new Map(
      cebolla.perSize.map((p: any) => [p.sizeId, p.removable]),
    );
    expect(bySizeId.get(individualId)).toBe(false);
    expect(bySizeId.get(familiarId)).toBe(true);
  });

  it('un tamaño con visible_to_customer=false no tiene entrada para ese tamaño', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const panchettaId = await seedIngredient(`Panchetta ${suffix}`, 'kg');
    const { productId, sizeIds } = await seedProductWithSizes(
      `Producto visibilidad por tamaño ${suffix}`,
      [`Individual ${suffix}`, `Familiar ${suffix}`],
    );
    const [individualId, familiarId] = sizeIds;
    await seedProductIngredient(productId, individualId, panchettaId, {
      visibleToCustomer: false,
    });
    await seedProductIngredient(productId, familiarId, panchettaId, {
      visibleToCustomer: true,
    });

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    const panchetta = response.body.ingredients.find(
      (i: any) => i.name === `Panchetta ${suffix}`,
    );
    expect(panchetta).toBeDefined();
    expect(panchetta.perSize).toEqual([
      { sizeId: familiarId, removable: false },
    ]);
  });

  it('un producto sin receta devuelve ingredients vacío', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const { productId } = await seedProductWithSizes(
      `Producto sin receta ${suffix}`,
      [`Individual ${suffix}`],
    );

    const response = await request(server).get(`/catalog/products/${productId}`);
    expect(response.status).toBe(200);
    expect(response.body.ingredients).toEqual([]);
  });
});
