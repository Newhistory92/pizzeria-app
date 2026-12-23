import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StoreHoursService } from '../src/modules/store/store-hours.service';
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';

/**
 * Prueba de punta a punta pedida por el usuario: un insumo se da de alta
 * desde Stock, se lo engancha a la receta de un producto desde el editor de
 * Productos, y al vender ese producto (crear el pedido y aceptarlo) el
 * stock del insumo tiene que descontarse en la cantidad exacta.
 *
 * A diferencia de `stock-consumption.e2e-spec.ts` (que precarga
 * `product_ingredients` con INSERT crudo para poder enfocarse en el cálculo
 * de congelamiento/redondeo), este archivo pasa por los endpoints reales
 * que usa el dashboard en cada paso: `POST /admin/ingredients` (alta del
 * insumo, igual que el editor de Stock), `PATCH /admin/products/:id`
 * (alta de la receta, igual que `ProductEditor.handleSave`), `POST /orders`
 * (lo que arma el checkout del cliente) y `POST /admin/orders/:id/accept`
 * (la acción de mostrador que dispara el descuento, Task 3 del plan de
 * stock por receta). Ningún paso crítico usa SQL directo: sólo el andamiaje
 * ajeno a lo que se prueba (categoría, zona de envío, dirección) lo usa,
 * igual que el resto de los e2e de este repo.
 *
 * Cuadrado propio de este archivo (mismo motivo que en
 * `stock-consumption.e2e-spec.ts`: Jest corre los e2e en paralelo contra la
 * misma base, y la resolución de zona por punto podría pisar la de otro
 * archivo si los cuadrados se superponen). Este rango no se superpone con
 * los usados por los demás e2e de pedidos/stock.
 */
const SQUARE_SALE_FLOW =
  'POLYGON((-68.940 -31.940, -68.940 -31.931, -68.931 -31.931, -68.931 -31.940, -68.940 -31.940))';
const TEST_POINT = { lat: -31.935, lng: -68.935 };

describe('Insumo cargado en Stock -> receta de un producto -> venta descuenta stock (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let adminToken: string;
  let staffToken: string;
  let staffUserId: string;
  let customerToken: string;
  let customerId: string;
  let addressId: string;
  let zoneId: string;

  const seededIngredientIds: string[] = [];
  const seededProductIds: string[] = [];
  const seededCategoryIds: string[] = [];
  const seededSizeIds: string[] = [];
  const seededCrustIds: string[] = [];
  const createdOrderIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(StoreHoursService)
      .useValue({ isOpenAt: async () => true })
      .overrideProvider(getRepositoryToken(StoreSettings))
      .useValue({
        findOneBy: async () => ({
          id: 1,
          acceptingOrders: true,
          minOrderAmountCents: 0,
          reportDayCutoffHour: 6,
          timezone: 'America/Argentina/Buenos_Aires',
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await dataSource.initialize();

    const s = randomUUID().slice(0, 8);

    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'admin', true), ($2, 'staff', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [`admin-saleflow-${s}@pizzeria.com`, `staff-saleflow-${s}@pizzeria.com`],
    );
    adminToken = signToken(
      randomUUID(),
      UserRole.ADMIN,
      `admin-saleflow-${s}@pizzeria.com`,
    );

    const [staffUser] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('staff', $1, $2, 'Staff Sale Flow')
       returning id`,
      [`staff-saleflow-${s}@pizzeria.com`, `g-saleflow-staff-${s}`],
    );
    staffUserId = staffUser.id;
    staffToken = signToken(
      staffUserId,
      UserRole.STAFF,
      `staff-saleflow-${s}@pizzeria.com`,
    );

    const [customer] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Cliente Sale Flow')
       returning id`,
      [`cliente-saleflow-${s}@gmail.com`, `g-saleflow-${s}`],
    );
    customerId = customer.id;
    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      `cliente-saleflow-${s}@gmail.com`,
    );

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Zona sale flow', ST_SetSRID(ST_GeomFromText($1), 4326), 0, 30, 45, true)
       returning id`,
      [SQUARE_SALE_FLOW],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Sale Flow 123', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await dataSource.query(
        `delete from stock_movements where order_id = any($1)`,
        [createdOrderIds],
      );
      await dataSource.query(`delete from payments where order_id = any($1)`, [
        createdOrderIds,
      ]);
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
    }
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [
      zoneId,
    ]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await dataSource.query(`delete from users where id = $1`, [staffUserId]);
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
    if (seededIngredientIds.length > 0) {
      await dataSource.query(`delete from ingredients where id = any($1)`, [
        seededIngredientIds,
      ]);
    }
    if (seededCrustIds.length > 0) {
      await dataSource.query(`delete from crust_prices where crust_id = any($1)`, [
        seededCrustIds,
      ]);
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
    await dataSource.query(
      `delete from staff_allowed_emails where email like '%saleflow%'`,
    );
    await dataSource.destroy();
    await app.close();
  });

  it('un insumo recién creado, enganchado a la receta vía el editor, se descuenta al vender el producto', async () => {
    // 1. Alta del insumo en Stock, con 5.000 kg iniciales — igual que
    //    `IngredientEditor` al crear uno nuevo.
    const ingredientRes = await request(server)
      .post('/admin/ingredients')
      .set(auth(adminToken))
      .send({
        name: 'Muzzarella flujo de venta',
        unit: 'kg',
        costPerUnitCents: 500000,
        stockQuantity: '5.000',
      });
    expect(ingredientRes.status).toBe(201);
    const ingredientId = ingredientRes.body.id as string;
    seededIngredientIds.push(ingredientId);

    // El insumo recién creado tiene que aparecer en el selector de recetas
    // del editor de Productos (`GET /admin/ingredients`) — es la primera
    // mitad de lo pedido: "al crear un producto deben aparecer los
    // insumos cargados".
    const listRes = await request(server)
      .get('/admin/ingredients')
      .set(auth(adminToken));
    expect(listRes.status).toBe(200);
    expect(listRes.body.map((i: { id: string }) => i.id)).toContain(
      ingredientId,
    );

    // 2. Categoría, tamaño y masa para poder dar de alta un producto
    //    vendible (andamiaje, no lo que se prueba). No hay
    //    `POST /admin/categories` (las categorías no se dan de alta desde
    //    el dashboard) — se siembra directo, igual que el resto de los e2e
    //    de este repo.
    const [category] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      ['Pizzas flujo de venta'],
    );
    const categoryId = category.id as string;
    seededCategoryIds.push(categoryId);

    const sizeRes = await request(server)
      .post('/admin/sizes')
      .set(auth(adminToken))
      .send({ name: 'Grande flujo de venta' });
    expect(sizeRes.status).toBe(201);
    seededSizeIds.push(sizeRes.body.id);
    const sizeId = sizeRes.body.id as string;

    const crustRes = await request(server)
      .post('/admin/crusts')
      .set(auth(adminToken))
      .send({ name: 'Comun flujo de venta' });
    expect(crustRes.status).toBe(201);
    seededCrustIds.push(crustRes.body.id);
    const crustId = crustRes.body.id as string;

    const crustPriceRes = await request(server)
      .put(`/admin/crusts/${crustId}/prices/${sizeId}`)
      .set(auth(adminToken))
      .send({ extraPriceCents: 0 });
    expect(crustPriceRes.status).toBe(200);

    // 3. Alta del producto con precio por tamaño (sin receta todavía).
    const productRes = await request(server)
      .post('/admin/products')
      .set(auth(adminToken))
      .send({
        categoryId,
        name: 'Napolitana flujo de venta',
        allowsHalves: false,
        sizes: [{ sizeId, basePriceCents: 500000 }],
      });
    expect(productRes.status).toBe(201);
    const productId = productRes.body.id as string;
    seededProductIds.push(productId);

    // 4. Añadir el insumo a la receta vía el mismo PATCH que usa
    //    `ProductEditor.handleSave`: 0.400 kg por pizza (400 milésimas).
    const QUANTITY_THOUSANDTHS = 400;
    const recipeRes = await request(server)
      .patch(`/admin/products/${productId}`)
      .set(auth(adminToken))
      .send({
        ingredients: [
          {
            ingredientId,
            visibleToCustomer: true,
            quantities: [{ sizeId, quantityThousandths: QUANTITY_THOUSANDTHS }],
          },
        ],
      });
    expect(recipeRes.status).toBe(200);

    // La receta recién guardada se tiene que poder leer de vuelta tal cual
    // se mandó (lo que vería el editor si reabre el producto).
    const productDetailRes = await request(server)
      .get(`/admin/products/${productId}`)
      .set(auth(adminToken));
    expect(productDetailRes.status).toBe(200);
    expect(productDetailRes.body.ingredients).toEqual([
      expect.objectContaining({
        ingredientId,
        quantities: [{ sizeId, quantityThousandths: QUANTITY_THOUSANDTHS }],
      }),
    ]);

    // 5. "Vender": el cliente crea el pedido con una pizza de esa receta.
    const idempotencyKey = randomUUID();
    const orderRes = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey,
        addressId,
        paymentMethod: 'cash',
        items: [
          {
            sizeId,
            crustId,
            quantity: 1,
            halves: [{ productId }],
          },
        ],
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.id as string;
    createdOrderIds.push(orderId);

    // El consumo ya se congeló al crear el pedido (Task 2 del plan de
    // stock por receta) — todavía no se descontó del stock.
    const [frozenConsumption] = await dataSource.query(
      `select quantity from order_ingredient_consumptions
       where order_id = $1 and ingredient_id = $2`,
      [orderId, ingredientId],
    );
    expect(frozenConsumption.quantity).toBe('0.400');

    const stockAntesDeAceptar = await dataSource.query(
      `select stock_quantity from ingredients where id = $1`,
      [ingredientId],
    );
    expect(stockAntesDeAceptar[0].stock_quantity).toBe('5.000');

    // 6. Mostrador acepta el pedido: acá recién se descuenta el stock.
    const acceptRes = await request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken));
    expect(acceptRes.status).toBe(200);

    const stockDespuesDeAceptar = await dataSource.query(
      `select stock_quantity from ingredients where id = $1`,
      [ingredientId],
    );
    expect(stockDespuesDeAceptar[0].stock_quantity).toBe('4.600'); // 5.000 - 0.400

    const [movement] = await dataSource.query(
      `select type, quantity, order_id from stock_movements
       where order_id = $1 and ingredient_id = $2`,
      [orderId, ingredientId],
    );
    expect(movement).toMatchObject({
      type: 'consumption',
      quantity: '-0.400',
      order_id: orderId,
    });
  });
});
