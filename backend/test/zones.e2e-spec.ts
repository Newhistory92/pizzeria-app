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
 * Cuadrado de referencia usado por la mayoría de los tests. Las coordenadas
 * de `POLYGON` van en orden `lng lat` (igual que `ST_MakePoint(lng, lat)`),
 * con el anillo cerrado (primer y último punto iguales).
 *
 * Rango: lng en [-68.540, -68.530], lat en [-31.540, -31.530].
 */
const SQUARE_A =
  'POLYGON((-68.540 -31.540, -68.540 -31.530, -68.530 -31.530, -68.530 -31.540, -68.540 -31.540))';

/**
 * Se superpone con SQUARE_A (comparten buena parte del área, incluyendo el
 * punto de prueba -31.537,-68.536) pero no es idéntico, para probar el
 * desempate determinista entre zonas que cubren el mismo punto.
 *
 * Rango: lng en [-68.538, -68.528], lat en [-31.542, -31.532].
 */
const SQUARE_A_OVERLAPPING =
  'POLYGON((-68.538 -31.542, -68.538 -31.532, -68.528 -31.532, -68.528 -31.542, -68.538 -31.542))';

/** Punto exactamente sobre el borde derecho (lng = -68.530) de SQUARE_A. */
const SQUARE_A_EDGE = { lat: -31.535, lng: -68.530 };

interface SeedZoneOptions {
  name: string;
  polygon: string;
  deliveryFeeCents?: number;
  etaMinMinutes?: number;
  etaMaxMinutes?: number;
  active?: boolean;
}

describe('Resolución de zona de entrega (e2e)', () => {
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
        options.polygon,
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

  it('resuelve la zona que contiene el punto, con su envío y ETA', async () => {
    const zona = await seedZone({
      name: 'Centro',
      polygon: SQUARE_A,
      deliveryFeeCents: 90000,
      etaMinMinutes: 25,
      etaMaxMinutes: 40,
    });
    const res = await request(app.getHttpServer()).get(
      '/zones/resolve?lat=-31.537&lng=-68.536',
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      zoneId: zona.id,
      deliveryFeeCents: 90000,
      etaMinMinutes: 25,
      etaMaxMinutes: 40,
    });
  });

  it('devuelve 404 para un punto fuera de toda zona', async () => {
    await seedZone({ name: 'Centro', polygon: SQUARE_A });
    const res = await request(app.getHttpServer()).get(
      '/zones/resolve?lat=0&lng=0',
    );
    expect(res.status).toBe(404);
  });

  it('ignora zonas inactivas', async () => {
    await seedZone({ name: 'Vieja', polygon: SQUARE_A, active: false });
    const res = await request(app.getHttpServer()).get(
      '/zones/resolve?lat=-31.537&lng=-68.536',
    );
    expect(res.status).toBe(404);
  });

  it('con dos zonas superpuestas elige siempre la más barata, de forma determinista', async () => {
    const barata = await seedZone({
      name: 'A',
      polygon: SQUARE_A,
      deliveryFeeCents: 80000,
    });
    await seedZone({
      name: 'B',
      polygon: SQUARE_A_OVERLAPPING,
      deliveryFeeCents: 120000,
    });
    const uno = await request(app.getHttpServer()).get(
      '/zones/resolve?lat=-31.537&lng=-68.536',
    );
    const dos = await request(app.getHttpServer()).get(
      '/zones/resolve?lat=-31.537&lng=-68.536',
    );
    expect(uno.body.zoneId).toBe(barata.id);
    expect(dos.body.zoneId).toBe(barata.id);
  });

  it('un punto exactamente sobre el borde de un polígono cae dentro de la zona', async () => {
    const zona = await seedZone({ name: 'Centro', polygon: SQUARE_A });
    const res = await request(app.getHttpServer()).get(
      `/zones/resolve?lat=${SQUARE_A_EDGE.lat}&lng=${SQUARE_A_EDGE.lng}`,
    );
    expect(res.body.zoneId).toBe(zona.id);
  });
});
