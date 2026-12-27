import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import request from 'supertest';
import { DateTime } from 'luxon';
import { AppModule } from '../src/app.module';
import { dataSource } from '../src/database/data-source';
import { StoreHoursService } from '../src/modules/store/store-hours.service';

/**
 * Task 3 (app móvil, rebanada 1): `GET /store/status` además de `open`
 * devuelve `closesAt`/`opensAt`. Mismo patrón que el describe de "Horarios
 * del local y estado abierto" en `store.e2e-spec.ts`: los casos que
 * necesitan controlar la hora llaman a `StoreHoursService` directamente con
 * una semana de referencia fija (día/hora elegidos, no el reloj real), y un
 * solo test de wiring pasa por el endpoint HTTP real sembrando "hoy" (zona
 * del local) para no depender de qué día corra la suite.
 *
 * Archivo separado del resto de `store.e2e-spec.ts` (no agregado a esos
 * describes) para no competir por las mismas filas singleton de
 * `store_settings`/`business_hours` dentro del mismo describe: cada test acá
 * limpia sus propias filas sembradas en `afterEach`, igual que esos otros
 * describes, así que coexisten sin choque aunque Jest los corra en paralelo
 * en workers distintos.
 */

const REFERENCE_MONDAY = { year: 2024, month: 1, day: 1 };

const DAY_OFFSETS: Record<string, number> = {
  domingo: 6,
  lunes: 0,
  martes: 1,
  miércoles: 2,
  jueves: 3,
  viernes: 4,
  sábado: 5,
};

interface SeedHoursOptions {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
}

describe('GET /store/status expone la hora de cierre/apertura (e2e)', () => {
  let app: NestFastifyApplication;
  let hours: StoreHoursService;
  let timezone: string;
  const seededHourIds: string[] = [];

  const localDate = (descriptor: string): Date => {
    const [dayName, time] = descriptor.split(' ');
    const [hourStr, minuteStr] = time.split(':');
    const offset = DAY_OFFSETS[dayName];
    if (offset === undefined) {
      throw new Error(`Día desconocido en localDate: "${dayName}"`);
    }
    return DateTime.fromObject(
      {
        ...REFERENCE_MONDAY,
        hour: Number(hourStr),
        minute: Number(minuteStr),
        second: 0,
      },
      { zone: timezone },
    )
      .plus({ days: offset })
      .toJSDate();
  };

  const seedHours = async (options: SeedHoursOptions): Promise<void> => {
    const rows = await dataSource.query(
      `insert into business_hours (day_of_week, open_time, close_time)
       values ($1, $2, $3)
       returning id`,
      [options.dayOfWeek, options.openTime, options.closeTime],
    );
    seededHourIds.push(rows[0].id);
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    hours = moduleFixture.get(StoreHoursService);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    await dataSource.initialize();
    const [settings] = await dataSource.query(
      `select timezone from store_settings where id = 1`,
    );
    timezone = settings.timezone;
  });

  afterEach(async () => {
    if (seededHourIds.length > 0) {
      await dataSource.query(`delete from business_hours where id = any($1)`, [
        seededHourIds,
      ]);
      seededHourIds.length = 0;
    }
    await dataSource.query(
      `update store_settings
       set accepting_orders = true, min_order_amount_cents = 0
       where id = 1`,
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('local abierto: closesAt es la hora de cierre de la franja vigente, opensAt es null', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
    expect(await hours.resolveStatusAt(localDate('miércoles 20:00'))).toEqual(
      { open: true, closesAt: '23:30', opensAt: null },
    );
  });

  it('local cerrado (todavía no abrió hoy): opensAt es la hora de apertura de hoy, closesAt es null', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
    expect(await hours.resolveStatusAt(localDate('miércoles 10:00'))).toEqual(
      { open: false, closesAt: null, opensAt: '19:00' },
    );
  });

  it('franja que cruza la medianoche: sigue abierta después de las 00:00 y closesAt es la hora de cierre del día siguiente', async () => {
    await seedHours({ dayOfWeek: 5, openTime: '20:00', closeTime: '01:00' });
    expect(await hours.resolveStatusAt(localDate('sábado 00:30'))).toEqual({
      open: true,
      closesAt: '01:00',
      opensAt: null,
    });
  });

  it('local cerrado, la apertura de hoy ya pasó: busca el próximo día con horario cargado', async () => {
    // Sólo viernes tiene horario. Consultado un miércoles a la mañana (hoy
    // y ayer sin fila, la apertura de "hoy" no existe): la próxima apertura
    // tiene que saltar jueves (sin fila) y encontrar viernes.
    await seedHours({ dayOfWeek: 5, openTime: '19:00', closeTime: '23:00' });
    expect(await hours.resolveStatusAt(localDate('miércoles 10:00'))).toEqual(
      { open: false, closesAt: null, opensAt: '19:00' },
    );
  });

  it('el único día cargado es hoy y ya cerró: la próxima apertura es la de la semana que viene', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:00' });
    expect(await hours.resolveStatusAt(localDate('miércoles 23:30'))).toEqual(
      { open: false, closesAt: null, opensAt: '19:00' },
    );
  });

  it('sin ningún horario cargado: cerrado, opensAt null, sin romper', async () => {
    expect(await hours.resolveStatusAt(localDate('lunes 20:00'))).toEqual({
      open: false,
      closesAt: null,
      opensAt: null,
    });
  });

  it('GET /store/status expone closesAt/opensAt sin romper acceptingOrders/minOrderAmountCents', async () => {
    // Mismo truco que el test de pausa manual en store.e2e-spec.ts: siembra
    // el horario de "hoy" (zona del local) con una ventana que cubre el día
    // completo, así el test no depende de qué día de la semana corra
    // realmente la suite.
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    await seedHours({
      dayOfWeek: todayDow,
      openTime: '00:00:00',
      closeTime: '23:59:59',
    });
    await dataSource.query(
      `update store_settings
       set accepting_orders = false, min_order_amount_cents = 123400
       where id = 1`,
    );

    const res = await request(app.getHttpServer()).get('/store/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      open: true,
      acceptingOrders: false,
      minOrderAmountCents: 123400,
      closesAt: '23:59',
      opensAt: null,
    });
  });
});
