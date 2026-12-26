import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';

interface SeedSizeSpec {
  size: string;
  basePriceCents: number;
  active?: boolean;
}

interface SeedProductOptions {
  name: string;
  active?: boolean;
  deletedAt?: Date | null;
  sizes?: SeedSizeSpec[];
}

interface SeededProduct {
  id: string;
  categoryId: string;
}

describe('Catálogo público (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;

  // Cada test crea su propia categoría/tamaños (no se comparten entre
  // tests), así que basta con borrarlos por id en el afterEach para dejar
  // la base como estaba, sin pisar fixtures de otros archivos de test que
  // puedan correr en paralelo.
  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
  const seededSizeIds: string[] = [];

  const seedCategory = async (): Promise<string> => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const [row] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria de test ${suffix}`],
    );
    seededCategoryIds.push(row.id);
    return row.id;
  };

  // Sin sufijo: `sizes.name` no tiene constraint de unicidad y el test de
  // "tamaños sin precio activo" (verbatim del brief) espera el nombre exacto
  // 'Grande' de vuelta en la respuesta.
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
       values ($1, $2, $3, $4)
       returning id`,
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
      const sizeId = await seedSize(sizeSpec.size);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents, active)
         values ($1, $2, $3, $4)`,
        [productId, sizeId, sizeSpec.basePriceCents, sizeSpec.active ?? true],
      );
    }

    return { id: productId, categoryId };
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
      await dataSource.query(`delete from sizes where id = any($1)`, [
        seededSizeIds,
      ]);
      seededSizeIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('devuelve categorías con sus productos activos y el precio desde', async () => {
    const p = await seedProduct({
      name: 'Napolitana',
      sizes: [
        { size: 'Grande', basePriceCents: 720000 },
        { size: 'Chica', basePriceCents: 520000 },
      ],
    });
    const res = await request(server).get('/catalog');
    // Por id, no por índice 0: si `catalog-admin.e2e-spec.ts` corre en
    // paralelo (otro worker de Jest) e inserta su propia categoría al
    // mismo tiempo, el orden (`sort_order, name`) puede ubicarla antes de
    // la de este test.
    const categoria = res.body.categories.find(
      (c: { id: string }) => c.id === p.categoryId,
    );
    const prod = categoria?.products.find(
      (prod: { id: string }) => prod.id === p.id,
    );
    expect(prod).toMatchObject({
      id: p.id,
      name: 'Napolitana',
      fromPriceCents: 520000,
    });
  });

  // Review Focus 5
  it('no lista productos borrados lógicamente ni los sirve por id', async () => {
    const p = await seedProduct({
      name: 'Vieja',
      deletedAt: new Date(),
      sizes: [{ size: 'Grande', basePriceCents: 500000 }],
    });
    const lista = await request(server).get('/catalog');
    expect(JSON.stringify(lista.body)).not.toContain('Vieja');
    const porId = await request(server).get(`/catalog/products/${p.id}`);
    expect(porId.status).toBe(404);
  });

  it('no lista productos inactivos ni los sirve por id', async () => {
    const p = await seedProduct({
      name: 'Pausada',
      active: false,
      sizes: [{ size: 'Grande', basePriceCents: 500000 }],
    });
    const res = await request(server).get('/catalog');
    expect(JSON.stringify(res.body)).not.toContain('Pausada');
    const porId = await request(server).get(`/catalog/products/${p.id}`);
    expect(porId.status).toBe(404);
  });

  // Review Focus 4
  it('omite tamaños sin precio activo y no ofrece un producto que no tiene ninguno', async () => {
    const sinPrecio = await seedProduct({ name: 'SinPrecio', sizes: [] });
    const parcial = await seedProduct({
      name: 'Parcial',
      sizes: [
        { size: 'Grande', basePriceCents: 720000 },
        { size: 'Chica', basePriceCents: 520000, active: false },
      ],
    });

    const lista = await request(server).get('/catalog');
    expect(JSON.stringify(lista.body)).not.toContain('SinPrecio');
    expect(sinPrecio.id).toBeDefined();

    const detalle = await request(server).get(
      `/catalog/products/${parcial.id}`,
    );
    expect(detalle.body.sizes.map((s: any) => s.name)).toEqual(['Grande']);
  });
});
