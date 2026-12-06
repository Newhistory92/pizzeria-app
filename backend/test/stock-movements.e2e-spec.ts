import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'net';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { IoAdapter } from '@nestjs/platform-socket.io';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { getRepositoryToken } from '@nestjs/typeorm';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StoreHoursService } from '../src/modules/store/store-hours.service';
import { StoreSettings } from '../src/modules/store/entities/store-settings.entity';
import { OrdersGateway } from '../src/modules/realtime/orders.gateway';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e, ver `orders-tracking.e2e-spec.ts`): este rango (lng [-68.950,-68.940],
 * lat [-31.950,-31.940]) no se superpone con ninguno de los usados por los
 * demás archivos e2e.
 */
const SQUARE_MOVEMENTS =
  'POLYGON((-68.950 -31.950, -68.950 -31.940, -68.940 -31.940, -68.940 -31.950, -68.950 -31.950))';
const TEST_POINT = { lat: -31.945, lng: -68.945 };

/**
 * Task 4 del plan de stock por receta: cuando `applyConsumption` (Task 3)
 * descuenta un insumo y éste CRUZA su mínimo (estaba por encima antes del
 * descuento, quedó por debajo o igual después), `InventoryService` avisa a
 * la sala `kitchen` vía `OrdersGateway.emitStockAlert`.
 *
 * Catálogo propio de este archivo: un tamaño (`grande`), una masa (`comun`),
 * un producto (`napolitana`) y un insumo (`queso`), con una receta fija de
 * 0.300 de queso por pizza — así los números de cada test (0.400 → 0.100,
 * 0.100 → -0.200, 10.000 → 9.700) son siempre el mismo descuento, sólo
 * cambia el stock de partida.
 */
describe('Alerta de stock mínimo al cruzar el mínimo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let baseUrl: string;
  let gateway: OrdersGateway;

  let customerId: string;
  let customerToken: string;
  let staffUserId: string;
  let staffToken: string;
  let staffEmail: string;
  let zoneId: string;
  let addressId: string;

  let categoryId: string;
  let grande: string;
  let comun: string;
  let napolitana: string;
  let queso: string;

  const createdOrderIds: string[] = [];
  const sockets: Socket[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const seedUser = async (
    email: string,
    googleId: string,
    role: UserRole = UserRole.CUSTOMER,
  ): Promise<string> => {
    const rows = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ($1, $2, $3, 'Test')
       returning id`,
      [role, email, googleId],
    );
    return rows[0].id;
  };

  const whitelistStaff = async (email: string): Promise<void> => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'staff', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [email],
    );
  };

  /** Crea el pedido vía API (una pizza napolitana grande) y lo deja registrado para el `afterEach`. */
  const pedidoPendiente = async (
    items: Array<{ sizeId: string; productId: string; quantity: number }>,
  ): Promise<string> => {
    const res = await request(server)
      .post('/orders')
      .set(auth(customerToken))
      .send({
        idempotencyKey: randomUUID(),
        addressId,
        paymentMethod: 'cash',
        items: items.map((item) => ({
          sizeId: item.sizeId,
          crustId: comun,
          quantity: item.quantity,
          halves: [{ productId: item.productId }],
        })),
      });
    expect(res.status).toBe(201);
    createdOrderIds.push(res.body.id);
    return res.body.id;
  };

  const aceptar = (orderId: string): Promise<request.Response> =>
    request(server)
      .post(`/admin/orders/${orderId}/accept`)
      .set(auth(staffToken))
      .expect(200);

  const stockDe = async (ingredientId: string): Promise<string> => {
    const [row] = await dataSource.query(
      `select stock_quantity from ingredients where id = $1`,
      [ingredientId],
    );
    return row.stock_quantity;
  };

  const connect = (token: string): Promise<Socket> => {
    const socket = io(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 2000,
    });
    sockets.push(socket);

    return new Promise((resolve, reject) => {
      let settled = false;
      socket.on('connect', () => {
        setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(socket);
          }
        }, 150);
      });
      socket.on('connect_error', (err: Error) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      socket.on('disconnect', (reason: string) => {
        if (!settled) {
          settled = true;
          reject(new Error(reason));
        }
      });
    });
  };

  interface Ack {
    ok: boolean;
  }

  const subscribeKitchen = (socket: Socket): Promise<Ack> =>
    new Promise((resolve) => {
      socket.emit('subscribe:kitchen', (ack: Ack) => resolve(ack));
    });

  const connectAndSubscribeKitchen = async (token: string): Promise<Socket> => {
    const socket = await connect(token);
    await subscribeKitchen(socket);
    return socket;
  };

  /** Espera `event` en `socket`, corriendo `trigger` DESPUÉS de registrar el listener. */
  const nextEvent = (
    socket: Socket,
    event: string,
    trigger: () => void,
    timeoutMs = 1500,
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        reject(new Error(`"${event}" nunca llegó`));
      }, timeoutMs);
      const onEvent = (data: unknown) => {
        clearTimeout(timer);
        resolve(data);
      };
      socket.once(event, onEvent);
      trigger();
    });

  /**
   * Corre `trigger` y espera hasta `timeoutMs` por `event` en `socket`.
   * Devuelve el payload recibido, o `null` si no llegó nada en ese margen —
   * usado para probar que la alerta NO se dispara.
   */
  const raceEvent = (
    socket: Socket,
    event: string,
    trigger: () => void,
    timeoutMs = 300,
  ): Promise<unknown | null> =>
    new Promise((resolve) => {
      const onEvent = (data: unknown) => {
        clearTimeout(timer);
        resolve(data);
      };
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        resolve(null);
      }, timeoutMs);
      socket.once(event, onEvent);
      trigger();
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
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    server = app.getHttpServer();

    await app.listen(0, '127.0.0.1');
    const serverAddress = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${serverAddress.port}`;

    gateway = moduleFixture.get(OrdersGateway);

    await dataSource.initialize();

    const s = Math.random().toString(36).slice(2, 10);

    const [category] = await dataSource.query(
      `insert into categories (name) values ($1) returning id`,
      [`Categoria movements ${s}`],
    );
    categoryId = category.id;

    const [size] = await dataSource.query(
      `insert into sizes (name) values ($1) returning id`,
      [`Grande movements ${s}`],
    );
    grande = size.id;

    const [crust] = await dataSource.query(
      `insert into crusts (name) values ($1) returning id`,
      [`Comun movements ${s}`],
    );
    comun = crust.id;
    await dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents) values ($1, $2, 0)`,
      [comun, grande],
    );

    const [product] = await dataSource.query(
      `insert into products (category_id, name, allows_halves, active, deleted_at)
       values ($1, $2, true, true, null)
       returning id`,
      [categoryId, `Napolitana movements ${s}`],
    );
    napolitana = product.id;
    await dataSource.query(
      `insert into product_sizes (product_id, size_id, base_price_cents, active)
       values ($1, $2, 500000, true)`,
      [napolitana, grande],
    );

    const [ingredient] = await dataSource.query(
      `insert into ingredients (name, unit, cost_per_unit_cents)
       values ($1, 'kg', 0)
       returning id`,
      [`Queso movements ${s}`],
    );
    queso = ingredient.id;
    // Receta fija: 0.300 de queso por pizza napolitana grande, sin fila de
    // `size_id` puntual ni otro insumo — así el descuento de cada test es
    // siempre el mismo (0.300), sólo cambia el stock de partida.
    await dataSource.query(
      `insert into product_ingredients (product_id, size_id, ingredient_id, quantity, removable)
       values ($1, null, $2, '0.300', false)`,
      [napolitana, queso],
    );

    customerId = await seedUser('cliente-movements@gmail.com', 'g-movements-1');
    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-movements@gmail.com');

    staffEmail = `staff-movements-${s}@pizzeria.com`;
    const [staff] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('staff', $1, $2, 'Staff Test')
       returning id`,
      [staffEmail, `g-movements-staff-${s}`],
    );
    staffUserId = staff.id;
    staffToken = signToken(staffUserId, UserRole.STAFF, staffEmail);
    await whitelistStaff(staffEmail);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro movements', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_MOVEMENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Movements 123', $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    jest.restoreAllMocks();

    if (createdOrderIds.length > 0) {
      // Mismo motivo que `stock-consumption.e2e-spec.ts`: `stock_movements`
      // y `payments` no tienen cascade contra `orders`.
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
    await dataSource.query(`delete from staff_allowed_emails where email = $1`, [
      staffEmail,
    ]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, staffUserId],
    ]);
    await dataSource.query(
      `delete from product_ingredients where product_id = $1`,
      [napolitana],
    );
    await dataSource.query(`delete from ingredients where id = $1`, [queso]);
    await dataSource.query(`delete from product_sizes where product_id = $1`, [
      napolitana,
    ]);
    await dataSource.query(`delete from crust_prices where crust_id = $1`, [
      comun,
    ]);
    await dataSource.query(`delete from products where id = $1`, [napolitana]);
    await dataSource.query(`delete from sizes where id = $1`, [grande]);
    await dataSource.query(`delete from crusts where id = $1`, [comun]);
    await dataSource.query(`delete from categories where id = $1`, [categoryId]);
    await dataSource.destroy();
    await app.close();
  });

  it('cruzar el mínimo alerta a la cocina', async () => {
    await dataSource.query(
      `update ingredients set stock_quantity = 0.400, min_stock = 0.200 where id = $1`,
      [queso],
    );
    const cocina = await connectAndSubscribeKitchen(staffToken);
    const orderId = await pedidoPendiente([
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    await expect(
      nextEvent(cocina, 'stock:low', () => {
        // Fire-and-forget real: `supertest`/`superagent` sólo dispara la
        // request cuando algo consume la promesa (`await`/`.then`/`.catch`)
        // — `void aceptar(orderId)` solo, sin eso, nunca la manda.
        void aceptar(orderId).catch(() => undefined);
      }),
    ).resolves.toMatchObject({
      ingredientId: queso,
      stockQuantity: '0.100',
      minStock: '0.200',
    });
  });

  // Review Focus 4
  it('un insumo que ya estaba por debajo del mínimo no vuelve a alertar', async () => {
    await dataSource.query(
      `update ingredients set stock_quantity = 0.100, min_stock = 0.200 where id = $1`,
      [queso],
    );
    const cocina = await connectAndSubscribeKitchen(staffToken);
    const orderId = await pedidoPendiente([
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(
      await raceEvent(cocina, 'stock:low', () => {
        void aceptar(orderId).catch(() => undefined);
      }),
    ).toBeNull();
  });

  it('un descuento que no llega al mínimo no alerta', async () => {
    await dataSource.query(
      `update ingredients set stock_quantity = 10.000, min_stock = 0.200 where id = $1`,
      [queso],
    );
    const cocina = await connectAndSubscribeKitchen(staffToken);
    const orderId = await pedidoPendiente([
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    expect(
      await raceEvent(cocina, 'stock:low', () => {
        void aceptar(orderId).catch(() => undefined);
      }),
    ).toBeNull();
  });

  it('un fallo al emitir la alerta no rompe el descuento', async () => {
    jest.spyOn(gateway, 'emitStockAlert').mockImplementation(() => {
      throw new Error('socket roto');
    });
    await dataSource.query(
      `update ingredients set stock_quantity = 0.400, min_stock = 0.200 where id = $1`,
      [queso],
    );
    const orderId = await pedidoPendiente([
      { sizeId: grande, productId: napolitana, quantity: 1 },
    ]);
    await aceptar(orderId);
    expect(await stockDe(queso)).toBe('0.100');
  });
});
