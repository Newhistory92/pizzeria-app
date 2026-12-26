import 'dotenv/config';
import { dataSource } from '../src/database/data-source';
import { currentBusinessDate } from '../src/modules/finance/business-day';
import { FinanceService } from '../src/modules/finance/finance.service';
import { MarketingSummaryService } from '../src/modules/promotions/marketing-summary.service';

const TZ = 'America/Argentina/Buenos_Aires';
const CUTOFF_HOUR = 6;

/**
 * Task 4 del plan de dashboard de marketing: `MarketingSummaryService`, el
 * resumen por período de día comercial que tiene que cerrar exacto contra
 * `FinanceService.descuentosPorCausaLine` (mismo criterio de ventana/estado,
 * ver el comentario de la clase). Lógica pura de lectura (nunca escribe), así
 * que esta suite instancia ambos servicios directamente contra el
 * `dataSource` real — mismo patrón liviano que `discount-evaluator.e2e-spec.ts`:
 * no hace falta levantar `AppModule` ni Fastify.
 *
 * `store_settings` se deja en los mismos valores que `finance-report.e2e-spec.ts`
 * (misma fila singleton, compartida entre specs): nunca un valor inventado.
 *
 * Cada ventana usada por una aserción EXACTA es su propia fecha futura,
 * exclusiva de este archivo y distinta entre tests cuando dos tests no
 * pueden compartir ventana (p. ej. los tres tests de `combos`, cuya regla
 * "null vs []" es sensible a qué más haya en la misma ventana) — ninguna
 * coincide con las fechas forzadas de otros specs e2e (ver
 * `finance-report.e2e-spec.ts`, `orders-history.e2e-spec.ts`).
 *
 * Aislamiento: `promotions`/`coupons`/`loyalty_rewards` no son datos de
 * ventana (la regla "activo aparece siempre" los trae sin filtrar por
 * fecha), así que CUALQUIER fila de esas tablas creada por un test anterior
 * seguiría apareciendo en `summary.rows` de los tests siguientes si no se
 * limpiara — de ahí el prefijo `TEST-MKT-` y el borrado en `afterEach`. Los
 * pedidos (y todo lo que cuelga de ellos vía `ON DELETE CASCADE`:
 * `order_discounts`, `order_combos`, `order_items`) se borran por id.
 */
describe('Resumen de marketing (e2e)', () => {
  let financeService: FinanceService;
  let service: MarketingSummaryService;

  let customerId: string;
  let addressId: string;
  let zoneId: string;
  /** Pedido-ancla para FKs que exigen un `order_id` válido sin atarlo a ninguna ventana de test. */
  let anchorOrderId: string;

  const SQUARE_MKT =
    'POLYGON((-70.005 15.001, -70.005 15.005, -70.001 15.005, -70.001 15.001, -70.005 15.001))';

  const createdOrderIds: string[] = [];
  const createdComboIds: string[] = [];

  const randomKey = (): string => Math.random().toString(36).slice(2, 10);

  /** Pedido-venta (estado `accepted`, cuenta como venta) con `created_at` forzado a la ventana del test. */
  const crearPedidoVenta = async (
    createdAt: string,
    discountTotalCents = 0,
  ): Promise<string> => {
    const [order] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,null,$4,$5,$6,10,20,'accepted',1000,0,$7,$8,'cash',$9,null)
       returning id`,
      [
        customerId,
        addressId,
        'Av. Marketing 123',
        15.003,
        -70.003,
        zoneId,
        discountTotalCents,
        1000 + discountTotalCents,
        `mkt-${randomKey()}`,
      ],
    );
    await dataSource.query(`update orders set created_at = $1 where id = $2`, [
      createdAt,
      order.id,
    ]);
    createdOrderIds.push(order.id);
    return order.id;
  };

  const insertarDescuento = async (
    orderId: string,
    origin: string,
    sourceId: string | null,
    labelSnapshot: string,
    amountCents: number,
  ): Promise<void> => {
    await dataSource.query(
      `insert into order_discounts (order_id, origin, source_id, label_snapshot, amount_cents)
       values ($1, $2, $3, $4, $5)`,
      [orderId, origin, sourceId, labelSnapshot, amountCents],
    );
  };

  const insertarOrderCombo = async (
    orderId: string,
    comboId: string,
    nameSnapshot: string,
    unitPriceCents: number,
    quantity: number,
  ): Promise<void> => {
    await dataSource.query(
      `insert into order_combos (order_id, combo_id, combo_name_snapshot, unit_price_snapshot_cents, quantity)
       values ($1, $2, $3, $4, $5)`,
      [orderId, comboId, nameSnapshot, unitPriceCents, quantity],
    );
  };

  /** Línea "pre-Task 2": combo expandido en `order_items` sin ninguna fila en `order_combos`. */
  const insertarOrderItemLegacyCombo = async (orderId: string): Promise<void> => {
    await dataSource.query(
      `insert into order_items (order_id, size_name_snapshot, crust_name_snapshot, unit_price_snapshot_cents, combo_name_snapshot, quantity)
       values ($1, 'Grande', 'Comun', 0, 'TEST-MKT-combo-legacy', 1)`,
      [orderId],
    );
  };

  const seedCombo = async (priceCents: number): Promise<{ id: string; name: string }> => {
    const name = `TEST-MKT-combo-${randomKey()}`;
    const [combo] = await dataSource.query(
      `insert into combos (name, price_cents, active) values ($1, $2, true) returning id`,
      [name, priceCents],
    );
    createdComboIds.push(combo.id);
    return { id: combo.id, name };
  };

  const renombrarCombo = async (comboId: string, name: string): Promise<void> => {
    await dataSource.query(`update combos set name = $1 where id = $2`, [name, comboId]);
  };

  const seedPromotion = async (overrides: {
    active?: boolean;
  } = {}): Promise<{ id: string; name: string }> => {
    const name = `TEST-MKT-promo-${randomKey()}`;
    const [row] = await dataSource.query(
      `insert into promotions
        (name, discount_type, discount_percent, discount_amount_cents, days_of_week, start_time, end_time, active)
       values ($1,'fixed',null,500,'{0,1,2,3,4,5,6}','00:00:00','23:59:59',$2)
       returning id`,
      [name, overrides.active ?? true],
    );
    return { id: row.id, name };
  };

  const seedCoupon = async (overrides: {
    active?: boolean;
  } = {}): Promise<{ id: string; code: string }> => {
    const code = `TEST-MKT-coupon-${randomKey()}`;
    const [row] = await dataSource.query(
      `insert into coupons
        (code, discount_type, discount_percent, discount_amount_cents, min_order_amount_cents, active)
       values ($1,'fixed',null,300,0,$2)
       returning id`,
      [code, overrides.active ?? true],
    );
    return { id: row.id, code };
  };

  const seedLoyaltyReward = async (overrides: {
    active?: boolean;
  } = {}): Promise<{ id: string; name: string }> => {
    const name = `TEST-MKT-reward-${randomKey()}`;
    const [row] = await dataSource.query(
      `insert into loyalty_rewards (name, stamps_required, description, active)
       values ($1, 10, 'Premio de test', $2)
       returning id`,
      [name, overrides.active ?? true],
    );
    return { id: row.id, name };
  };

  const seedCouponRedemption = async (
    couponId: string,
    releasedAt: Date | null,
  ): Promise<void> => {
    await dataSource.query(
      `insert into coupon_redemptions (coupon_id, user_id, order_id, released_at)
       values ($1, $2, $3, $4)`,
      [couponId, customerId, anchorOrderId, releasedAt],
    );
  };

  beforeAll(async () => {
    await dataSource.initialize();
    financeService = new FinanceService(dataSource);
    service = new MarketingSummaryService(dataSource, financeService);

    // Misma fila singleton que `finance-report.e2e-spec.ts`: se deja en los
    // mismos valores reales, nunca inventados, para no pisar otro spec e2e
    // corriendo en la misma base.
    await dataSource.query(
      `update store_settings set report_day_cutoff_hour = $1, timezone = $2 where id = 1`,
      [CUTOFF_HOUR, TZ],
    );

    const s = randomKey();
    const [customer] = await dataSource.query(
      `insert into users (role, email, google_id, name)
       values ('customer', $1, $2, 'Test Marketing')
       returning id`,
      [`mkt-customer-${s}@gmail.com`, `g-mkt-customer-${s}`],
    );
    customerId = customer.id;

    const [zone] = await dataSource.query(
      `insert into delivery_zones
        (name, polygon, delivery_fee_cents, eta_min_minutes, eta_max_minutes, active)
       values ('Zona marketing', ST_SetSRID(ST_GeomFromText($1), 4326), 0, 10, 20, true)
       returning id`,
      [SQUARE_MKT],
    );
    zoneId = zone.id;

    const [address] = await dataSource.query(
      `insert into addresses (user_id, label, lat, lng, formatted_address, delivery_zone_id)
       values ($1, 'Casa', 15.003, -70.003, 'Av. Marketing 123', $2)
       returning id`,
      [customerId, zoneId],
    );
    addressId = address.id;

    const [anchor] = await dataSource.query(
      `insert into orders (
         user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
         address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
         status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
         payment_method, idempotency_key, expires_at
       ) values ($1,$2,$3,null,$4,$5,$6,10,20,'accepted',1000,0,0,1000,'cash',$7,null)
       returning id`,
      [customerId, addressId, 'Av. Marketing Ancla', 15.003, -70.003, zoneId, `mkt-anchor-${s}`],
    );
    anchorOrderId = anchor.id;
  });

  afterEach(async () => {
    if (createdOrderIds.length > 0) {
      // `order_discounts`/`order_combos`/`order_items` tienen `ON DELETE
      // CASCADE` hacia `orders` (ver sus migraciones): borrar el pedido
      // alcanza para limpiar todo lo que cuelga de él.
      await dataSource.query(`delete from orders where id = any($1)`, [
        createdOrderIds,
      ]);
      createdOrderIds.length = 0;
    }
    // `coupon_redemptions` cuelga de `coupons` con FK `RESTRICT`: hay que
    // borrarlas antes que los cupones de este test.
    await dataSource.query(
      `delete from coupon_redemptions where coupon_id in (select id from coupons where code like 'TEST-MKT-%')`,
    );
    await dataSource.query(`delete from coupons where code like 'TEST-MKT-%'`);
    await dataSource.query(`delete from promotions where name like 'TEST-MKT-%'`);
    await dataSource.query(`delete from loyalty_rewards where name like 'TEST-MKT-%'`);
    if (createdComboIds.length > 0) {
      // Los pedidos (y sus `order_combos`) ya se borraron arriba, así que
      // `combos` queda sin referencias y se puede borrar sin violar la FK
      // `RESTRICT` de `order_combos.combo_id`.
      await dataSource.query(`delete from combos where id = any($1)`, [
        createdComboIds,
      ]);
      createdComboIds.length = 0;
    }
  });

  afterAll(async () => {
    await dataSource.query(`delete from orders where id = $1`, [anchorOrderId]);
    await dataSource.query(`delete from addresses where id = $1`, [addressId]);
    await dataSource.query(`delete from delivery_zones where id = $1`, [zoneId]);
    await dataSource.query(`delete from users where id = $1`, [customerId]);
    await dataSource.destroy();
  });

  it('el total coincide con el desglose por causa de Finanzas para la misma ventana', async () => {
    const dia = '2034-04-18';
    // `source_id` tiene que ser el id REAL de una promo/cupón/premio — a
    // diferencia de `quote_honor`, que nunca tiene fuente (ver el comentario
    // de la clase sobre por qué no hay `DELETE` físico de estos recursos: un
    // `source_id` de este tipo siempre resuelve a una fila real).
    const promo = await seedPromotion({ active: true });
    const cupon = await seedCoupon({ active: true });
    const premio = await seedLoyaltyReward({ active: true });

    const pedidoA = await crearPedidoVenta(`${dia}T15:00:00Z`, 500);
    await insertarDescuento(pedidoA, 'promotion', promo.id, promo.name, 500);

    const pedidoB = await crearPedidoVenta(`${dia}T15:00:00Z`, 8300);
    await insertarDescuento(pedidoB, 'coupon', cupon.id, cupon.code, 300);
    await insertarDescuento(pedidoB, 'loyalty_reward', premio.id, premio.name, 8000);

    const pedidoC = await crearPedidoVenta(`${dia}T15:00:00Z`, 200);
    await insertarDescuento(pedidoC, 'quote_honor', null, 'Cotización respetada', 200);

    const summary = await service.summary('daily', dia);
    const report = await financeService.report('daily', dia);

    expect(summary.totalResignedCents).toBe(report.ventas.discountTotalCents);
    expect(summary.totalResignedCents).toBe(9000);
  });

  it('lista una promo activa sin uso en el período con cero', async () => {
    const promo = await seedPromotion({ active: true });

    const summary = await service.summary('daily', '2034-04-19');
    const row = summary.rows.find((r) => r.sourceId === promo.id);

    expect(row).toMatchObject({
      kind: 'promotion',
      resignedCents: 0,
      orderCount: 0,
      active: true,
    });
  });

  it('omite una promo inactiva sin movimiento en el período', async () => {
    const promo = await seedPromotion({ active: false });

    const summary = await service.summary('daily', '2034-04-19');

    expect(summary.rows.find((r) => r.sourceId === promo.id)).toBeUndefined();
  });

  it('incluye una promo inactiva que sí tuvo movimiento en el período', async () => {
    const dia = '2034-04-20';
    const promo = await seedPromotion({ active: true });
    const pedido = await crearPedidoVenta(`${dia}T15:00:00Z`, 500);
    await insertarDescuento(pedido, 'promotion', promo.id, promo.name, 500);
    // Se apagó DESPUÉS de usarse dentro de la ventana.
    await dataSource.query(`update promotions set active = false where id = $1`, [promo.id]);

    const summary = await service.summary('daily', dia);
    const row = summary.rows.find((r) => r.sourceId === promo.id);

    expect(row).toMatchObject({ active: false, resignedCents: 500, orderCount: 1 });
  });

  it('cuenta sólo las redenciones vivas en el consumido de vida del cupón', async () => {
    const cupon = await seedCoupon({ active: true });
    await seedCouponRedemption(cupon.id, null);
    await seedCouponRedemption(cupon.id, null);
    await seedCouponRedemption(cupon.id, new Date()); // liberada por cancelación

    const summary = await service.summary('daily', '2034-04-21');
    const row = summary.rows.find((r) => r.sourceId === cupon.id);

    expect(row?.lifetimeUsed).toBe(2);
  });

  it('separa quote_honor del cupón cuyo descuento reemplazó', async () => {
    const dia = '2034-04-22';
    const cupon = await seedCoupon({ active: true });
    // El cupón nunca ganó realmente (lo honrado le ganó): ninguna fila de
    // `order_discounts` con origin='coupon' para este cupón en la ventana.
    const pedido = await crearPedidoVenta(`${dia}T15:00:00Z`, 1200);
    await insertarDescuento(pedido, 'quote_honor', null, 'Cotización respetada', 1200);

    const summary = await service.summary('daily', dia);
    const fila = summary.rows.find((r) => r.sourceId === cupon.id);
    const honor = summary.rows.find((r) => r.kind === 'quote_honor');

    expect(fila).toMatchObject({ resignedCents: 0, orderCount: 0, active: true });
    expect(honor).toMatchObject({ resignedCents: 1200, orderCount: 1, sourceId: null, active: null });

    const resto = summary.rows
      .filter((r) => r !== fila && r !== honor)
      .reduce((acc, r) => acc + r.resignedCents, 0);
    expect(summary.totalResignedCents).toBe(
      (fila?.resignedCents ?? 0) + (honor?.resignedCents ?? 0) + resto,
    );
  });

  it('devuelve combos en null cuando hay líneas de combo pero ninguna fila de order_combos', async () => {
    const dia = '2034-04-23';
    const pedido = await crearPedidoVenta(`${dia}T15:00:00Z`);
    await insertarOrderItemLegacyCombo(pedido);

    const summary = await service.summary('daily', dia);

    expect(summary.combos).toBeNull();
  });

  it('devuelve un array vacío cuando no hay ninguna evidencia de combos en la ventana', async () => {
    const summary = await service.summary('daily', '2034-04-24');

    expect(summary.combos).toEqual([]);
  });

  it('devuelve los combos agrupados por id con unidades y facturación', async () => {
    const dia = '2034-04-25';
    const combo = await seedCombo(1000);
    const pedidoA = await crearPedidoVenta(`${dia}T15:00:00Z`);
    await insertarOrderCombo(pedidoA, combo.id, combo.name, 1000, 2);
    const pedidoB = await crearPedidoVenta(`${dia}T15:00:00Z`);
    await insertarOrderCombo(pedidoB, combo.id, combo.name, 1000, 1);

    const summary = await service.summary('daily', dia);

    expect(summary.combos).toContainEqual(
      expect.objectContaining({ comboId: combo.id, unitsSold: 3, revenueCents: 3000 }),
    );
  });

  it('no parte la fila de un combo renombrado', async () => {
    const dia = '2034-04-26';
    const combo = await seedCombo(1000);
    const pedidoA = await crearPedidoVenta(`${dia}T15:00:00Z`);
    await insertarOrderCombo(pedidoA, combo.id, combo.name, 1000, 1);

    await renombrarCombo(combo.id, 'TEST-MKT-combo-renombrado');

    const pedidoB = await crearPedidoVenta(`${dia}T15:00:00Z`);
    await insertarOrderCombo(pedidoB, combo.id, 'TEST-MKT-combo-renombrado', 1000, 1);

    const summary = await service.summary('daily', dia);
    const filas = summary.combos?.filter((c) => c.comboId === combo.id) ?? [];

    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      name: 'TEST-MKT-combo-renombrado',
      unitsSold: 2,
      revenueCents: 2000,
    });
  });

  it('currentBusinessDate siempre es el día comercial en curso, no la fecha pedida', async () => {
    // Fecha explícita bien distinta de "hoy": si el campo de la respuesta
    // la reflejara a ELLA (en vez de al día comercial real), este test lo
    // detecta sin depender de qué día sea "hoy" en el momento de correrlo.
    const diaPedido = '2034-04-27';
    const hoyEsperado = currentBusinessDate(new Date(), TZ, CUTOFF_HOUR);

    const summary = await service.summary('daily', diaPedido);

    expect(summary.currentBusinessDate).not.toBe(diaPedido);
    expect(summary.currentBusinessDate).toBe(hoyEsperado);
    // La ventana resuelta sí tiene que seguir siendo la fecha pedida: el
    // fix no puede filtrar por "hoy" cuando se pasó una fecha explícita.
    expect(summary.period).toEqual({ kind: 'daily', from: diaPedido, to: diaPedido });
  });
});
