import 'dotenv/config';
import { randomUUID } from 'node:crypto';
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
import { StockMovementType } from '../src/modules/inventory/entities/stock-movement.entity';

/**
 * Task 4 del plan de la pantalla de Stock: `GET /admin/inventory/ingredients`
 * (admin-only, a diferencia de `/admin/inventory/stock`/`movements`, que son
 * admin+staff) — el único endpoint de `inventory` que expone
 * `cost_per_unit_cents`/`unitCostCents`. Catálogo propio de este archivo:
 * cada test seedea sus propios insumos (y, para `unitLocked`, un producto)
 * con un sufijo al azar, y los borra en su propio `afterEach`/al final.
 */
describe('GET /admin/inventory/ingredients (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;

  const seededIngredientIds: string[] = [];
  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];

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
    overrides: {
      costPerUnitCents?: number;
      stockQuantity?: number;
      minStock?: number;
      deletedAt?: boolean;
    } = {},
  ): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into ingredients (name, unit, cost_per_unit_cents, stock_quantity, min_stock, deleted_at)
       values ($1, 'kg', $2, $3, $4, $5)
       returning id`,
      [
        name,
        overrides.costPerUnitCents ?? 0,
        overrides.stockQuantity ?? 0,
        overrides.minStock ?? 0,
        overrides.deletedAt ? new Date() : null,
      ],
    );
    seededIngredientIds.push(row.id);
    return row.id;
  };

  const insertMovement = async (
    ingredientId: string,
    type: StockMovementType,
    unitCostCents: number | null,
    createdAt?: Date,
  ): Promise<void> => {
    await dataSource.query(
      `insert into stock_movements (ingredient_id, type, quantity, unit_cost_cents, created_at)
       values ($1, $2, '1.000', $3, coalesce($4, now()))`,
      [ingredientId, type, unitCostCents, createdAt ?? null],
    );
  };

  const seedProductInRecipe = async (
    ingredientId: string,
  ): Promise<void> => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const [category] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria stock-screen ${suffix}`],
    );
    seededCategoryIds.push(category.id);
    const [product] = await dataSource.query(
      `insert into products (category_id, name, active, deleted_at)
       values ($1, $2, false, now())
       returning id`,
      [category.id, `Producto stock-screen ${suffix}`],
    );
    seededProductIds.push(product.id);
    await dataSource.query(
      `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
       values ($1, null, $2, '0.100', false)`,
      [product.id, ingredientId],
    );
  };

  const screen = (token: string, query = ''): Promise<request.Response> =>
    request(server)
      .get(`/admin/inventory/ingredients${query}`)
      .set(auth(token));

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

    await seedStaffEmail('admin-stock-screen@pizzeria.com', 'admin');
    adminToken = signToken(UserRole.ADMIN, 'admin-stock-screen@pizzeria.com');
    await seedStaffEmail('staff-stock-screen@pizzeria.com', 'staff');
    staffToken = signToken(UserRole.STAFF, 'staff-stock-screen@pizzeria.com');
  });

  afterAll(async () => {
    if (seededProductIds.length > 0) {
      await dataSource.query(
        `delete from product_ingredients where product_id = any($1)`,
        [seededProductIds],
      );
      await dataSource.query(`delete from products where id = any($1)`, [
        seededProductIds,
      ]);
    }
    if (seededCategoryIds.length > 0) {
      await dataSource.query(`delete from categories where id = any($1)`, [
        seededCategoryIds,
      ]);
    }
    if (seededIngredientIds.length > 0) {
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
      [['admin-stock-screen@pizzeria.com', 'staff-stock-screen@pizzeria.com']],
    );
    await dataSource.destroy();
    await app.close();
  });

  it('devuelve costo, última compra y below-minimum de cada insumo, ordenados por nombre', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const zId = await seedIngredient(`Z orden ${suffix}`, {
      costPerUnitCents: 500,
      stockQuantity: 10,
      minStock: 2,
    });
    const aId = await seedIngredient(`A orden ${suffix}`, {
      costPerUnitCents: 300,
      stockQuantity: 1,
      minStock: 5,
    });
    await insertMovement(aId, StockMovementType.PURCHASE, 250);

    const res = await screen(adminToken);
    expect(res.status).toBe(200);

    const nombres = res.body
      .filter((r: { name: string }) => r.name.endsWith(suffix))
      .map((r: { name: string }) => r.name);
    expect(nombres).toEqual([`A orden ${suffix}`, `Z orden ${suffix}`]);

    const filaA = res.body.find((r: { ingredientId: string }) => r.ingredientId === aId);
    expect(filaA).toMatchObject({
      costPerUnitCents: 300,
      lastPurchaseCostCents: 250,
      belowMinimum: true,
      archived: false,
    });

    const filaZ = res.body.find((r: { ingredientId: string }) => r.ingredientId === zId);
    expect(filaZ).toMatchObject({
      costPerUnitCents: 500,
      lastPurchaseCostCents: null,
      belowMinimum: false,
      archived: false,
    });
  });

  it('sin includeArchived no devuelve los archivados; con includeArchived sí, marcados', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const vivoId = await seedIngredient(`Vivo pantalla ${suffix}`);
    const archivadoId = await seedIngredient(`Archivado pantalla ${suffix}`, {
      deletedAt: true,
    });

    const sinArchivados = await screen(adminToken);
    const idsSinArchivados = sinArchivados.body.map(
      (r: { ingredientId: string }) => r.ingredientId,
    );
    expect(idsSinArchivados).toContain(vivoId);
    expect(idsSinArchivados).not.toContain(archivadoId);

    const conArchivados = await screen(adminToken, '?includeArchived=true');
    const filaArchivada = conArchivados.body.find(
      (r: { ingredientId: string }) => r.ingredientId === archivadoId,
    );
    expect(filaArchivada).toMatchObject({ archived: true });
    const filaVivo = conArchivados.body.find(
      (r: { ingredientId: string }) => r.ingredientId === vivoId,
    );
    expect(filaVivo).toMatchObject({ archived: false });
  });

  it('lastPurchaseCostCents es null cuando el insumo nunca tuvo una compra', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Sin compra ${suffix}`);

    const res = await screen(adminToken);
    const fila = res.body.find(
      (r: { ingredientId: string }) => r.ingredientId === ingredientId,
    );
    expect(fila.lastPurchaseCostCents).toBeNull();
  });

  /**
   * El test que más cuidado pide (brief): un `unitCostCents` de `0` en la
   * última compra tiene que salir como `0`, nunca como `null` — sólo "no hay
   * ninguna fila de compra" tiene que dar `null`. Un `COALESCE`/chequeo de
   * truthiness ingenuo confundiría ambos casos.
   */
  it('lastPurchaseCostCents respeta una compra cargada con precio 0', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const ingredientId = await seedIngredient(`Compra en cero ${suffix}`, {
      costPerUnitCents: 999,
    });
    await insertMovement(ingredientId, StockMovementType.PURCHASE, 0);

    const res = await screen(adminToken);
    const fila = res.body.find(
      (r: { ingredientId: string }) => r.ingredientId === ingredientId,
    );
    expect(fila.lastPurchaseCostCents).toBe(0);
  });

  it('unitLocked es true si el insumo tiene movimientos o está en una receta, false si no', async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const conMovimientoId = await seedIngredient(`Con movimiento ${suffix}`);
    await insertMovement(conMovimientoId, StockMovementType.WASTE, null);

    const enRecetaId = await seedIngredient(`En receta ${suffix}`);
    await seedProductInRecipe(enRecetaId);

    const libreId = await seedIngredient(`Libre ${suffix}`);

    const res = await screen(adminToken);
    const porId = (id: string) =>
      res.body.find((r: { ingredientId: string }) => r.ingredientId === id);

    expect(porId(conMovimientoId)).toMatchObject({ unitLocked: true });
    expect(porId(enRecetaId)).toMatchObject({ unitLocked: true });
    expect(porId(libreId)).toMatchObject({ unitLocked: false });
  });

  it('staff recibe 403', async () => {
    const res = await screen(staffToken);
    expect(res.status).toBe(403);
  });
});
