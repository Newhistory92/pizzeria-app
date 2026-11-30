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

const TOKEN_A = 'ExponentPushToken[device-tokens-a]';

describe('Registro del token de push del dispositivo (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let customerId: string;
  let otroClienteId: string;
  let customerToken: string;
  let otroClienteToken: string;

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  /** Firma un JWT como `AuthService.issueAccessToken`, con `sub` = id real de `users`. */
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

  /** Registra el token con la plataforma Android y exige 201. */
  const registrar = (token: string, expoPushToken: string): Promise<request.Response> =>
    request(server)
      .post('/device-tokens')
      .set(auth(token))
      .send({ expoPushToken, platform: 'android' })
      .expect(201);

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

    customerId = await seedUser('cliente-push@gmail.com', 'g-push-1');
    otroClienteId = await seedUser('otro-cliente-push@gmail.com', 'g-push-2');

    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      'cliente-push@gmail.com',
    );
    otroClienteToken = signToken(
      otroClienteId,
      UserRole.CUSTOMER,
      'otro-cliente-push@gmail.com',
    );
  });

  afterEach(async () => {
    await dataSource.query(`delete from device_tokens where expo_push_token = $1`, [
      TOKEN_A,
    ]);
  });

  afterAll(async () => {
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, otroClienteId],
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('registra el token de un cliente', async () => {
    const res = await request(server).post('/device-tokens').set(auth(customerToken))
      .send({ expoPushToken: TOKEN_A, platform: 'android' });
    expect(res.status).toBe(201);
    const [row] = await dataSource.query(
      `select user_id, platform, active from device_tokens where expo_push_token = $1`, [TOKEN_A]);
    expect(row).toMatchObject({ user_id: customerId, platform: 'android', active: true });
  });

  it('registrar dos veces el mismo token no duplica la fila', async () => {
    await registrar(customerToken, TOKEN_A);
    await registrar(customerToken, TOKEN_A);
    const rows = await dataSource.query(
      `select id from device_tokens where expo_push_token = $1`, [TOKEN_A]);
    expect(rows).toHaveLength(1);
  });

  it('un token dado de baja vuelve a quedar activo al re-registrarse', async () => {
    await registrar(customerToken, TOKEN_A);
    await dataSource.query(
      `update device_tokens set active = false where expo_push_token = $1`, [TOKEN_A]);
    await registrar(customerToken, TOKEN_A);
    const [row] = await dataSource.query(
      `select active from device_tokens where expo_push_token = $1`, [TOKEN_A]);
    expect(row.active).toBe(true);
  });

  it('el mismo teléfono con otra cuenta reapunta el token al usuario nuevo', async () => {
    await registrar(customerToken, TOKEN_A);
    await registrar(otroClienteToken, TOKEN_A);
    const rows = await dataSource.query(
      `select user_id from device_tokens where expo_push_token = $1`, [TOKEN_A]);
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(otroClienteId);
  });

  it.each([
    ['vacío', ''],
    ['sin el prefijo de Expo', 'abc123'],
    ['sin cerrar el corchete', 'ExponentPushToken[abc'],
  ])('rechaza un token %s', async (_caso, token) => {
    await request(server).post('/device-tokens').set(auth(customerToken))
      .send({ expoPushToken: token, platform: 'ios' }).expect(400);
  });

  it('rechaza una plataforma que no existe', async () => {
    await request(server).post('/device-tokens').set(auth(customerToken))
      .send({ expoPushToken: TOKEN_A, platform: 'windows-phone' }).expect(400);
  });

  it('sin token de acceso es 401', async () => {
    await request(server).post('/device-tokens').send({}).expect(401);
  });

  // Final review, Minor (bundled): un `POST /device-tokens` SIN body (no
  // `{}`, directamente sin body) tiraba `TypeError` al leer
  // `body.expoPushToken` antes de llegar a `assertExpoPushToken`, lo que
  // Nest responde como 500 en vez del 400 que ya existe para un token
  // inválido — mismo síntoma que un token vacío, pero por una ruta de
  // código distinta (nunca llega a validar nada).
  it('sin body es 400, no 500', async () => {
    await request(server).post('/device-tokens').set(auth(customerToken)).expect(400);
  });
});
