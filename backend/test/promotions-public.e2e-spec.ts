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
import { DiscountType } from '../src/modules/promotions/entities/promotion.entity';

/**
 * Task 2 de la app móvil: `GET /promotions/active` pasa a ser público (sin
 * JWT), para que la pantalla de vitrina pre-login pueda mostrar promociones
 * vigentes. Mismo patrón que `zones-public.e2e-spec.ts`: `AppModule` real
 * contra la base real, sin levantar ningún token.
 *
 * `maxDiscountAmountCents` queda siempre `null` en esta suite: la tabla
 * `promotions` no tiene columna `max_discount_amount_cents` (sólo `coupons`
 * la tiene — ver `CouponRow`/`computeAmountCents` en
 * `DiscountEvaluatorService`, que ya pasa `null` a propósito para toda
 * promoción). El brief de esta tarea pedía un caso "con tope" vs. "sin
 * tope", pero la base no puede producir una promoción con tope; se deja
 * documentado acá en vez de fingir un escenario inexistente.
 */
describe('Listado público de promociones vigentes (e2e)', () => {
  let app: NestFastifyApplication;
  const seededPromotionIds: string[] = [];

  const PREFIX = 'TEST-PROMO-PUBLIC-';
  const randomKey = (): string => Math.random().toString(36).slice(2, 10);

  const seedPromotion = async (overrides: {
    name: string;
    discountType: DiscountType;
    discountPercent?: number | null;
    discountAmountCents?: number | null;
    daysOfWeek: number[];
    startTime?: string;
    endTime?: string;
    active?: boolean;
  }): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into promotions
        (name, discount_type, discount_percent, discount_amount_cents, days_of_week, start_time, end_time, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8)
       returning id`,
      [
        overrides.name,
        overrides.discountType,
        overrides.discountPercent ?? null,
        overrides.discountAmountCents ?? null,
        overrides.daysOfWeek,
        overrides.startTime ?? '00:00:00',
        overrides.endTime ?? '23:59:59',
        overrides.active ?? true,
      ],
    );
    seededPromotionIds.push(row.id);
    return row.id;
  };

  /**
   * Día de semana (convención Postgres/`days_of_week`: 0 = domingo ... 6 =
   * sábado) que no es ni hoy ni ayer en la zona de `store_settings`. Con una
   * franja horaria normal (sin cruce de medianoche), una promoción con sólo
   * ese día en `daysOfWeek` nunca matchea "ahora", sin depender de qué hora
   * sea quien corra el test.
   */
  const resolveFarAwayDow = async (): Promise<number> => {
    const [row] = await dataSource.query(
      `select timezone from store_settings where id = 1`,
    );
    const timezone = row?.timezone ?? 'UTC';
    const todayDow = DateTime.now().setZone(timezone).weekday % 7;
    return (todayDow + 3) % 7;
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
    if (seededPromotionIds.length === 0) {
      return;
    }
    await dataSource.query(`delete from promotions where id = any($1)`, [
      seededPromotionIds,
    ]);
    seededPromotionIds.length = 0;
  });

  afterAll(async () => {
    await dataSource.destroy();
    await app.close();
  });

  it('responde 200 con un array, sin token (hoy respondía 401)', async () => {
    const res = await request(app.getHttpServer()).get('/promotions/active');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('una promoción vigente aparece, con maxDiscountAmountCents null', async () => {
    const name = `${PREFIX}${randomKey()}`;
    await seedPromotion({
      name,
      discountType: DiscountType.PERCENT,
      discountPercent: 15,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    });

    const res = await request(app.getHttpServer()).get('/promotions/active');
    expect(res.status).toBe(200);

    const entry = res.body.find(
      (p: { name: string }) => p.name === name,
    );
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({
      name,
      discountType: 'percent',
      discountPercent: 15,
      discountAmountCents: null,
      maxDiscountAmountCents: null,
    });
  });

  it('una promoción sin tope devuelve maxDiscountAmountCents: null', async () => {
    const name = `${PREFIX}${randomKey()}`;
    await seedPromotion({
      name,
      discountType: DiscountType.FIXED,
      discountAmountCents: 50000,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    });

    const res = await request(app.getHttpServer()).get('/promotions/active');
    expect(res.status).toBe(200);

    const entry = res.body.find(
      (p: { name: string }) => p.name === name,
    );
    expect(entry).toBeDefined();
    expect(entry.maxDiscountAmountCents).toBeNull();
  });

  it('una promoción fuera de su franja horaria no aparece', async () => {
    const farDow = await resolveFarAwayDow();
    const name = `${PREFIX}${randomKey()}`;
    await seedPromotion({
      name,
      discountType: DiscountType.FIXED,
      discountAmountCents: 10000,
      daysOfWeek: [farDow],
    });

    const res = await request(app.getHttpServer()).get('/promotions/active');
    expect(res.status).toBe(200);
    expect(
      res.body.some((p: { name: string }) => p.name === name),
    ).toBe(false);
  });

  it('la respuesta no trae ningún dato de usuario', async () => {
    const name = `${PREFIX}${randomKey()}`;
    await seedPromotion({
      name,
      discountType: DiscountType.FREE_DELIVERY,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    });

    const res = await request(app.getHttpServer()).get('/promotions/active');
    expect(res.status).toBe(200);

    const entry = res.body.find(
      (p: { name: string }) => p.name === name,
    );
    expect(entry).toBeDefined();
    expect(Object.keys(entry).sort()).toEqual(
      [
        'id',
        'name',
        'discountType',
        'discountPercent',
        'discountAmountCents',
        'maxDiscountAmountCents',
        'imageUrl',
        'imageThumbUrl',
      ].sort(),
    );
  });
});
