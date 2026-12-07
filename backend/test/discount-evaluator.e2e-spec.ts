import 'dotenv/config';
import { dataSource } from '../src/database/data-source';
import {
  DiscountEvaluatorService,
  DiscountEvaluatorInput,
} from '../src/modules/promotions/discount-evaluator.service';
import { DiscountOrigin } from '../src/modules/promotions/entities/order-discount.entity';
import { DiscountType } from '../src/modules/promotions/entities/promotion.entity';

/**
 * Task 2 del plan de marketing: `DiscountEvaluatorService` — promociones
 * vigentes por horario, validación de cupón y las seis reglas de plata que
 * decretan el ganador. Es lógica pura de lectura (nunca escribe), así que
 * esta suite instancia el servicio directamente contra el `dataSource` real
 * (mismo patrón liviano que `migrations-marketing.e2e-spec.ts`): no hace
 * falta levantar `AppModule` ni Fastify porque el servicio sólo depende de
 * `@InjectDataSource()`.
 *
 * Todos los `when` se pasan explícitos (no dependen del reloj). La única
 * fila compartida que se lee es `store_settings.timezone`, que la migración
 * siembra en `'America/Argentina/Buenos_Aires'` — se usa tal cual, sin
 * tocarla, para no pisar a otros specs e2e corriendo en paralelo.
 *
 * Aislamiento: cada fila de `promotions`/`coupons` que un test siembra usa
 * el prefijo `TEST-EVAL-` (nombre o código) y se borra en el `afterEach`
 * (cupones primero, por la FK `RESTRICT` de `coupon_redemptions`). El
 * usuario, la dirección, la zona y el pedido-ancla (necesario por la FK NOT
 * NULL de `coupon_redemptions.order_id`) se crean una sola vez en el
 * `beforeAll` y se borran en el `afterAll`.
 */
describe('Evaluador de descuentos (e2e)', () => {
  let service: DiscountEvaluatorService;

  let userId: string;
  let otherUserId: string;
  let addressId: string;
  let zoneId: string;
  let anchorOrderId: string;

  const SQUARE_EVAL =
    'POLYGON((-10.005 5.001, -10.005 5.005, -10.001 5.005, -10.001 5.001, -10.005 5.001))';

  /** Promoción abierta todos los días, todo el día: para tests que no estudian la ventana horaria. */
  const ALL_DAY_ALL_WEEK = {
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00:00',
    endTime: '23:59:59',
  };

  /** Miércoles al mediodía local (America/Argentina/Buenos_Aires, UTC-3) — cualquier instante "normal" para los tests que no estudian cruce de medianoche. */
  const WHEN = new Date('2026-06-10T15:00:00Z');

  const baseInput = (
    overrides: Partial<DiscountEvaluatorInput> = {},
  ): DiscountEvaluatorInput => ({
    userId,
    subtotalCents: 20000,
    nonComboSubtotalCents: 20000,
    deliveryFeeCents: 0,
    when: WHEN,
    ...overrides,
  });

  const seedPromotion = async (overrides: {
    name: string;
    discountType: DiscountType;
    discountPercent?: number | null;
    discountAmountCents?: number | null;
    daysOfWeek?: number[];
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
        overrides.daysOfWeek ?? ALL_DAY_ALL_WEEK.daysOfWeek,
        overrides.startTime ?? ALL_DAY_ALL_WEEK.startTime,
        overrides.endTime ?? ALL_DAY_ALL_WEEK.endTime,
        overrides.active ?? true,
      ],
    );
    return row.id;
  };

  const seedCoupon = async (overrides: {
    code: string;
    discountType: DiscountType;
    discountPercent?: number | null;
    discountAmountCents?: number | null;
    maxDiscountAmountCents?: number | null;
    minOrderAmountCents?: number;
    usageLimitPerUser?: number | null;
    usageLimitTotal?: number | null;
    validFrom?: Date | null;
    validTo?: Date | null;
    active?: boolean;
  }): Promise<string> => {
    const [row] = await dataSource.query(
      `insert into coupons
        (code, discount_type, discount_percent, discount_amount_cents, max_discount_amount_cents,
         min_order_amount_cents, usage_limit_per_user, usage_limit_total, valid_from, valid_to, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       returning id`,
      [
        overrides.code,
        overrides.discountType,
        overrides.discountPercent ?? null,
        overrides.discountAmountCents ?? null,
        overrides.maxDiscountAmountCents ?? null,
        overrides.minOrderAmountCents ?? 0,
        overrides.usageLimitPerUser ?? null,
        overrides.usageLimitTotal ?? null,
        overrides.validFrom ?? null,
        overrides.validTo ?? null,
        overrides.active ?? true,
      ],
    );
    return row.id;
  };

  const seedRedemption = async (
    couponId: string,
    forUserId: string,
    releasedAt: Date | null,
  ): Promise<void> => {
    await dataSource.query(
      `insert into coupon_redemptions (coupon_id, user_id, order_id, released_at)
       values ($1,$2,$3,$4)`,
      [couponId, forUserId, anchorOrderId, releasedAt],
    );
  };

  beforeAll(async () => {
    await dataSource.initialize();
    service = new DiscountEvaluatorService(dataSource);

    const s = Math.random().toString(36).slice(2, 10);

    const [user] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test Eval')
       returning id`,
      [`eval-customer-${s}@gmail.com`, `g-eval-customer-${s}`],
    );
    userId = user.id;

    const [other] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test Eval Other')
       returning id`,
      [`eval-other-${s}@gmail.com`, `g-eval-other-${s}`],
    );
    otherUserId = other.id;

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values ('Zona eval', ST_SetSRID(ST_GeomFromText($1), 4326), 0, 10, 20, true)
       returning id`,
      [SQUARE_EVAL],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', 5.003, -10.003, 'Av. Eval 123', $2)
       returning id`,
      [userId, zoneId],
    );
    addressId = address.id;

    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,null,$4,$5,$6,10,20,'accepted',1000,0,0,1000,'cash',$7,null)
       returning id`,
      [userId, addressId, 'Av. Eval 123', 5.003, -10.003, zoneId, `eval-anchor-${s}`],
    );
    anchorOrderId = order.id;
  });

  afterEach(async () => {
    await dataSource.query(
      `delete from coupon_redemptions where coupon_id in (select id from coupons where code like 'TEST-EVAL-%')`,
    );
    await dataSource.query(`delete from coupons where code like 'TEST-EVAL-%'`);
    await dataSource.query(`delete from promotions where name like 'TEST-EVAL-%'`);
  });

  afterAll(async () => {
    await dataSource.query(`delete from orders where id = $1`, [anchorOrderId]);
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = any($1)`, [
      [userId, otherUserId],
    ]);
    await dataSource.destroy();
  });

  it('aplica el porcentaje sobre el subtotal no-combo, no sobre el total', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-percent-10',
      discountType: DiscountType.PERCENT,
      discountPercent: 10,
    });
    const result = await service.evaluate(
      baseInput({ subtotalCents: 20000, nonComboSubtotalCents: 5000 }),
    );
    expect(result.winner).toMatchObject({
      origin: DiscountOrigin.PROMOTION,
      amountCents: 500,
    });
  });

  it('corta un cupón percent en su max_discount_amount_cents', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-coupon-percent-cap',
      discountType: DiscountType.PERCENT,
      discountPercent: 20,
      maxDiscountAmountCents: 1500,
    });
    const result = await service.evaluate(
      baseInput({
        subtotalCents: 10000,
        nonComboSubtotalCents: 10000,
        couponCode: 'TEST-EVAL-coupon-percent-cap',
      }),
    );
    expect(result.winner).toMatchObject({
      origin: DiscountOrigin.COUPON,
      amountCents: 1500,
    });
  });

  it('redondea el porcentaje hacia abajo una sola vez', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-percent-7',
      discountType: DiscountType.PERCENT,
      discountPercent: 7,
    });
    const result = await service.evaluate(
      baseInput({ nonComboSubtotalCents: 1499 }),
    );
    expect(result.winner).not.toBeNull();
    expect(result.winner?.amountCents).toBe(104);
  });

  it('mide el mínimo de compra contra el subtotal completo', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-min-order-ok',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      minOrderAmountCents: 20000,
    });
    const result = await service.evaluate(
      baseInput({
        subtotalCents: 22000, // 20000 en combo + 2000 no-combo
        nonComboSubtotalCents: 2000,
        couponCode: 'TEST-EVAL-min-order-ok',
      }),
    );
    expect(result.couponRejectionReason).toBeNull();
  });

  it('rechaza el cupón por mínimo de compra cuando el subtotal completo no alcanza', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-min-order-fail',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      minOrderAmountCents: 20000,
    });
    const result = await service.evaluate(
      baseInput({
        subtotalCents: 15000,
        nonComboSubtotalCents: 15000,
        couponCode: 'TEST-EVAL-min-order-fail',
      }),
    );
    expect(result.couponRejectionReason).toBe('min_order_not_met');
  });

  it('da el descuento que más plata le deja al cliente', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-fixed-500',
      discountType: DiscountType.FIXED,
      discountAmountCents: 500,
    });
    await seedCoupon({
      code: 'TEST-EVAL-fixed-900',
      discountType: DiscountType.FIXED,
      discountAmountCents: 900,
    });
    const result = await service.evaluate(
      baseInput({
        nonComboSubtotalCents: 20000,
        couponCode: 'TEST-EVAL-fixed-900',
      }),
    );
    expect(result.winner).toMatchObject({
      origin: DiscountOrigin.COUPON,
      amountCents: 900,
    });
  });

  it('en empate gana la promoción y el cupón queda sin gastar', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-tie-700',
      discountType: DiscountType.FIXED,
      discountAmountCents: 700,
    });
    await seedCoupon({
      code: 'TEST-EVAL-tie-700',
      discountType: DiscountType.FIXED,
      discountAmountCents: 700,
    });
    const result = await service.evaluate(
      baseInput({
        nonComboSubtotalCents: 20000,
        couponCode: 'TEST-EVAL-tie-700',
      }),
    );
    expect(result.winner).toMatchObject({
      origin: DiscountOrigin.PROMOTION,
      amountCents: 700,
    });
  });

  it('vale el envío resuelto cuando el descuento es free_delivery', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-free-delivery',
      discountType: DiscountType.FREE_DELIVERY,
    });
    const result = await service.evaluate(
      baseInput({ deliveryFeeCents: 1200 }),
    );
    expect(result.winner).toMatchObject({
      amountCents: 1200,
      isFreeDelivery: true,
    });
  });

  it('no registra un free_delivery en un pedido con envío 0', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-free-delivery-zero',
      discountType: DiscountType.FREE_DELIVERY,
    });
    const result = await service.evaluate(
      baseInput({ deliveryFeeCents: 0 }),
    );
    expect(result.winner).toBeNull();
  });

  it('nunca da más descuento que el subtotal no-combo', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-fixed-overshoot',
      discountType: DiscountType.FIXED,
      discountAmountCents: 50000,
    });
    const result = await service.evaluate(
      baseInput({
        nonComboSubtotalCents: 3000,
        couponCode: 'TEST-EVAL-fixed-overshoot',
      }),
    );
    expect(result.winner).not.toBeNull();
    expect(result.winner?.amountCents).toBe(3000);
  });

  it('acepta la franja que cruza medianoche vista desde el día siguiente', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-midnight',
      discountType: DiscountType.FIXED,
      discountAmountCents: 300,
      daysOfWeek: [2], // martes
      startTime: '22:00:00',
      endTime: '02:00:00',
    });
    // Miércoles 2026-06-10 00:30 local (America/Argentina/Buenos_Aires, UTC-3) = 03:30Z
    const when = new Date('2026-06-10T03:30:00Z');
    const result = await service.evaluate(baseInput({ when }));
    expect(result.winner).not.toBeNull();
  });

  it('rechaza la franja que cruza medianoche vista desde el mismo día temprano', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-midnight',
      discountType: DiscountType.FIXED,
      discountAmountCents: 300,
      daysOfWeek: [2], // martes
      startTime: '22:00:00',
      endTime: '02:00:00',
    });
    // Martes 2026-06-09 00:30 local (America/Argentina/Buenos_Aires, UTC-3) = 03:30Z
    const when = new Date('2026-06-09T03:30:00Z');
    const result = await service.evaluate(baseInput({ when }));
    expect(result.winner).toBeNull();
  });

  it('rechaza el cupón vencido', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-expired',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      validTo: new Date('2020-01-01T00:00:00Z'),
    });
    const result = await service.evaluate(
      baseInput({ couponCode: 'TEST-EVAL-expired' }),
    );
    expect(result.couponRejectionReason).toBe('expired');
  });

  it('rechaza el cupón inactivo', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-inactive',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      active: false,
    });
    const result = await service.evaluate(
      baseInput({ couponCode: 'TEST-EVAL-inactive' }),
    );
    expect(result.couponRejectionReason).toBe('inactive');
  });

  it('rechaza el cupón que todavía no arrancó', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-not-yet',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      validFrom: new Date('2030-01-01T00:00:00Z'),
    });
    const result = await service.evaluate(
      baseInput({ couponCode: 'TEST-EVAL-not-yet' }),
    );
    expect(result.couponRejectionReason).toBe('not_yet_valid');
  });

  it('rechaza el cupón cuyo límite total está agotado y no cuenta los liberados', async () => {
    const couponId = await seedCoupon({
      code: 'TEST-EVAL-total-limit',
      discountType: DiscountType.FIXED,
      discountAmountCents: 500,
      usageLimitTotal: 1,
    });
    // Un canje liberado no cuenta contra el límite: el cupón sigue disponible.
    await seedRedemption(couponId, otherUserId, new Date());
    const stillAvailable = await service.evaluate(
      baseInput({ couponCode: 'TEST-EVAL-total-limit' }),
    );
    expect(stillAvailable.couponRejectionReason).toBeNull();

    // Un canje vivo sí cuenta: con usage_limit_total = 1, el cupón se agota.
    await seedRedemption(couponId, otherUserId, null);
    const exhausted = await service.evaluate(
      baseInput({ couponCode: 'TEST-EVAL-total-limit' }),
    );
    expect(exhausted.couponRejectionReason).toBe('usage_limit_total_reached');
  });

  it('rechaza el cupón cuyo límite por usuario está agotado solo para ese usuario', async () => {
    const couponId = await seedCoupon({
      code: 'TEST-EVAL-per-user-limit',
      discountType: DiscountType.FIXED,
      discountAmountCents: 500,
      usageLimitPerUser: 1,
    });
    await seedRedemption(couponId, userId, null);

    const forSameUser = await service.evaluate(
      baseInput({ userId, couponCode: 'TEST-EVAL-per-user-limit' }),
    );
    expect(forSameUser.couponRejectionReason).toBe(
      'usage_limit_per_user_reached',
    );

    const forOtherUser = await service.evaluate(
      baseInput({ userId: otherUserId, couponCode: 'TEST-EVAL-per-user-limit' }),
    );
    expect(forOtherUser.couponRejectionReason).toBeNull();
  });

  it('devuelve not_found para un código que no existe', async () => {
    const result = await service.evaluate(
      baseInput({ couponCode: 'TEST-EVAL-does-not-exist' }),
    );
    expect(result.couponRejectionReason).toBe('not_found');
  });

  it('un cupón válido cuyo descuento calculado da 0 es no_discount, no un rechazo', async () => {
    await seedCoupon({
      code: 'TEST-EVAL-no-discount',
      discountType: DiscountType.FREE_DELIVERY,
    });
    const result = await service.evaluate(
      baseInput({ deliveryFeeCents: 0, couponCode: 'TEST-EVAL-no-discount' }),
    );
    expect(result.couponRejectionReason).toBe('no_discount');
    expect(result.winner).toBeNull();
  });

  it('activePromotions devuelve solo las vigentes en ese momento', async () => {
    await seedPromotion({
      name: 'TEST-EVAL-active-now',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      daysOfWeek: ALL_DAY_ALL_WEEK.daysOfWeek,
      startTime: '00:00:00',
      endTime: '23:59:59',
    });
    await seedPromotion({
      name: 'TEST-EVAL-not-active-now',
      discountType: DiscountType.FIXED,
      discountAmountCents: 100,
      daysOfWeek: [0], // domingo solamente; WHEN es miércoles
      startTime: '00:00:00',
      endTime: '23:59:59',
    });

    const result = await service.activePromotions(WHEN);
    const names = result.map((p) => p.name);
    expect(names).toContain('TEST-EVAL-active-now');
    expect(names).not.toContain('TEST-EVAL-not-active-now');
  });
});
