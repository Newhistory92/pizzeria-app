import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { DeliveryZone } from '../src/modules/delivery/entities/delivery-zone.entity';

/**
 * Cuadrado de referencia, mismo formato que `zones.e2e-spec.ts` (sólo hace
 * falta que `ST_GeomFromText` lo acepte; la geometría exacta no importa acá
 * porque `GET /zones` no resuelve puntos, sólo lista zonas activas).
 */
const SQUARE =
  'POLYGON((-68.540 -31.540, -68.540 -31.530, -68.530 -31.530, -68.530 -31.540, -68.540 -31.540))';

interface SeedZoneOptions {
  name: string;
  deliveryFeeCents?: number;
  etaMinMinutes?: number;
  etaMaxMinutes?: number;
  active?: boolean;
}

describe('Listado público de zonas de entrega (e2e)', () => {
  let app: NestFastifyApplication;
  const seededZoneIds: string[] = [];

  const seedZone = async (options: SeedZoneOptions): Promise<DeliveryZone> => {
    const rows = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ($1, ST_SetSRID(ST_GeomFromText($2), 4326), $3, $4, $5, $6)
       returning id, name, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active`,
      [
        options.name,
        SQUARE,
        options.deliveryFeeCents ?? 50000,
        options.etaMinMinutes ?? 20,
        options.etaMaxMinutes ?? 35,
        options.active ?? true,
      ],
    );
    const row = rows[0];
    seededZoneIds.push(row.id);
    return {
      id: row.id,
      name: row.name,
      deliveryFeeCents: row.delivery_fee_cents,
      etaMinMinutes: row.eta_min_minutes,
      etaMaxMinutes: row.eta_max_minutes,
      active: row.active,
    } as DeliveryZone;
  };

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
    if (seededZoneIds.length === 0) {
      return;
    }
    await dataSource.query(`delete from delivery_zones where id = any($1)`, [
      seededZoneIds,
    ]);
    seededZoneIds.length = 0;
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('responde 200 con un array, sin token', async () => {
    const res = await request(app.getHttpServer()).get('/zones');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('devuelve las zonas activas ordenadas por nombre, sin el polígono', async () => {
    const zonaB = await seedZone({
      name: 'B - Zona Sur',
      deliveryFeeCents: 90000,
      etaMinMinutes: 25,
      etaMaxMinutes: 40,
    });
    const zonaA = await seedZone({
      name: 'A - Zona Centro',
      deliveryFeeCents: 60000,
      etaMinMinutes: 15,
      etaMaxMinutes: 30,
    });

    const res = await request(app.getHttpServer()).get('/zones');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      {
        id: zonaA.id,
        name: 'A - Zona Centro',
        deliveryFeeCents: 60000,
        etaMinMinutes: 15,
        etaMaxMinutes: 30,
      },
      {
        id: zonaB.id,
        name: 'B - Zona Sur',
        deliveryFeeCents: 90000,
        etaMinMinutes: 25,
        etaMaxMinutes: 40,
      },
    ]);
    for (const zona of res.body) {
      expect(zona).not.toHaveProperty('polygon');
      expect(zona).not.toHaveProperty('active');
    }
  });

  it('no incluye zonas inactivas', async () => {
    await seedZone({ name: 'Activa', active: true });
    await seedZone({ name: 'Inactiva', active: false });

    const res = await request(app.getHttpServer()).get('/zones');

    expect(res.body).toHaveLength(1);
    expect(res.body[0].name).toBe('Activa');
  });
});
