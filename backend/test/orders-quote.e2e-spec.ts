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
import { DiscountType } from '../src/modules/promotions/entities/promotion.entity';
import { QuoteTokenService } from '../src/modules/promotions/quote-token.service';
import {
  createCatalogFixture,
  CatalogFixture,
} from './fixtures/catalog-fixtures';

/**
 * Task 4 del plan de marketing: `POST /orders/quote` y `QuoteTokenService`
 * (fingerprint/sign/verify). Cuadrado propio (ver el mismo patrón, y la
 * misma razón, en `orders-create.e2e-spec.ts`): este rango
 * (lng [-68.970,-68.960], lat [-31.970,-31.960]) no se superpone con ninguno
 * de los usados por otros specs e2e (ver el listado completo de squares
 * usados hoy en el repo).
 *
 * Este archivo no toca `store_settings`/`business_hours`: a diferencia de
 * `createOrder`, `resolvePricing`/`quoteOrder` nunca los consulta (cotizar
 * no valida horario de apertura ni mínimo de compra — eso es exclusivo de
 * crear el pedido de verdad), así que no hace falta el `overrideProvider`
 * que sí usa `orders-create.e2e-spec.ts`.
 *
 * Las promociones/cupones que cada test siembra usan el prefijo
 * `TEST-QUOTE-` y se borran en el `afterEach` (mismo patrón que
 * `discount-evaluator.e2e-spec.ts`), para no interferir entre tests de este
 * archivo ni con otros specs e2e corriendo en paralelo.
 */
describe('Cotización de pedido (e2e)', () => {
  let app: NestFastifyApplication;
  let server: ReturnType<NestFastifyApplication['getHttpServer']>;
  let env: ReturnType<typeof loadEnv>;
  let quoteTokenService: QuoteTokenService;
  let fixture: CatalogFixture;

  let userId: string;
  let customerToken: string;
  let zoneId: string;
  let addressId: string;

  let grande: string;
  let comun: string;
  let napolitana: string;
  let muzzarella: string;

  const SQUARE_QUOTE =
    'POLYGON((-68.970 -31.970, -68.970 -31.960, -68.960 -31.960, -68.960 -31.970, -68.970 -31.970))';
  const TEST_POINT = { lat: -31.965, lng: -68.965 };
  const ZONE_FEE_CENTS = 200000;

  /** Combos sembrados por los tests, borrados por id en `afterAll` (`combo_items` tiene `ON DELETE CASCADE`). */
  const seededComboIds: string[] = [];

  const auth = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
  });

  const signToken = (uid: string): string =>
    jwt.sign(
      { sub: uid, email: 'quote-customer@test.com', role: UserRole.CUSTOMER },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );

  interface SeedComboItem {
    productId: string;
    sizeId: string;
    crustId: string;
    quantity: number;
  }

  const seedCombo = async (
    priceCents: number,
    items: SeedComboItem[],
  ): Promise<string> => {
    const name = `TEST-QUOTE-combo-${Math.random().toString(36).slice(2, 10)}`;
    const [combo] = await dataSource.query(
      `insert into combos (name, price_cents, active) values ($1, $2, true) returning id`,
      [name, priceCents],
    );
    for (const item of items) {
      await dataSource.query(
        `insert into combo_items (combo_id, product_id, size_id, crust_id, quantity)
         values ($1, $2, $3, $4, $5)`,
        [combo.id, item.productId, item.sizeId, item.crustId, item.quantity],
      );
    }
    seededComboIds.push(combo.id);
    return combo.id;
  };

  /** Carrito válido mínimo: 1 pizza grande napolitana, masa común. */
  const minimalCart = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    addressId,
    items: [
      {
        sizeId: grande,
        crustId: comun,
        quantity: 1,
        halves: [{ productId: napolitana }],
      },
    ],
    ...overrides,
  });

  /**
   * Final review (carried from Task 4/5's review): escopeado al usuario del
   * fixture de este test (`userId`), nunca un `count(*)` sin WHERE — ese
   * conteo era racy bajo jest workers en paralelo, porque cualquier otro
   * spec e2e creando un pedido en esa misma ventana (de cualquier usuario)
   * rompía la igualdad `before`/`after`. `order_discounts` no tiene su
   * propia columna `user_id`: se escopea vía join a `orders`.
   */
  const countRows = async (table: string): Promise<number> => {
    if (table === 'order_discounts') {
      const [{ count }]: Array<{ count: number }> = await dataSource.query(
        `select count(*)::int as count
           from order_discounts od
           join orders o on o.id = od.order_id
          where o.user_id = $1`,
        [userId],
      );
      return count;
    }
    const [{ count }]: Array<{ count: number }> = await dataSource.query(
      `select count(*)::int as count from ${table} where user_id = $1`,
      [userId],
    );
    return count;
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
    quoteTokenService = app.get(QuoteTokenService);

    await dataSource.initialize();

    fixture = await createCatalogFixture(dataSource);
    grande = fixture.sizeIds.grande;
    comun = fixture.crustIds.comun;
    napolitana = fixture.productIds.napolitana;
    muzzarella = fixture.productIds.muzzarella;

    const s = Math.random().toString(36).slice(2, 10);
    const [user] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Quote Test')
       returning id`,
      [`quote-customer-${s}@gmail.com`, `g-quote-${s}`],
    );
    userId = user.id;
    customerToken = signToken(userId);

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values
        ('Zona quote', ST_SetSRID(ST_GeomFromText($1), 4326), $2, 20, 30, true)
       returning id`,
      [SQUARE_QUOTE, ZONE_FEE_CENTS],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', $2, $3, 'Av. Quote 123', $4)
       returning id`,
      [userId, TEST_POINT.lat, TEST_POINT.lng, zoneId],
    );
    addressId = address.id;
  });

  afterEach(async () => {
    await dataSource.query(
      `delete from coupon_redemptions where coupon_id in (select id from coupons where code like 'TEST-QUOTE-%')`,
    );
    await dataSource.query(`delete from coupons where code like 'TEST-QUOTE-%'`);
    await dataSource.query(
      `delete from promotions where name like 'TEST-QUOTE-%'`,
    );
    jest.useRealTimers();
  });

  afterAll(async () => {
    if (seededComboIds.length > 0) {
      await dataSource.query(`delete from combos where id = any($1)`, [
        seededComboIds,
      ]);
    }
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [
      zoneId,
    ]);
    await dataSource.query(`delete from users where id = $1`, [userId]);
    await fixture.cleanUp();
    await dataSource.destroy();
    await app.close();
  });

  describe('POST /orders/quote', () => {
    it('devuelve el desglose completo del carrito', async () => {
      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart());

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        subtotalCents: expect.any(Number),
        totalCents: expect.any(Number),
      });
      expect(res.body.subtotalCents).toBe(720000);
      expect(res.body.deliveryFeeCents).toBe(ZONE_FEE_CENTS);
      expect(res.body.discountTotalCents).toBe(0);
      expect(res.body.totalCents).toBe(
        res.body.subtotalCents + res.body.deliveryFeeCents - res.body.discountTotalCents,
      );
    });

    it('cotizar no escribe nada (coupon_redemptions, loyalty_stamp_events, order_discounts, orders)', async () => {
      const before = {
        couponRedemptions: await countRows('coupon_redemptions'),
        loyaltyStampEvents: await countRows('loyalty_stamp_events'),
        orderDiscounts: await countRows('order_discounts'),
        orders: await countRows('orders'),
      };

      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart());
      expect(res.status).toBe(200);

      const after = {
        couponRedemptions: await countRows('coupon_redemptions'),
        loyaltyStampEvents: await countRows('loyalty_stamp_events'),
        orderDiscounts: await countRows('order_discounts'),
        orders: await countRows('orders'),
      };
      expect(after).toEqual(before);
    });

    it('el subtotal de un carrito con combo es el precio fijo del combo', async () => {
      const comboId = await seedCombo(1000000, [
        { productId: napolitana, sizeId: grande, crustId: comun, quantity: 1 },
        { productId: muzzarella, sizeId: grande, crustId: comun, quantity: 1 },
      ]);

      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send({ addressId, items: [], comboIds: [comboId] });

      expect(res.status).toBe(200);
      expect(res.body.subtotalCents).toBe(1000000);
    });

    it('informa el motivo cuando el cupón fue rechazado y no da descuento', async () => {
      await dataSource.query(
        `insert into coupons
          (code, discount_type, discount_percent, discount_amount_cents, min_order_amount_cents, active, valid_from, valid_to)
         values
          ('TEST-QUOTE-EXPIRED', 'percent', 10, null, 0, true, null, $1)`,
        [new Date(Date.now() - 24 * 60 * 60 * 1000)],
      );

      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart({ couponCode: 'TEST-QUOTE-EXPIRED' }));

      expect(res.status).toBe(200);
      expect(res.body.couponRejectionReason).toBe('expired');
      expect(res.body.discountTotalCents).toBe(0);
    });

    it('el token verifica y lleva el descuento competitivo del momento', async () => {
      await dataSource.query(
        `insert into promotions
          (name, discount_type, discount_percent, discount_amount_cents, days_of_week, start_time, end_time, active)
         values
          ('TEST-QUOTE-PROMO', $1, 10, null, $2, '00:00:00', '23:59:59', true)`,
        [DiscountType.PERCENT, [0, 1, 2, 3, 4, 5, 6]],
      );

      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart());

      expect(res.status).toBe(200);
      expect(res.body.discountTotalCents).toBeGreaterThan(0);

      const payload = quoteTokenService.verify(res.body.quoteToken);
      expect(payload).not.toBeNull();
      expect(payload!.competitiveDiscountCents).toBe(res.body.discountTotalCents);
      expect(payload!.userId).toBe(userId);
    });

    it('un token con el payload editado no verifica', async () => {
      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart());
      const token: string = res.body.quoteToken;

      const payload = quoteTokenService.verify(token);
      expect(payload).not.toBeNull();

      const [, signaturePart] = token.split('.');
      const forgedBody = Buffer.from(
        JSON.stringify({ ...payload, competitiveDiscountCents: 999999 }),
      ).toString('base64url');

      expect(quoteTokenService.verify(`${forgedBody}.${signaturePart}`)).toBeNull();
    });

    it('un token con formato inválido nunca tira, siempre devuelve null', () => {
      expect(quoteTokenService.verify('no-tiene-punto')).toBeNull();
      expect(quoteTokenService.verify('.')).toBeNull();
      expect(quoteTokenService.verify('abc.def')).toBeNull();
      expect(quoteTokenService.verify('')).toBeNull();
    });

    it('un token vencido no verifica', () => {
      // Timers reales restaurados ANTES de salir del test (no sólo en el
      // `afterEach` global): si quedaran fake entre tests, las queries a la
      // base de los tests/hooks siguientes (que dependen de timers reales
      // para resolver sus promesas) se cuelgan 15s cada una — justo lo que
      // pasó en la primera corrida de esta suite.
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
      try {
        const { token } = quoteTokenService.sign({
          userId,
          fingerprint: 'cualquier-huella',
          competitiveDiscountCents: 0,
        });

        jest.setSystemTime(
          new Date('2026-01-01T00:00:00Z').getTime() +
            (QuoteTokenService.TTL_SECONDS + 1) * 1000,
        );
        expect(quoteTokenService.verify(token)).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('un token recién firmado, todavía no vencido, sí verifica', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
      try {
        const { token } = quoteTokenService.sign({
          userId,
          fingerprint: 'cualquier-huella',
          competitiveDiscountCents: 500,
        });

        jest.setSystemTime(
          new Date('2026-01-01T00:00:00Z').getTime() +
            (QuoteTokenService.TTL_SECONDS - 1) * 1000,
        );
        const payload = quoteTokenService.verify(token);
        expect(payload).not.toBeNull();
        expect(payload!.competitiveDiscountCents).toBe(500);
      } finally {
        jest.useRealTimers();
      }
    });

    it('dos carritos distintos no comparten huella', () => {
      const a = quoteTokenService.fingerprint({
        addressId: 'addr-a',
        items: [
          { sizeId: 's1', crustId: 'c1', quantity: 1, halves: [{ productId: 'p1' }] },
        ],
        comboIds: [],
        couponCode: null,
        loyaltyRewardId: null,
      });
      const b = quoteTokenService.fingerprint({
        addressId: 'addr-b',
        items: [
          { sizeId: 's1', crustId: 'c1', quantity: 1, halves: [{ productId: 'p1' }] },
        ],
        comboIds: [],
        couponCode: null,
        loyaltyRewardId: null,
      });
      const c = quoteTokenService.fingerprint({
        addressId: 'addr-a',
        items: [
          { sizeId: 's1', crustId: 'c1', quantity: 2, halves: [{ productId: 'p1' }] },
        ],
        comboIds: [],
        couponCode: null,
        loyaltyRewardId: null,
      });
      expect(a).not.toBe(b);
      expect(a).not.toBe(c);
    });

    it('el mismo carrito con las listas en otro orden tiene la misma huella', () => {
      const cart1 = {
        addressId: 'addr-1',
        items: [
          {
            sizeId: 's1',
            crustId: 'c1',
            quantity: 1,
            halves: [
              { productId: 'p2', addedOptionIds: ['o2', 'o1'] },
              { productId: 'p1', removedIngredientIds: ['i2', 'i1'] },
            ],
          },
          {
            sizeId: 's2',
            crustId: 'c2',
            quantity: 2,
            halves: [{ productId: 'p3' }],
          },
        ],
        comboIds: ['combo-b', 'combo-a'],
        couponCode: 'ABC',
        loyaltyRewardId: 'reward-1',
      };
      const cart2 = {
        addressId: 'addr-1',
        items: [
          {
            sizeId: 's2',
            crustId: 'c2',
            quantity: 2,
            halves: [{ productId: 'p3' }],
          },
          {
            sizeId: 's1',
            crustId: 'c1',
            quantity: 1,
            halves: [
              { productId: 'p1', removedIngredientIds: ['i1', 'i2'] },
              { productId: 'p2', addedOptionIds: ['o1', 'o2'] },
            ],
          },
        ],
        comboIds: ['combo-a', 'combo-b'],
        couponCode: 'abc',
        loyaltyRewardId: 'reward-1',
      };

      expect(quoteTokenService.fingerprint(cart1)).toBe(
        quoteTokenService.fingerprint(cart2),
      );
    });

    it('exige autenticación', async () => {
      const res = await request(server)
        .post('/orders/quote')
        .send(minimalCart());
      expect(res.status).toBe(401);
    });

    it('una dirección de otro usuario no se puede cotizar', async () => {
      const s = Math.random().toString(36).slice(2, 10);
      const [otherUser] = await dataSource.query(
        `insert into users (role, email, google_id, name)
         values ('customer', $1, $2, 'Otro Quote')
         returning id`,
        [`otro-quote-${s}@gmail.com`, `g-otro-quote-${s}`],
      );
      const [otherAddress] = await dataSource.query(
        `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
         values ($1, 'Otra', $2, $3, 'Otra dirección quote', $4)
         returning id`,
        [otherUser.id, TEST_POINT.lat, TEST_POINT.lng, zoneId],
      );

      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart({ addressId: otherAddress.id }));
      expect(res.status).toBe(404);

      await dataSource.query(`delete from addresses where id = $1`, [
        otherAddress.id,
      ]);
      await dataSource.query(`delete from users where id = $1`, [
        otherUser.id,
      ]);
    });

    it('un loyaltyRewardId que no existe se rechaza con 404', async () => {
      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart({ loyaltyRewardId: '00000000-0000-0000-0000-000000000000' }));
      expect(res.status).toBe(404);
    });

    it('un premio canjeable se agrega al subtotal a precio de lista y se descuenta neto $0 en el total', async () => {
      const [reward] = await dataSource.query(
        `insert into loyalty_rewards (name, stamps_required, description, product_id, size_id, crust_id, active)
         values ('TEST-QUOTE-reward', 5, 'una pizza gratis', $1, $2, $3, true)
         returning id`,
        [napolitana, grande, comun],
      );

      const res = await request(server)
        .post('/orders/quote')
        .set(auth(customerToken))
        .send(minimalCart({ loyaltyRewardId: reward.id }));

      expect(res.status).toBe(200);
      // El ítem propio (720000) + la línea del premio a precio de lista
      // (720000): el premio entra como una línea normal (design doc,
      // sección "Los sellos" → "Cómo entra el ítem gratis, en plata").
      expect(res.body.subtotalCents).toBe(1440000);
      // ... pero el orquestador registra un descuento de EXACTAMENTE ese
      // monto con origen `loyalty_reward`, que se SUMA al competitivo (no
      // compite por su cupo único) — el ítem del premio termina neto $0.
      expect(res.body.discounts).toContainEqual({
        origin: 'loyalty_reward',
        labelSnapshot: 'TEST-QUOTE-reward',
        amountCents: 720000,
      });
      expect(res.body.discountTotalCents).toBe(720000);
      expect(res.body.totalCents).toBe(
        res.body.subtotalCents + res.body.deliveryFeeCents - res.body.discountTotalCents,
      );
      // Equivalente a "el cliente paga como si sólo hubiera pedido su
      // propio ítem": subtotal del cliente (720000) + envío, sin el premio.
      expect(res.body.totalCents).toBe(720000 + ZONE_FEE_CENTS);

      await dataSource.query(`delete from loyalty_rewards where id = $1`, [
        reward.id,
      ]);
    });
  });
});
