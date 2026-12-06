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
import { InventoryService } from '../src/modules/inventory/inventory.service';
import { OrderStatus } from '../src/modules/orders/entities/order.entity';
import { OrdersService } from '../src/modules/orders/orders.service';

/**
 * Cuadrado propio de este archivo (ver el mismo patrón, y la misma razón, en
 * `orders-create.e2e-spec.ts`): Jest corre los specs e2e en workers separados
 * contra la misma base, y `ZoneResolverService.resolveZoneForPoint` desempata
 * entre todas las zonas activas que cubren un punto, así que un cuadrado que
 * se superponga con el de otro archivo podría resolver a la zona de ese otro
 * archivo. Este rango (lng [-68.930,-68.920], lat [-31.930,-31.920]) no se
 * superpone con ninguno de los usados por esos archivos.
 */
const SQUARE_STOCK =
  'POLYGON((-68.930 -31.930, -68.930 -31.920, -68.920 -31.920, -68.920 -31.930, -68.930 -31.930))';
const TEST_POINT = { lat: -31.925, lng: -68.925 };
const ZONE_FEE_CENTS = 150000;

interface ItemSpec {
  sizeId: string;
  quantity: number;
  /** Pizza entera (una sola mitad). Alternativa a `halves`. */
  productId?: string;
  /** Mitad y mitad: dos productIds, izquierda y derecha. Alternativa a `productId`. */
  halves?: string[];
  /** Sólo con `productId`: ingredientes quitados de esa (única) mitad. */
  removedIngredientIds?: string[];
  /** Sólo con `halves`: ingredientes quitados de la mitad izquierda únicamente. */
  removedFromLeft?: string[];
}

/**
 * Congela el consumo de insumos al crear el pedido (Task 2 del plan de stock
 * por receta). `createOrder` resuelve la receta de cada mitad contra
 * `product_ingredients` en el momento de crear el pedido (con los ids que
 * sólo `PricingService` tiene) y la persiste en `order_ingredient_consumptions`
 * — Task 3 (no de este archivo) la va a sumar y aplicar recién al aceptar el
 * pedido, sin volver a resolver la receta.
 *
 * Catálogo propio de este archivo: un solo tamaño (`grande`) y una sola masa
 * (`comun`), cuatro productos (`napolitana`, `fugazzeta`, `sinReceta`,
 * `compartido`) y cinco insumos (`queso`, `tomate`, `cebolla`, `pizca`,
 * `oregano`). La receta de `napolitana` tiene a propósito una fila de
 * `queso` para `size_id = null` (0.200) Y otra para `size_id = grande`
 * (0.300) — la específica tiene que ganar entera, no promediarse ni sumarse
 * con la general (Review Focus 1). La de `fugazzeta` lleva `queso` (0.400),
 * `cebolla` (0.100, removible) — usada para los casos de mitad y mitad y de
 * ingredientes quitados (Review Focus 2 y 3) — y `pizca` (0.003, fix round
 * 1: empate de redondeo de una sola mitad). `sinReceta` no tiene ninguna
 * fila en `product_ingredients`. `compartido` lleva `oregano` (0.125, fix
 * round 2: las DOS mitades comparten el mismo insumo a una cantidad impar
 * de milésimas, y tienen que sumar exacto sin redondear cada mitad por
 * separado).
 */
describe('Congelar el consumo de insumos al crear el pedido (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  /** Capturado para que el describe anidado de Task 3 pueda sacar `InventoryService` del mismo `moduleFixture` (mismo singleton que usa el controller). */
  let moduleFixture: TestingModule;

  let customerId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;

  let categoryId: string;
  let grande: string;
  let comun: string;
  let napolitana: string;
  let fugazzeta: string;
  let sinReceta: string;
  /** Producto dedicado al caso de "dos mitades comparten un insumo en cantidad impar de milésimas" (fix round 2) — aparte, para no alterar la receta de `napolitana`/`fugazzeta` que ya usan los demás tests. */
  let compartido: string;
  let queso: string;
  let tomate: string;
  let cebolla: string;
  /** Receta de `fugazzeta`: 0.003 — usada sólo para el caso de empate de redondeo al partir una cantidad impar de milésimas por la mitad (fix round 1, Important 2). */
  let pizca: string;
  /** Receta de `compartido`: 0.125 (milésimas impares) — usada sólo para el caso de dos mitades que comparten el MISMO insumo a esa cantidad (fix round 2: tienen que sumar exacto, no redondear cada mitad por separado). */
  let oregano: string;

  const productIds: string[] = [];
  const ingredientIds: string[] = [];

  /** Pedidos creados por los tests, borrados scoped por id en `afterEach`. */
  const createdOrderIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedUser = async (email: string, googleId: string): Promise<string> => {
    const rows = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test')
       returning id`,
      [email, googleId],
    );
    return rows[0].id;
  };

  const toApiItem = (spec: ItemSpec): Record<string, unknown> => {
    const halves = spec.halves
      ? spec.halves.map((productId, index) => ({
          productId,
          ...(index === 0 && spec.removedFromLeft
            ? { removedIngredientIds: spec.removedFromLeft }
            : {}),
        }))
      : [
          {
            productId: spec.productId!,
            ...(spec.removedIngredientIds
              ? { removedIngredientIds: spec.removedIngredientIds }
              : {}),
          },
        ];
    return { sizeId: spec.sizeId, crustId: comun, quantity: spec.quantity, halves };
  };

  const crearPedidoConKey = (
    idempotencyKey: string,
    items: ItemSpec[],
  ): Promise<request.Response> =>
    request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey,
        addressId,
        paymentMethod: 'cash',
        items: items.map(toApiItem),
      });

  const crearPedido = (items: ItemSpec[]): Promise<request.Response> =>
    crearPedidoConKey(randomUUID(), items);

  /** Todas las filas de consumo del pedido, ordenadas por `ingredient_id` (los ids son aleatorios, así que el orden de inserción no es determinístico). */
  const consumoDe = async (
    orderId: string,
  ): Promise<Array<{ ingredient_id: string; quantity: string }>> => {
    const rows: Array<{ ingredient_id: string; quantity: string }> =
      await dataSource.query(
        `select ingredient_id, quantity from order_ingredient_consumptions where order_id = $1`,
        [orderId],
      );
    return rows.sort((a, b) => a.ingredient_id.localeCompare(b.ingredient_id));
  };

  const cantidadDe = async (
    orderId: string,
    ingredientId: string,
  ): Promise<string | undefined> => {
    const [row]: Array<{ quantity: string }> = await dataSource.query(
      `select quantity from order_ingredient_consumptions where order_id = $1 and ingredient_id = $2`,
      [orderId, ingredientId],
    );
    return row?.quantity;
  };

  beforeAll(async () => {
    env = loadEnv();

    moduleFixture = await Test.createTestingModule({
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

    const s = randomSuffix();

    const [category] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria stock ${s}`],
    );
    categoryId = category.id;

    const [size] = await dataSource.query(
      `insert into sizes (name) values ($1) returning id`,
      [`Grande stock ${s}`],
    );
    grande = size.id;

    const [crust] = await dataSource.query(
      `insert into crusts (name) values ($1) returning id`,
      [`Comun stock ${s}`],
    );
    comun = crust.id;
    await dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents) values ($1, $2, 0)`,
      [comun, grande],
    );

    const insertProduct = async (name: string): Promise<string> => {
      const [row] = await dataSource.query(
        `insert into products (category_id, name, allows_halves, active, deleted_at)
         values ($1, $2, true, true, null)
         returning id`,
        [categoryId, name],
      );
      productIds.push(row.id);
      await dataSource.query(
        `insert into product_sizes (product_id, size_id, base_price_cents, active)
         values ($1, $2, 500000, true)`,
        [row.id, grande],
      );
      return row.id;
    };
    napolitana = await insertProduct(`Napolitana stock ${s}`);
    fugazzeta = await insertProduct(`Fugazzeta stock ${s}`);
    sinReceta = await insertProduct(`SinReceta stock ${s}`);
    compartido = await insertProduct(`Compartido stock ${s}`);

    const insertIngredient = async (name: string): Promise<string> => {
      const [row] = await dataSource.query(
        `insert into ingredients (name, unit, cost_per_unit_cents)
         values ($1, 'kg', 0)
         returning id`,
        [name],
      );
      ingredientIds.push(row.id);
      return row.id;
    };
    queso = await insertIngredient(`Queso stock ${s}`);
    tomate = await insertIngredient(`Tomate stock ${s}`);
    cebolla = await insertIngredient(`Cebolla stock ${s}`);
    pizca = await insertIngredient(`Pizca stock ${s}`);
    oregano = await insertIngredient(`Oregano stock ${s}`);

    const insertProductIngredient = async (
      productId: string,
      sizeId: string | null,
      ingredientId: string,
      quantity: string,
      removable: boolean,
    ): Promise<void> => {
      await dataSource.query(
        `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
         values ($1, $2, $3, $4, $5)`,
        [productId, sizeId, ingredientId, quantity, removable],
      );
    };
    // Napolitana: `queso` general (0.200) Y específica de `grande` (0.300) —
    // la específica tiene que ganar entera (Review Focus 1). `tomate` sólo
    // tiene fila general (0.200).
    await insertProductIngredient(napolitana, null, queso, '0.200', false);
    await insertProductIngredient(napolitana, grande, queso, '0.300', false);
    await insertProductIngredient(napolitana, null, tomate, '0.200', false);
    // Fugazzeta: `queso` (0.400), `cebolla` removible (0.100) y `pizca`
    // (0.003) — esta última SÓLO para el caso de empate de redondeo (fix
    // round 1, Important 2): al partirla por la mitad (milésimas impares)
    // tiene que dar un resultado determinístico, no un valor que dependa
    // del error de representación de punto flotante.
    await insertProductIngredient(fugazzeta, null, queso, '0.400', false);
    await insertProductIngredient(fugazzeta, null, cebolla, '0.100', true);
    await insertProductIngredient(fugazzeta, null, pizca, '0.003', false);
    // `compartido`: `oregano` (0.125, milésimas impares) — fix round 2: dos
    // mitades de este MISMO producto tienen que congelar exactamente 0.125
    // en total (no redondear 0.0625 hacia 0.063 en cada mitad y sumar
    // 0.126). Aparte de `napolitana`/`fugazzeta` a propósito, para no
    // alterar los demás tests que ya ejercitan la receta de esos dos.
    await insertProductIngredient(compartido, null, oregano, '0.125', false);
    // `sinReceta`: a propósito, sin ninguna fila en `product_ingredients`.

    customerId = await seedUser('cliente-stock@gmail.com', 'g-stock-1');
    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-stock@gmail.com');

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro stock', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 30, 45, true)
       returning id`,
      [SQUARE_STOCK, ZONE_FEE_CENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Stock 123', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    if (createdOrderIds.length > 0) {
      // `payments.order_id` no tiene `ON DELETE CASCADE`: hay que borrarlo a
      // mano antes de borrar `orders`. `order_ingredient_consumptions` SÍ
      // tiene cascade (ver su migración), así que se limpia sola.
      //
      // `stock_movements.order_id` (Task 3) tampoco tiene cascade — mismo
      // motivo que `payments`: hay que borrarlo a mano antes de `orders`, o
      // el `delete from orders` de abajo viola la FK para cualquier test que
      // haya aceptado un pedido (que es exactamente lo que hace el describe
      // de Task 3, más abajo en este archivo).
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
      createdOrderIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await dataSource.query(
      `delete from product_ingredients where product_id = any($1)`,
      [productIds],
    );
    await dataSource.query(`delete from ingredients where id = any($1)`, [
      ingredientIds,
    ]);
    await dataSource.query(
      `delete from product_sizes where product_id = any($1)`,
      [productIds],
    );
    await dataSource.query(`delete from crust_prices where crust_id = $1`, [
      comun,
    ]);
    await dataSource.query(`delete from products where id = any($1)`, [
      productIds,
    ]);
    await dataSource.query(`delete from sizes where id = $1`, [grande]);
    await dataSource.query(`delete from crusts where id = $1`, [comun]);
    await dataSource.query(`delete from categories where id = $1`, [categoryId]);
    await dataSource.destroy();
    await app.close();
  });

  it('una pizza entera congela la receta de su tamaño', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);

    const filas = await consumoDe(body.id);
    // receta de napolitana en grande: 0.300 de queso, 0.200 de tomate
    expect(filas).toEqual(
      [
        { ingredient_id: queso, quantity: '0.300' },
        { ingredient_id: tomate, quantity: '0.200' },
      ].sort((a, b) => a.ingredient_id.localeCompare(b.ingredient_id)),
    );
  });

  it('una fila con size_id puntual sobreescribe a la de todos los tamaños', async () => {
    // queso: 0.200 para size_id null, 0.300 para grande — tiene que ganar la específica.
    const { status, body } = await crearPedido([
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await cantidadDe(body.id, queso)).toBe('0.300');
  });

  it('mitad y mitad congela media receta de cada producto', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, halves: [napolitana, fugazzeta], quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    // napolitana: 0.300 queso; fugazzeta: 0.400 queso + 0.100 cebolla
    expect(await cantidadDe(body.id, queso)).toBe('0.350'); // 0.150 + 0.200
    expect(await cantidadDe(body.id, cebolla)).toBe('0.050'); // 0.100 / 2
  });

  it('un "sin cebolla" no congela cebolla', async () => {
    const { status, body } = await crearPedido([
      {
        sizeId: grande,
        productId: fugazzeta,
        quantity: 1,
        removedIngredientIds: [cebolla],
      },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await cantidadDe(body.id, cebolla)).toBeUndefined();
    expect(await cantidadDe(body.id, queso)).toBe('0.400');
  });

  it('quitar un ingrediente de una sola mitad no afecta a la otra', async () => {
    const { status, body } = await crearPedido([
      {
        sizeId: grande,
        halves: [fugazzeta, fugazzeta],
        quantity: 1,
        removedFromLeft: [cebolla],
      },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await cantidadDe(body.id, cebolla)).toBe('0.050'); // sólo la derecha
  });

  it('la cantidad del ítem multiplica el consumo', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, productId: napolitana, quantity: 3 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await cantidadDe(body.id, queso)).toBe('0.900');
  });

  /**
   * Fix round 1, Important 1: el brief pide agrupar por `ingredient_id` "a
   * través de TODO el pedido" — no sólo a través de las mitades de un mismo
   * ítem mitad-y-mitad (ya cubierto por el test de arriba), sino también a
   * través de DOS ÍTEMS DISTINTOS del array `items` que comparten un
   * insumo. Acá son dos pizzas napolitana ENTERAS, cada una su propio ítem
   * (no una sola con `quantity: 2`): cada una aporta 0.300 de queso y 0.200
   * de tomate por separado, y la fila final tiene que ser la SUMA de las
   * dos, no la de un solo ítem.
   */
  it('dos ítems distintos del pedido que comparten un insumo se suman en una sola fila', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, productId: napolitana, quantity: 1 },
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await cantidadDe(body.id, queso)).toBe('0.600'); // 0.300 + 0.300
    expect(await cantidadDe(body.id, tomate)).toBe('0.400'); // 0.200 + 0.200
  });

  /**
   * Fix round 1, Important 2: `pizca` (0.003 en la receta de `fugazzeta`)
   * son milésimas IMPARES — al partirlas por la mitad (fracción de mitad)
   * caen justo en un empate de redondeo (1.5 milésimas) que un cálculo en
   * punto flotante podría resolver para cualquiera de los dos lados según
   * el error de representación binaria del `0.003` original. La aritmética
   * en milésimas enteras de `freezeConsumption` tiene que resolver esto
   * siempre igual (round-half-up: 1.5 → 2), nunca al azar.
   */
  it('una cantidad impar de milésimas partida por la mitad redondea siempre igual (round-half-up), sin depender de punto flotante', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, halves: [napolitana, fugazzeta], quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    // 0.003 / 2 = 0.0015 → round-half-up → 0.002
    expect(await cantidadDe(body.id, pizca)).toBe('0.002');
  });

  /**
   * Fix round 2: el round 1 redondeaba la fracción de mitad (×0.5) MITAD
   * POR MITAD (`Math.round(recipeThousandths / 2)` por cada mitad, antes de
   * sumar). Para un insumo compartido por las DOS mitades a una cantidad
   * IMPAR de milésimas (0.125 = 125), eso daba `round(62.5) = 63` por
   * mitad, y las dos mitades sumaban 126 milésimas en vez de 125 — un
   * sobre-conteo garantizado, no un caso raro, y justo el que el propio
   * plan señala como el que tiene que salir exacto sin ningún caso
   * especial ("0.5 + 0.5 da exactamente 1"). Acá las dos mitades son el
   * MISMO producto (`compartido`), así que `oregano` (0.125, general) se
   * resuelve igual para las dos — el resultado tiene que ser exactamente
   * 0.125, ni 0.126 ni 0.124.
   */
  it('dos mitades que comparten un insumo en cantidad impar de milésimas suman exacto, sin redondear de más', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, halves: [compartido, compartido], quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await cantidadDe(body.id, oregano)).toBe('0.125');
  });

  it('un producto sin receta cargada no congela nada y el pedido se crea igual', async () => {
    const { status, body } = await crearPedido([
      { sizeId: grande, productId: sinReceta, quantity: 1 },
    ]);
    expect(status).toBe(201);
    createdOrderIds.push(body.id);
    expect(await consumoDe(body.id)).toEqual([]);
  });

  it('si el pedido falla, no queda consumo colgado', async () => {
    // misma idempotency_key dos veces: la segunda no crea un pedido nuevo
    const key = randomUUID();
    const primero = await crearPedidoConKey(key, [
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(primero.status).toBe(201);
    createdOrderIds.push(primero.body.id);

    const segundo = await crearPedidoConKey(key, [
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(segundo.status).toBe(201);
    expect(segundo.body.id).toBe(primero.body.id);

    const filas = await dataSource.query(
      `select order_id from order_ingredient_consumptions where order_id = $1`,
      [primero.body.id],
    );
    expect(filas).toHaveLength(2); // queso y tomate, una sola vez
  });

  /**
   * Task 3 del plan de stock por receta: al aceptar el pedido,
   * `InventoryService.applyConsumption` suma las filas YA congeladas por
   * `freezeConsumption` (Task 2, arriba) y las aplica como movimientos de
   * stock negativos — no vuelve a resolver la receta. Reusa el catálogo
   * (`napolitana`, `queso`, `tomate`, `grande`, `sinReceta`) y al cliente
   * (`customerToken`, `addressId`) del describe de afuera; agrega un staff
   * propio (necesario para `/admin/orders/:id/accept`, que los tests de
   * arriba no ejercitan) y resetea `queso.stock_quantity` a 10.000 antes de
   * cada test, así cada uno arranca desde el mismo punto sin depender del
   * orden de ejecución.
   */
  describe('Descontar stock al aceptar el pedido (Task 3)', () => {
    let staffUserId: string;
    let staffToken: string;
    let inventoryService: InventoryService;
    let ordersService: OrdersService;
    let staffEmail: string;

    const whitelistStaff = async (email: string): Promise<void> => {
      await dataSource.query(
        `insert into staff_allowed_emails (email, role, active)
         values ($1, 'staff', true)
         on conflict (email) do update set role = excluded.role, active = true`,
        [email],
      );
    };

    /** Crea el pedido vía API y lo deja registrado para el `afterEach` de arriba. */
    const pedidoPendiente = async (items: ItemSpec[]): Promise<string> => {
      const { status, body } = await crearPedido(items);
      expect(status).toBe(201);
      createdOrderIds.push(body.id);
      return body.id;
    };

    const aceptar = (orderId: string): Promise<request.Response> =>
      request(server)
        .post(`/admin/orders/${orderId}/accept`)
        .set(auth(staffToken))
        .expect(200);

    const rechazar = (orderId: string): Promise<request.Response> =>
      request(server)
        .post(`/admin/orders/${orderId}/reject`)
        .set(auth(staffToken))
        .expect(200);

    const stockDe = async (ingredientId: string): Promise<string> => {
      const [row] = await dataSource.query(
        `select stock_quantity from ingredients where id = $1`,
        [ingredientId],
      );
      return row.stock_quantity;
    };

    beforeAll(async () => {
      inventoryService = moduleFixture.get(InventoryService);
      ordersService = moduleFixture.get(OrdersService);
      staffEmail = `staff-stock-${randomSuffix()}@pizzeria.com`;

      const [staff] = await dataSource.query(
        `insert into users (role, email, google_id, name)
         values ('staff', $1, $2, 'Staff Test')
         returning id`,
        [staffEmail, `g-stock-staff-${randomSuffix()}`],
      );
      staffUserId = staff.id;
      staffToken = signToken(staffUserId, UserRole.STAFF, staffEmail);
      await whitelistStaff(staffEmail);
    });

    /** Cada test arranca con 10.000 de queso, sin importar lo que dejó el anterior. */
    beforeEach(async () => {
      await dataSource.query(
        `update ingredients set stock_quantity = '10.000' where id = $1`,
        [queso],
      );
    });

    afterAll(async () => {
      await dataSource.query(`delete from staff_allowed_emails where email = $1`, [
        staffEmail,
      ]);
      await dataSource.query(`delete from users where id = $1`, [staffUserId]);
    });

    it('aceptar descuenta el stock y deja el movimiento registrado', async () => {
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: napolitana, quantity: 1 },
      ]);
      await aceptar(orderId);
      expect(await stockDe(queso)).toBe('9.700'); // 10.000 - 0.300
      const [mov] = await dataSource.query(
        `select type, quantity, order_id, created_by from stock_movements
         where order_id = $1 and ingredient_id = $2`,
        [orderId, queso],
      );
      expect(mov).toMatchObject({ type: 'consumption', quantity: '-0.300', order_id: orderId });
      expect(mov.created_by).toBe(staffUserId);
    });

    /**
     * Task 3 del plan de reportes financieros: `applyConsumption` tiene que
     * congelar en `stock_movements.unit_cost_cents` el costo del insumo que
     * valía EN ESE MOMENTO (bajo el lock de fila de `ingredients` que ya
     * toma el `update ... returning`), no uno leído antes de tomar ese lock.
     */
    it('el consumo congela el costo del insumo al aceptar el pedido', async () => {
      await dataSource.query(`update ingredients set cost_per_unit_cents = 1200 where id = $1`, [queso]);
      const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
      await aceptar(orderId);
      const [mov] = await dataSource.query(
        `select unit_cost_cents from stock_movements where order_id = $1 and type = 'consumption'`,
        [orderId],
      );
      expect(mov.unit_cost_cents).toBe(1200);
    });

    it('cambiar el costo del insumo no mueve el costo ya congelado', async () => {
      await dataSource.query(`update ingredients set cost_per_unit_cents = 1200 where id = $1`, [queso]);
      const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
      await aceptar(orderId);
      await dataSource.query(`update ingredients set cost_per_unit_cents = 9999 where id = $1`, [queso]);
      const [mov] = await dataSource.query(
        `select unit_cost_cents from stock_movements where order_id = $1 and type = 'consumption'`,
        [orderId],
      );
      expect(mov.unit_cost_cents).toBe(1200);
    });

    // Review Focus 1
    it('aplicar el consumo dos veces no descuenta dos veces', async () => {
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: napolitana, quantity: 1 },
      ]);
      await aceptar(orderId);
      await inventoryService.applyConsumption(orderId); // segunda vez, directo
      expect(await stockDe(queso)).toBe('9.700');
      const movs = await dataSource.query(
        `select id from stock_movements where order_id = $1`,
        [orderId],
      );
      expect(movs).toHaveLength(2); // queso y tomate, una vez cada uno
    });

    /**
     * Fix round 1 (review, finding Important): el test de arriba prueba la
     * idempotencia SECUENCIAL (una llamada espera a que la otra termine,
     * así que la segunda siempre encuentra la fila que dejó la primera).
     * Éste prueba la carrera real: dos invocaciones de `applyConsumption`
     * para el MISMO pedido que arrancan SIN que ninguna haya insertado
     * nada todavía (ninguna pasó por `accept` antes), disparadas a la vez
     * con `Promise.all`. Por eso transiciona a `accepted` con
     * `ordersService.transition` directo (nunca pasa por el controller, que
     * es el único que llama a `applyConsumption` — así el pedido llega
     * `accepted` sin que ninguna de las dos invocaciones concurrentes
     * tenga ninguna ventaja de orden). Sin el lock de fila sobre `orders`
     * que toma `applyConsumption` (ver su comentario), las dos pasarían el
     * `select` de idempotencia antes de que cualquiera comiteara su
     * `insert` bajo `READ COMMITTED`, y terminarían 4 filas en
     * `stock_movements` (el doble descuento exacto que señaló el finding)
     * en vez de 2.
     */
    it('dos llamadas concurrentes a applyConsumption sobre el mismo pedido no duplican el descuento', async () => {
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: napolitana, quantity: 1 },
      ]);
      await ordersService.transition(orderId, OrderStatus.ACCEPTED, staffUserId);
      await Promise.all([
        inventoryService.applyConsumption(orderId),
        inventoryService.applyConsumption(orderId),
      ]);
      expect(await stockDe(queso)).toBe('9.700'); // no '9.400': sin doble descuento
      const movs = await dataSource.query(
        `select id from stock_movements where order_id = $1`,
        [orderId],
      );
      expect(movs).toHaveLength(2); // queso y tomate, una vez cada uno — no 4
    });

    /**
     * Fix round 2 (final review, Important): deadlock entre dos
     * `applyConsumption` de PEDIDOS DISTINTOS que comparten insumos. Antes
     * del `order by ingredient_id` que se agregó a la consulta de
     * `order_ingredient_consumptions` (ver el comentario del método), el
     * orden en que cada invocación toma los locks de fila de `ingredients`
     * seguía el orden de heap/inserción de esas filas — no determinístico
     * entre pedidos. Si el pedido A las tiene en un orden y el pedido B en
     * el orden INVERSO, y las dos aceptaciones corren a la vez, Postgres
     * puede detectar un ciclo de locks y abortar una de las dos
     * transacciones enteras — dejando ese pedido `accepted` con su stock
     * SIN descontar, sin que nada lo reintente (ver el finding). Insertamos
     * las filas de consumo A MANO (bypass de `freezeConsumption`, que acá
     * no importa) usando `sinReceta` para no arrastrar ningún consumo
     * automático, en orden de inserción explícitamente inverso entre los
     * dos pedidos, y transicionamos a `accepted` directo con
     * `ordersService.transition` (mismo patrón que el test de arriba) para
     * que ninguna de las dos invocaciones concurrentes tenga ventaja de
     * orden. Con el fix, las dos tienen que terminar bien (sin deadlock) y
     * los dos descuentos tienen que quedar aplicados de verdad.
     */
    it('dos pedidos distintos que comparten insumos no deadlockean al aceptarse a la vez', async () => {
      const orderAId = await pedidoPendiente([
        { sizeId: grande, productId: sinReceta, quantity: 1 },
      ]);
      const orderBId = await pedidoPendiente([
        { sizeId: grande, productId: sinReceta, quantity: 1 },
      ]);

      const quesoAntes = Number(await stockDe(queso));
      const tomateAntes = Number(await stockDe(tomate));

      // Pedido A: tomate insertado antes que queso.
      await dataSource.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, '1.000')`,
        [orderAId, tomate],
      );
      await dataSource.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, '1.000')`,
        [orderAId, queso],
      );
      // Pedido B: queso insertado antes que tomate — orden inverso al de A.
      await dataSource.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, '1.000')`,
        [orderBId, queso],
      );
      await dataSource.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, '1.000')`,
        [orderBId, tomate],
      );

      await Promise.all([
        ordersService.transition(orderAId, OrderStatus.ACCEPTED, staffUserId),
        ordersService.transition(orderBId, OrderStatus.ACCEPTED, staffUserId),
      ]);

      // No tiene que tirar (ni deadlock de Postgres ni ningún otro error).
      await expect(
        Promise.all([
          inventoryService.applyConsumption(orderAId),
          inventoryService.applyConsumption(orderBId),
        ]),
      ).resolves.toBeDefined();

      // Los dos pedidos descontaron 1.000 cada uno de cada insumo (2.000 en total).
      expect(await stockDe(queso)).toBe((quesoAntes - 2).toFixed(3));
      expect(await stockDe(tomate)).toBe((tomateAntes - 2).toFixed(3));

      const movsA = await dataSource.query(
        `select id from stock_movements where order_id = $1`,
        [orderAId],
      );
      const movsB = await dataSource.query(
        `select id from stock_movements where order_id = $1`,
        [orderBId],
      );
      expect(movsA).toHaveLength(2);
      expect(movsB).toHaveLength(2);
    });

    it('stock insuficiente no impide aceptar: queda en negativo', async () => {
      await dataSource.query(
        `update ingredients set stock_quantity = '0.100' where id = $1`,
        [queso],
      );
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: napolitana, quantity: 1 },
      ]);
      await request(server)
        .post(`/admin/orders/${orderId}/accept`)
        .set(auth(staffToken))
        .expect(200);
      expect(await stockDe(queso)).toBe('-0.200');
    });

    it('un pedido sin consumo congelado se acepta sin tocar stock', async () => {
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: sinReceta, quantity: 1 },
      ]);
      await request(server)
        .post(`/admin/orders/${orderId}/accept`)
        .set(auth(staffToken))
        .expect(200);
      expect(
        await dataSource.query(
          `select id from stock_movements where order_id = $1`,
          [orderId],
        ),
      ).toEqual([]);
    });

    it('un fallo al descontar no rompe el accept', async () => {
      jest
        .spyOn(inventoryService, 'applyConsumption')
        .mockRejectedValueOnce(new Error('inventario roto'));
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: napolitana, quantity: 1 },
      ]);
      await request(server)
        .post(`/admin/orders/${orderId}/accept`)
        .set(auth(staffToken))
        .expect(200);
      const [o] = await dataSource.query(`select status from orders where id = $1`, [
        orderId,
      ]);
      expect(o.status).toBe('accepted');
    });

    it('rechazar un pedido no descuenta stock', async () => {
      const orderId = await pedidoPendiente([
        { sizeId: grande, productId: napolitana, quantity: 1 },
      ]);
      await rechazar(orderId);
      expect(await stockDe(queso)).toBe('10.000');
    });
  });
});

const randomSuffix = (): string => Math.random().toString(36).slice(2, 10);
