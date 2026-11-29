import 'dotenv/config';
import { AddressInfo } from 'net';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { IoAdapter } from '@nestjs/platform-socket.io';
import jwt from 'jsonwebtoken';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { UserRole } from '../src/modules/auth/entities/user.entity';
import { StaffWhitelistService } from '../src/modules/auth/staff-whitelist.service';

/**
 * Cuadrado propio de este archivo: no se superpone con los emails/ids usados
 * por otros specs (ver el mismo comentario en `orders-tracking.e2e-spec.ts`).
 */
describe('Gateway de Socket.IO autenticado (e2e)', () => {
  let app: NestFastifyApplication;
  let env: ReturnType<typeof loadEnv>;
  let baseUrl: string;
  let whitelist: StaffWhitelistService;

  const staffEmail = 'cocina-realtime@pizzeria.com';
  let customerToken: string;
  let staffToken: string;

  const sockets: Socket[] = [];

  /** Firma un JWT exactamente como `AuthService.issueAccessToken`. */
  const signToken = (userId: string, role: UserRole, email: string): string =>
    jwt.sign({ sub: userId, email, role }, env.JWT_SECRET, {
      expiresIn: '1h',
    });

  /**
   * Intenta conectar un socket.io-client contra el server real levantado por
   * `app.listen(0)`. `OrdersGateway.handleConnection` es async: socket.io ya
   * le manda el paquete CONNECT al cliente (y el cliente ya emite su propio
   * evento `connect`) antes de que termine de correr — si `handleConnection`
   * decide rechazar la conexión, el socket se desconecta recién un instante
   * después. Por eso, tras el `connect`, se espera un margen corto a que no
   * llegue un `disconnect` inmediato antes de considerar la conexión
   * establecida; si llega un `connect_error` o un `disconnect` en ese margen,
   * se rechaza.
   */
  const connect = (token: string | undefined): Promise<Socket> => {
    const socket = io(baseUrl, {
      auth: token === undefined ? {} : { token },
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

    // `socket.io-client` necesita un puerto TCP real (a diferencia del resto
    // de la suite, que habla con el handle en memoria vía supertest), así
    // que acá sí hace falta un listen real con puerto efímero (0).
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;

    whitelist = moduleFixture.get(StaffWhitelistService);

    await dataSource.initialize();

    customerToken = signToken('realtime-customer-id', UserRole.CUSTOMER, 'cliente-realtime@gmail.com');

    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active)
       values ($1, 'staff', true)
       on conflict (email) do update set role = excluded.role, active = true`,
      [staffEmail],
    );
    staffToken = signToken('realtime-staff-id', UserRole.STAFF, staffEmail);
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await dataSource.query(
      `delete from staff_allowed_emails where email ilike $1`,
      [staffEmail],
    );
    await dataSource.destroy();
    await app.close();
  });

  it('un cliente con un JWT válido se conecta', async () => {
    const socket = await connect(customerToken);
    expect(socket.connected).toBe(true);
  });

  it('sin token no se conecta', async () => {
    await expect(connect(undefined)).rejects.toThrow();
  });

  it('con un token que no verifica no se conecta', async () => {
    await expect(connect('no-es-un-jwt')).rejects.toThrow();
  });

  it('un token firmado con otro secreto no se conecta', async () => {
    const ajeno = jwt.sign(
      { sub: 'x', email: 'x@x.com', role: 'customer' },
      'otro-secreto',
    );
    await expect(connect(ajeno)).rejects.toThrow();
  });

  // Mismo criterio que RolesGuard: un rol que no es customer revalida la
  // lista blanca, y una baja pierde el acceso en el acto.
  it('un staff dado de baja no se conecta aunque su JWT siga vigente', async () => {
    await dataSource.query(
      `update staff_allowed_emails set active = false where email = $1`,
      [staffEmail],
    );
    await expect(connect(staffToken)).rejects.toThrow();
  });

  it('un customer no paga la consulta extra a la lista blanca', async () => {
    const spy = jest.spyOn(whitelist, 'resolveRole');
    const socket = await connect(customerToken);
    expect(socket.connected).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  // Reviewer finding: si `resolveRole` tira (p. ej. se cae la conexión a la
  // base) en vez de resolver con `null`, `handleConnection` tiene que
  // desconectar el socket igual que en los demás caminos de fallo, nunca
  // dejar una promesa rechazada sin manejar ni el socket conectado.
  it('si la consulta a la lista blanca tira, el socket se desconecta igual', async () => {
    jest
      .spyOn(whitelist, 'resolveRole')
      .mockRejectedValueOnce(new Error('se cayó la conexión a la base'));
    await expect(connect(staffToken)).rejects.toThrow();
  });
});
