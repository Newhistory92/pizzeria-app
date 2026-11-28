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
 * Cuadrado propio de este archivo, deliberadamente alejado de los que usan
 * `zones.e2e-spec.ts` (lng [-68.540,-68.528], lat [-31.542,-31.530]) y
 * `zones-admin.e2e-spec.ts` (lng [-68.560,-68.550], lat [-31.560,-31.550]).
 * `ZoneResolverService.resolveZoneForPoint` desempata por
 * `delivery_fee_cents ASC` entre *todas* las zonas activas que cubren un
 * punto, y como Jest corre los specs e2e en workers separados contra la
 * misma base, si este cuadrado/punto overlapeara con el de otro archivo una
 * corrida concurrente podría resolver a la zona más barata de ese otro
 * archivo en lugar de la propia (ver hallazgo de review). Este rango
 * (lng [-68.600,-68.590], lat [-31.600,-31.590]) no se superpone con
 * ninguno de los anteriores en ninguna de las dos coordenadas.
 */
const SQUARE_B =
  'POLYGON((-68.600 -31.600, -68.600 -31.590, -68.590 -31.590, -68.590 -31.600, -68.600 -31.600))';

/** Punto de prueba propio, dentro de SQUARE_B. */
const TEST_POINT = { lat: -31.595, lng: -68.595 };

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

  let customerId: string;
  let otroUsuarioId: string;
  let customerToken: string;

  /** Direcciones creadas por los tests, borradas scoped por id en `afterEach`. */
  const createdAddressIds: string[] = [];
  /** Zonas creadas por los tests, scoped por id y borradas en `afterEach`. */
  const seededZoneIds: string[] = [];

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

  /** Inserta la zona de prueba de este archivo, scoped por test. */
  const seedZone = async (): Promise<string> => {
    const rows = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Centro direcciones', ST_SetSRID(ST_GeomFromText($1), 4326), 150000, 30, 45, true)
       returning id`,
      [SQUARE_B],
    );
    const id = rows[0].id;
    seededZoneIds.push(id);
    return id;
  };

  /** Inserta una dirección directo por SQL, para simular la de otro usuario. */
  const seedAddressFor = async (userId: string, zoneId: string): Promise<string> => {
    const rows = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Otra', $2, $3, 'Otra dirección', $4)
       returning id`,
      [userId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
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
    if (seededZoneIds.length > 0) {
      await dataSource.query(`delete from delivery_zones where id = any($1)`, [
        seededZoneIds,
      ]);
      seededZoneIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from users where id = any($1)`, [
      [customerId, otroUsuarioId],
    ]);
    await dataSource.destroy();
    await app.close();
  });

  it('guarda una dirección con la zona resuelta y su envío', async () => {
    const zoneId = await seedZone();
    const res = await request(server)
      .post('/addresses')
      .set(auth(customerToken))
      .send({
        label: 'Casa',
        lat: TEST_POINT.lat,
        lng: TEST_POINT.lng,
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
    const zoneId = await seedZone();
    await seedAddressFor(otroUsuarioId, zoneId);

    const createRes = await request(server)
      .post('/addresses')
      .set(auth(customerToken))
      .send({
        label: 'Casa',
        lat: TEST_POINT.lat,
        lng: TEST_POINT.lng,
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
