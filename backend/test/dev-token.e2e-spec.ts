import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import jwt from 'jsonwebtoken';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { loadEnv } from '../src/config/env';
import { issueDevToken } from '../src/scripts/dev-token';

/**
 * Nombrado `.e2e-spec.ts` (no `.spec.ts` como sugiere el brief) a propósito:
 * el `testRegex` de `package.json` sólo reconoce `*.e2e-spec.ts` — un
 * `*.spec.ts` ni se ejecuta ni se reporta como fallo, así que con ese nombre
 * nunca se habría visto el RED esperado en el Step 2 del plan.
 */
describe('Script de token de desarrollo (e2e)', () => {
  let app: NestFastifyApplication;

  const CLIENTE_EMAIL = 'cliente.prueba@example.com';
  const ADMIN_WHITELIST_EMAIL = 'admin.lista.blanca@example.com';

  const decode = (token: string): jwt.JwtPayload =>
    jwt.verify(token, loadEnv().JWT_SECRET) as jwt.JwtPayload;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await dataSource.initialize();
  });

  afterEach(async () => {
    // Limpia lo que insertan estos tests para que la suite se pueda correr
    // repetidamente contra la misma base (mismo patrón que auth-customer.e2e-spec.ts).
    await dataSource.query(`delete from users where email in ($1, $2)`, [
      CLIENTE_EMAIL,
      ADMIN_WHITELIST_EMAIL,
    ]);
    await dataSource.query(`delete from staff_allowed_emails where email = $1`, [
      ADMIN_WHITELIST_EMAIL,
    ]);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('emite un token que GET /auth/me acepta, con rol customer', async () => {
    const token = await issueDevToken(CLIENTE_EMAIL);

    const res = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ email: CLIENTE_EMAIL, role: 'customer' });
  });

  it('no le da rol de personal a un email de la lista blanca', async () => {
    await dataSource.query(
      `insert into staff_allowed_emails (email, role, active, invited_by)
       values ($1, 'admin', true, 'test')`,
      [ADMIN_WHITELIST_EMAIL],
    );

    const token = await issueDevToken(ADMIN_WHITELIST_EMAIL);

    expect(decode(token).role).toBe('customer');
  });
});
