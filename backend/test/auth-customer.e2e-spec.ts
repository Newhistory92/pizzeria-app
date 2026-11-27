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
import { GOOGLE_OAUTH_CLIENT } from '../src/modules/auth/auth.service';
import { loadEnv } from '../src/config/env';

/** Forma mínima de lo que `OAuth2Client.verifyIdToken` resuelve en producción. */
interface FakeGooglePayload {
  email: string;
  sub: string;
  name: string;
}

describe('Login de cliente con Google (e2e)', () => {
  let app: NestFastifyApplication;
  let verifyIdToken: jest.Mock;

  const mockGoogleVerify = (payload: FakeGooglePayload): void => {
    verifyIdToken.mockResolvedValue({
      getPayload: () => payload,
    });
  };

  const mockGoogleVerifyRejects = (): void => {
    verifyIdToken.mockRejectedValue(new Error('Token signature invalid'));
  };

  const decode = (token: string): jwt.JwtPayload =>
    jwt.verify(token, loadEnv().JWT_SECRET) as jwt.JwtPayload;

  beforeAll(async () => {
    verifyIdToken = jest.fn();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GOOGLE_OAUTH_CLIENT)
      .useValue({ verifyIdToken })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await dataSource.initialize();
  });

  afterEach(async () => {
    verifyIdToken.mockReset();
    // Limpia lo que insertan estos tests para que la suite se pueda correr
    // repetidamente contra la misma base.
    await dataSource.query(
      `delete from users where google_id in ('g-1', 'g-2')`,
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('un cliente nuevo se crea al primer login y recibe un JWT', async () => {
    mockGoogleVerify({ email: 'ana@gmail.com', sub: 'g-1', name: 'Ana' });
    const res = await request(app.getHttpServer()).post('/auth/google').send({ idToken: 'x' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: 'ana@gmail.com', role: 'customer' });
    expect(decode(res.body.accessToken)).toMatchObject({ role: 'customer' });
  });

  it('el segundo login del mismo email no duplica el usuario', async () => {
    mockGoogleVerify({ email: 'ana@gmail.com', sub: 'g-1', name: 'Ana' });
    await request(app.getHttpServer()).post('/auth/google').send({ idToken: 'x' });
    await request(app.getHttpServer()).post('/auth/google').send({ idToken: 'x' });
    const rows = await dataSource.query(
      `select * from users where google_id = 'g-1'`,
    );
    expect(rows).toHaveLength(1);
  });

  it('rechaza un idToken que Google no valida', async () => {
    mockGoogleVerifyRejects();
    const res = await request(app.getHttpServer()).post('/auth/google').send({ idToken: 'bad' });
    expect(res.status).toBe(401);
  });
});
