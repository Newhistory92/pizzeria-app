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
 * Semana de referencia fija (2024-01-01 fue lunes), usada para construir
 * horarios locales deterministas sin depender de en qué día real corra la
 * suite. `localDate` interpreta el nombre del día y la hora en la zona
 * horaria del local (leída de `store_settings`, no hardcodeada aquí) y
 * devuelve el `Date` (instante UTC) correspondiente.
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

describe('Horarios del local y estado "abierto" (e2e)', () => {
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

  const setAcceptingOrders = async (acceptingOrders: boolean): Promise<void> => {
    await dataSource.query(
      `update store_settings set accepting_orders = $1 where id = 1`,
      [acceptingOrders],
    );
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
      `update store_settings set accepting_orders = true where id = 1`,
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('está abierto dentro del horario del día', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
    expect(await hours.isOpenAt(localDate('miércoles 20:00'))).toBe(true);
  });

  it('está cerrado fuera del horario', async () => {
    await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
    expect(await hours.isOpenAt(localDate('miércoles 18:00'))).toBe(false);
  });

  it('un horario que cruza medianoche sigue abierto después de las 00:00', async () => {
    await seedHours({ dayOfWeek: 5, openTime: '20:00', closeTime: '01:00' });
    expect(await hours.isOpenAt(localDate('sábado 00:30'))).toBe(true);
    expect(await hours.isOpenAt(localDate('sábado 01:30'))).toBe(false);
  });

  it('un día sin horario cargado está cerrado', async () => {
    expect(await hours.isOpenAt(localDate('lunes 20:00'))).toBe(false);
  });

  it('GET /store/status refleja la pausa manual aunque el horario esté abierto', async () => {
    // El endpoint evalúa el horario contra el instante real del request, así
    // que se siembra el horario de "hoy" (en la zona del local) con una
    // ventana que cubre el día completo, en vez de un día fijo: así el test
    // no depende de qué día de la semana corra realmente la suite.
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    await seedHours({
      dayOfWeek: todayDow,
      openTime: '00:00:00',
      closeTime: '23:59:59',
    });
    await setAcceptingOrders(false);
    const res = await request(app.getHttpServer()).get('/store/status');
    expect(res.body).toMatchObject({ open: true, acceptingOrders: false });
  });
});
