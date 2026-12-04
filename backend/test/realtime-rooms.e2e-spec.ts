import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'net';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { IoAdapter } from '@nestjs/platform-socket.io';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { OrderStatus, PaymentMethod } from '../src/modules/orders/entities/order.entity';
import { OrdersGateway } from '../src/modules/realtime/orders.gateway';
import { StaffWhitelistService } from '../src/modules/auth/staff-whitelist.service';

/**
 * Cuadrado propio de este archivo (mismo motivo que el resto de los specs
 * e2e, ver `orders-tracking.e2e-spec.ts`): este rango (lng [-68.900,-68.890],
 * lat [-31.900,-31.890]) no se superpone con ninguno de los usados por los
 * demás archivos e2e ni por `dev-seed.ts`.
 *
 * Igual que `orders-expiry.e2e-spec.ts`, el pedido se inserta directo por SQL
 * con sólo las columnas que `orders` exige — lo que se prueba acá es la
 * autorización de las salas (Task 2), no la creación del pedido
 * (`orders-create.e2e-spec.ts`).
 */
const SQUARE_ROOMS =
  'POLYGON((-68.900 -31.900, -68.900 -31.890, -68.890 -31.890, -68.890 -31.900, -68.900 -31.900))';
const TEST_POINT = { lat: -31.895, lng: -68.895 };

describe('Salas de pedido y cocina del gateway (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let baseUrl: string;
  let gateway: OrdersGateway;
  let whitelist: StaffWhitelistService;

  const staffEmail = 'cocina-rooms@pizzeria.com';
  const adminEmail = 'admin-rooms@pizzeria.com';
  const riderEmail = 'rider-rooms@pizzeria.com';
  const otroRiderEmail = 'otro-rider-rooms@pizzeria.com';
  // Final review, finding 1: a diferencia de `adminToken`/`staffToken`
  // (`sub` inventado, nunca usado por los tests existentes, que sólo
  // suscriben sockets), el test de reasignación de abajo llama a
  // `POST /admin/orders/:id/accept`, que escribe
  // `order_status_history.changed_by_user_id` (columna `uuid`) con
  // `request.user.sub` — necesita un `sub` que sea un UUID real de
  // `users`, no un string inventado.
  const adminRealEmail = 'admin-real-rooms@pizzeria.com';

  let customerId: string;
  let otroClienteId: string;
  let riderId: string;
  let otroRiderId: string;
  let adminRealId: string;

  let customerToken: string;
  let otroClienteToken: string;
  let staffToken: string;
  let adminToken: string;
  let adminRealToken: string;
  let riderToken: string;
  let otroRiderToken: string;

  let zoneId: string;
  let addressId: string;
  let orderId: string;
  let pedidoAsignado: string;

  const createdOrderIds: string[] = [];
  const createdAddressIds: string[] = [];
  const createdUserIds: string[] = [];

  const sockets: Socket[] = [];

  /** Firma un JWT exactamente como `AuthService.issueAccessToken`. */
  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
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
    createdUserIds.push(rows[0].id);
    return rows[0].id;
  };

  /**
   * Inserta un pedido mínimo (sólo las columnas `not null` de `orders`)
   * directo por SQL: lo único que la autorización de `subscribe:order`
   * necesita leer es `user_id`.
   */
  const seedOrder = async (userId: string, idempotencyKey: string): Promise<string> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_lat, address_lng,
         delivery_zone_id, eta_min_minutes, eta_max_minutes, status,
         subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       returning id`,
      [
        userId,
        addressId,
        'Av. Siempreviva 742',
        TEST_POINT.lat,
        TEST_POINT.lng,
        zoneId,
        30,
        45,
        OrderStatus.PENDING_ACCEPTANCE,
        720000,
        150000,
        0,
        870000,
        PaymentMethod.CASH,
        idempotencyKey,
      ],
    );
    createdOrderIds.push(order.id);
    return order.id;
  };

  /**
   * Conecta un socket.io-client contra el server real. Acá se asume un
   * token válido (ya cubierto por Task 1), pero igual hay que esperar un
   * margen corto tras el `connect` antes de dar la conexión por lista: como
   * explica el comentario de `realtime-connection.e2e-spec.ts`,
   * `handleConnection` es async (su camino de personal hace una consulta
   * real a la lista blanca) y Socket.IO ya le manda el ack del handshake al
   * cliente antes de que termine de correr. Sin este margen, un
   * `subscribe:order`/`subscribe:kitchen` disparado apenas conecta un socket
   * de personal podría llegar antes de que `socket.data.user` esté puesto,
   * y los tests de autorización de este archivo (que no son los que prueban
   * esa carrera — eso ya lo cubre `realtime-connection.e2e-spec.ts` del lado
   * de la conexión, y el chequeo defensivo del lado del handler) verían un
   * falso `{ ok: false }`.
   */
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

  const subscribeOrder = (socket: Socket, orderIdToJoin: string): Promise<Ack> =>
    new Promise((resolve) => {
      socket.emit('subscribe:order', { orderId: orderIdToJoin }, (ack: Ack) => resolve(ack));
    });

  const subscribeKitchen = (socket: Socket): Promise<Ack> =>
    new Promise((resolve) => {
      socket.emit('subscribe:kitchen', (ack: Ack) => resolve(ack));
    });

  /**
   * Corre `trigger` y espera hasta `timeoutMs` por `event` en `socket`.
   * Devuelve el payload recibido, o `null` si no llegó nada en ese margen —
   * usado para probar que un socket que NO está en una sala no recibe lo que
   * se emite a esa sala.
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

  const waitFor = async (assertion: () => void, timeoutMs = 2000): Promise<void> => {
    const start = Date.now();
    for (;;) {
      try {
        assertion();
        return;
      } catch (error) {
        if (Date.now() - start >= timeoutMs) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
  };

  beforeAll(async () => {
    env = loadEnv();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
    server = app.getHttpServer();

    gateway = moduleFixture.get(OrdersGateway);
    whitelist = moduleFixture.get(StaffWhitelistService);

    await dataSource.initialize();

    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active) values
         ($1, 'staff', true),
         ($2, 'admin', true),
         ($3, 'rider', true),
         ($4, 'rider', true),
         ($5, 'admin', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [staffEmail, adminEmail, riderEmail, otroRiderEmail, adminRealEmail],
    );

    customerId = await seedUser('cliente-rooms@gmail.com', 'g-rooms-1');
    otroClienteId = await seedUser('otro-rooms@gmail.com', 'g-rooms-2');
    adminRealId = await seedUser(adminRealEmail, 'g-rooms-admin-real', UserRole.ADMIN);
    // El repartidor necesita, además del token, una fila real en `users`
    // (a diferencia de `staffToken`/`adminToken`, que usan un `sub`
    // inventado): `orders.rider_id` tiene FK contra `users.id`, así que
    // asignarle un pedido (más abajo) exige que ese id exista de verdad.
    riderId = await seedUser(riderEmail, 'g-rooms-rider', UserRole.RIDER);
    otroRiderId = await seedUser(otroRiderEmail, 'g-rooms-otro-rider', UserRole.RIDER);
    // Final review, finding 1: el test de reasignación de abajo llama al
    // endpoint real de `POST /admin/orders/:id/assign-rider`, y
    // `OrdersService.assignRider` exige que el NUEVO `riderUserId` tenga
    // fila en `riders` (no cualquier `user_id` sirve). `riderId` no la
    // necesita: a ÉL nunca se lo asigna por ese endpoint en este archivo
    // (su pedido se asigna directo por SQL, como `pedidoAsignado` abajo).
    await dataSource.query(
      `insert into riders (user_id, vehicle_type, available) values ($1, 'moto', true)`,
      [otroRiderId],
    );

    customerToken = signToken(customerId, UserRole.CUSTOMER, 'cliente-rooms@gmail.com');
    otroClienteToken = signToken(otroClienteId, UserRole.CUSTOMER, 'otro-rooms@gmail.com');
    staffToken = signToken('staff-rooms-sub', UserRole.STAFF, staffEmail);
    adminToken = signToken('admin-rooms-sub', UserRole.ADMIN, adminEmail);
    adminRealToken = signToken(adminRealId, UserRole.ADMIN, adminRealEmail);
    riderToken = signToken(riderId, UserRole.RIDER, riderEmail);
    otroRiderToken = signToken(otroRiderId, UserRole.RIDER, otroRiderEmail);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro rooms', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_ROOMS],
    );
    zoneId = zone.id;

    const [addressRow] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, reference_note, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Siempreviva 742', null, $4)
       returning id`,
      [customerId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = addressRow.id;
    createdAddressIds.push(addressId);

    orderId = await seedOrder(customerId, 'rooms-k-1');

    // Pedido asignado a `riderId` (el repartidor "dueño" de los tests de
    // abajo) — `orderId`, arriba, nunca tiene `rider_id` seteado, porque los
    // demás tests de este archivo (dueño, otro cliente, staff, uuid mal
    // formado) ya lo usan sin esperar ese estado.
    pedidoAsignado = await seedOrder(customerId, 'rooms-k-rider');
    await dataSource.query(`update orders set rider_id = $1 where id = $2`, [
      riderId,
      pedidoAsignado,
    ]);
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    // Margen corto para que el server termine de sacar cada socket de
    // `server.sockets.sockets` antes del próximo test: `disconnectRevokedStaff`
    // cuenta sockets conectados por email, y uno del test anterior que
    // todavía no se removió del lado server inflaría ese conteo.
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  afterAll(async () => {
    // `deliveries.order_id` tiene FK `ON DELETE NO ACTION` contra `orders`
    // (mismo motivo que `rider-orders.e2e-spec.ts`): el test de
    // reasignación de abajo llama al `assign-rider` real, que hace upsert
    // en `deliveries` — hay que borrar esto antes de `orders` o el delete
    // de abajo rompe por la FK.
    await dataSource.query(`delete from deliveries where order_id = any($1)`, [
      createdOrderIds,
    ]);
    await dataSource.query(`delete from orders where id = any($1)`, [createdOrderIds]);
    await dataSource.query(`delete from addresses where id = any($1)`, [createdAddressIds]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from staff_allowed_emails where email = any($1)`, [
      [staffEmail, adminEmail, riderEmail, otroRiderEmail, adminRealEmail],
    ]);
    // Antes de borrar `users`: `riders.user_id` tiene FK contra `users.id`.
    await dataSource.query(`delete from riders where user_id = $1`, [otroRiderId]);
    await dataSource.query(`delete from users where id = any($1)`, [createdUserIds]);
    await dataSource.destroy();
    await app.close();
  });

  it('el dueño se une a la sala de su pedido', async () => {
    const socket = await connect(customerToken);
    await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: true });
  });

  it('otro cliente no se une a la sala de un pedido ajeno', async () => {
    const socket = await connect(otroClienteToken);
    await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: false });

    // y no recibe nada de ese pedido
    const emitirCambioDeEstado = () =>
      gateway.server.to(`order:${orderId}`).emit('order:status', { status: 'accepted' });
    const recibido = await raceEvent(socket, 'order:status', emitirCambioDeEstado);
    expect(recibido).toBeNull();
  });

  it('staff se une a la sala de cualquier pedido', async () => {
    const socket = await connect(staffToken);
    await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: true });
  });

  it('el repartidor asignado entra a la sala de su pedido', async () => {
    const socket = await connect(riderToken);
    await expect(subscribeOrder(socket, pedidoAsignado)).resolves.toMatchObject({ ok: true });
  });

  // Review Focus 4
  it('un repartidor no entra a la sala de un pedido ajeno y no recibe sus eventos', async () => {
    const socket = await connect(otroRiderToken);
    await expect(subscribeOrder(socket, pedidoAsignado)).resolves.toMatchObject({ ok: false });

    // y no recibe nada de ese pedido
    const emitirCambioDeEstado = () =>
      gateway.server.to(`order:${pedidoAsignado}`).emit('order:status', { status: 'accepted' });
    const recibido = await raceEvent(socket, 'order:status', emitirCambioDeEstado);
    expect(recibido).toBeNull();
  });

  /**
   * Final review, Important (finding 1, el arreglo principal de esta
   * ronda): reasignar el pedido a OTRO repartidor tiene que sacar al
   * repartidor anterior de `order:<id>` — si no, se queda escuchando
   * `order:status` de un pedido que ya no es suyo (incluida la dirección
   * del cliente) para siempre, aunque `assertRiderAssigned` ya lo
   * rechazaría por HTTP en ese mismo instante. Pedido propio (self
   * contained, no reusa `pedidoAsignado`: ese ya lo usan los dos tests de
   * arriba, y reasignarlo acá rompería su estado para cualquier test que
   * corra después).
   *
   * Mismo patrón `raceEvent`-antes-de-disparar que "un repartidor no
   * entra..." arriba: el listener de A se registra ANTES de reasignar +
   * aceptar, no después — si se registrara después, una entrega
   * perfectamente síncrona del evento podría pasar desapercibida.
   */
  it('reasignar el pedido saca al repartidor anterior de la sala de ese pedido', async () => {
    const pedidoReasignado = await seedOrder(customerId, 'rooms-k-reasignado');
    await dataSource.query(`update orders set rider_id = $1 where id = $2`, [
      riderId,
      pedidoReasignado,
    ]);

    const socketA = await connect(riderToken);
    await expect(subscribeOrder(socketA, pedidoReasignado)).resolves.toMatchObject({
      ok: true,
    });

    // `raceEvent` llama a `trigger()` de forma sincrónica y no espera su
    // promesa: si no se captura acá, un 4xx/5xx de cualquiera de los dos
    // requests (p. ej. el token admin equivocado del fix round anterior)
    // deja a `recibidoPorA` en null igual, pero por una razón distinta de
    // la que el test afirma. Se guarda el resultado afuera y se confirma
    // después de la carrera, no durante.
    let resultado: { assignStatus: number; acceptStatus: number } | undefined;
    const reasignarYAceptar = (): void => {
      void (async () => {
        const assignRes = await request(server)
          .post(`/admin/orders/${pedidoReasignado}/assign-rider`)
          .set(auth(adminRealToken))
          .send({ riderUserId: otroRiderId });
        const acceptRes = await request(server)
          .post(`/admin/orders/${pedidoReasignado}/accept`)
          .set(auth(adminRealToken));
        resultado = { assignStatus: assignRes.status, acceptStatus: acceptRes.status };
      })();
    };

    const recibidoPorA = await raceEvent(socketA, 'order:status', reasignarYAceptar);
    expect(recibidoPorA).toBeNull();

    await waitFor(() => {
      expect(resultado).toBeDefined();
      expect(resultado?.assignStatus).toBe(200);
      expect(resultado?.acceptStatus).toBe(200);
    });
  });

  it('un pedido que no existe no abre sala', async () => {
    const socket = await connect(customerToken);
    await expect(subscribeOrder(socket, randomUUID())).resolves.toMatchObject({ ok: false });
  });

  // Fix round 1, Important 2: un `orderId` que no tiene forma de UUID hacía
  // que la consulta a `orders` tirara `invalid input syntax for type uuid` —
  // una excepción que el `WsProxy` de NestJS nunca convierte en el ack que
  // el cliente espera, así que `subscribe:order` se quedaba colgado para
  // siempre. `Promise.race` contra un timeout propio (separado del timeout
  // default de Jest) deja ese síntoma inconfundible si la regresión vuelve:
  // el `race` rechaza con "el ack nunca llegó" en vez de que el test entero
  // tarde el timeout default de Jest en fallar.
  it('un orderId mal formado responde ok:false en vez de colgar el ack', async () => {
    const socket = await connect(customerToken);
    const ackOrTimeout = Promise.race([
      subscribeOrder(socket, 'not-a-uuid'),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('el ack nunca llegó')), 1000),
      ),
    ]);
    await expect(ackOrTimeout).resolves.toMatchObject({ ok: false });
  });

  // Final review, Minor (bundled): mismo síntoma que el `orderId` mal
  // formado de arriba, pero para un `subscribe:order` SIN body en absoluto
  // (o `{}`) — el único caso que ese fix no cubría, porque leer
  // `body.orderId` sobre un `body` indefinido tira `TypeError` ANTES de
  // llegar a `UUID_PATTERN.test`. Mismo `Promise.race` contra un timeout
  // propio para que, si la regresión vuelve, el síntoma sea inconfundible
  // ("el ack nunca llegó") en vez de el timeout default de Jest.
  it('subscribe:order sin body responde ok:false en vez de colgar el ack', async () => {
    const socket = await connect(customerToken);
    const emitSinBody = (): Promise<Ack> =>
      new Promise((resolve) => {
        socket.emit('subscribe:order', (ack: Ack) => resolve(ack));
      });
    const ackOrTimeout = Promise.race([
      emitSinBody(),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('el ack nunca llegó')), 1000),
      ),
    ]);
    await expect(ackOrTimeout).resolves.toMatchObject({ ok: false });
  });

  it('subscribe:order con body {} responde ok:false en vez de colgar el ack', async () => {
    const socket = await connect(customerToken);
    const ackOrTimeout = Promise.race([
      new Promise<Ack>((resolve) => {
        socket.emit('subscribe:order', {}, (ack: Ack) => resolve(ack));
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('el ack nunca llegó')), 1000),
      ),
    ]);
    await expect(ackOrTimeout).resolves.toMatchObject({ ok: false });
  });

  it.each([
    ['admin', () => adminToken, true],
    ['staff', () => staffToken, true],
    ['customer', () => customerToken, false],
    ['rider', () => riderToken, false],
  ])('kitchen: %s → %s', async (_rol, token, esperado) => {
    const socket = await connect(token());
    await expect(subscribeKitchen(socket)).resolves.toMatchObject({ ok: esperado });
  });

  // Review Focus 5
  it('un staff dado de baja con el socket abierto es desconectado', async () => {
    const socket = await connect(staffToken);
    await subscribeKitchen(socket);
    await dataSource.query(
      `update staff_allowed_emails set active = false where email = $1`,
      [staffEmail],
    );
    try {
      expect(await gateway.disconnectRevokedStaff()).toBe(1);
      await waitFor(() => expect(socket.connected).toBe(false));
    } finally {
      await dataSource.query(
        `update staff_allowed_emails set active = true where email = $1`,
        [staffEmail],
      );
    }
  });

  it('no desconecta a los clientes ni al personal vigente', async () => {
    const cliente = await connect(customerToken);
    const staff = await connect(staffToken);
    expect(await gateway.disconnectRevokedStaff()).toBe(0);
    expect(cliente.connected).toBe(true);
    expect(staff.connected).toBe(true);
  });

  // Fix round 1, Important 1: si `resolveRole` tira para UN socket (p. ej. un
  // hiccup transitorio de la base), el sweep tiene que seguir evaluando a los
  // demás en vez de abortar entero — mismo criterio que
  // `expireStalePendingPayments`. Dos sockets de personal distintos: uno cuyo
  // `resolveRole` tira, y otro cuyo `resolveRole` resuelve `null` (una baja
  // real) — si el primero abortara el sweep, el segundo nunca se
  // desconectaría.
  it('un fallo de resolveRole en un socket no aborta el sweep de los demás', async () => {
    const staffFallaEmail = 'staff-falla-rooms@pizzeria.com';
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active) values ($1, 'staff', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [staffFallaEmail],
    );
    const staffFallaToken = signToken('staff-falla-rooms-sub', UserRole.STAFF, staffFallaEmail);

    const socketFalla = await connect(staffFallaToken);
    const socketRevocado = await connect(staffToken);

    const spy = jest
      .spyOn(whitelist, 'resolveRole')
      .mockImplementation(async (email: string) => {
        if (email === staffFallaEmail) {
          throw new Error('hiccup transitorio simulado');
        }
        if (email === staffEmail) {
          return null; // simula que ESTE email perdió el acceso de verdad
        }
        return UserRole.STAFF;
      });

    try {
      const disconnected = await gateway.disconnectRevokedStaff();
      // Sólo el socket cuyo `resolveRole` resolvió `null` se cuenta y se
      // desconecta; el que tiró error no se cuenta (no se pudo revalidar),
      // pero tampoco frena la revisión del otro.
      expect(disconnected).toBe(1);
      await waitFor(() => expect(socketRevocado.connected).toBe(false));
      expect(socketFalla.connected).toBe(true);
    } finally {
      spy.mockRestore();
      await dataSource.query(`delete from staff_allowed_emails where email = $1`, [
        staffFallaEmail,
      ]);
    }
  });
});
