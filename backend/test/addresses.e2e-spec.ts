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

/**
 * Mismo cuadrado de referencia que `zones.e2e-spec.ts`: cubre el punto de
 * prueba lat=-31.537, lng=-68.536 que usa el brief de esta tarea.
 */
const SQUARE_A =
  'POLYGON((-68.540 -31.540, -68.540 -31.530, -68.530 -31.530, -68.530 -31.540, -68.540 -31.540))';

interface AddressDto {
  id: string;
  label: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  referenceNote: string | null;
  deliveryZoneId: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}

describe('Direcciones del cliente (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;

  let zoneId: string;
  let customerId: string;
  let otroUsuarioId: string;
  let customerToken: string;

  /** Direcciones creadas por los tests, borradas scoped por id en `afterEach`. */
  const createdAddressIds: string[] = [];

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

  /** Inserta una dirección directo por SQL, para simular la de otro usuario. */
  const seedAddressFor = async (userId: string): Promise<string> => {
    const rows = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Otra', -31.537, -68.536, 'Otra dirección', $2)
       returning id`,
      [userId, zoneId],
    );
    createdAddressIds.push(rows[0].id);
    return rows[0].id;
  };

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

    const zoneRows = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro direcciones', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_A],
    );
    zoneId = zoneRows[0].id;

    customerId = await seedUser('cliente-direcciones@gmail.com', 'g-direcciones-1');
    otroUsuarioId = await seedUser('otro-direcciones@gmail.com', 'g-direcciones-2');

    customerToken = signToken(
      customerId,
      UserRole.CUSTOMER,
      'cliente-direcciones@gmail.com',
    );
  });

  afterEach(async () => {
    if (createdAddressIds.length > 0) {
      await dataSource.query(`delete from addresses where id = any($1)`, [
        createdAddressIds,
      ]);
      createdAddressIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, otroUsuarioId],
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('guarda una dirección con la zona resuelta y su envío', async () => {
    const res = await request(server)
      .post('/addresses')
      .set(auth(customerToken))
      .send({
        label: 'Casa',
        lat: -31.537,
        lng: -68.536,
        formattedAddress: 'Av. Libertador 1234',
        referenceNote: 'Portón verde',
      });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      deliveryZoneId: zoneId,
      deliveryFeeCents: 150000,
      etaMinMinutes: 30,
      etaMaxMinutes: 45,
    });
    createdAddressIds.push(res.body.id);
  });

  it('una dirección fuera de toda zona no se puede guardar', async () => {
    const res = await request(server)
      .post('/addresses')
      .set(auth(customerToken))
      .send({ label: 'Lejos', lat: 0, lng: 0, formattedAddress: 'Nada' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/área de reparto/i);
  });

  it('GET /addresses sólo devuelve las direcciones del usuario del token', async () => {
    await seedAddressFor(otroUsuarioId);

    const createRes = await request(server)
      .post('/addresses')
      .set(auth(customerToken))
      .send({
        label: 'Casa',
        lat: -31.537,
        lng: -68.536,
        formattedAddress: 'Av. Libertador 1234',
      });
    createdAddressIds.push(createRes.body.id);

    const res = await request(server)
      .get('/addresses')
      .set(auth(customerToken));
    expect(res.status).toBe(200);
    expect(res.body.map((a: AddressDto) => a.id)).toEqual([createRes.body.id]);
  });

  it('sin token es 401', async () => {
    await request(server).post('/addresses').send({}).expect(401);
  });
});
