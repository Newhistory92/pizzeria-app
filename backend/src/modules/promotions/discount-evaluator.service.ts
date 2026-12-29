import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DateTime } from 'luxon';
import { DiscountOrigin } from './entities/order-discount.entity';
import { DiscountType } from './entities/promotion.entity';

export type CouponRejectionReason =
  | 'not_found'
  | 'inactive'
  | 'not_yet_valid'
  | 'expired'
  | 'min_order_not_met'
  | 'usage_limit_total_reached'
  | 'usage_limit_per_user_reached'
  | 'no_discount';

export interface EvaluatedDiscount {
  origin: DiscountOrigin.PROMOTION | DiscountOrigin.COUPON;
  sourceId: string;
  labelSnapshot: string; // promotions.name | coupons.code
  amountCents: number; // > 0 siempre
  isFreeDelivery: boolean;
}

export interface DiscountEvaluatorInput {
  userId: string;
  subtotalCents: number; // completo, combos incluidos
  nonComboSubtotalCents: number;
  deliveryFeeCents: number; // ya resuelto por la regla del envío
  when: Date;
  couponCode?: string;
  manager?: EntityManager; // dentro de la transacción del pedido; si falta, this.dataSource
}

export interface DiscountEvaluation {
  winner: EvaluatedDiscount | null;
  couponRejectionReason: CouponRejectionReason | null;
}

export interface ActivePromotionDto {
  id: string;
  name: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  // `promotions` no tiene columna `max_discount_amount_cents` (sólo
  // `coupons` la tiene — ver `CouponRow` y `computeAmountCents`, que ya
  // pasa `null` a propósito para toda promoción). Siempre `null` acá; el
  // campo existe en el DTO para que el cliente (app móvil) pueda tratar
  // promociones y cupones con la misma forma sin un `if` por tipo.
  maxDiscountAmountCents: number | null;
  // Foto del banner (Task 9 del plan de marketing — vitrina de la app
  // móvil). `null` cuando la promoción no tiene foto cargada desde el
  // admin: el cliente (mobile) cae al aviso de sólo texto que ya mostraba.
  imageUrl: string | null;
  imageThumbUrl: string | null;
  /**
   * Producto al que lleva el banner en la app (Task de marketing: atar una
   * promoción a un producto puntual). `null` = lleva al menú general.
   */
  productId: string | null;
}

/** Fila cruda de `promotions`, tal como vuelve de `dataSource.query`. */
interface PromotionRow {
  id: string;
  name: string;
  discount_type: DiscountType;
  discount_percent: number | null;
  discount_amount_cents: number | null;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  image_url: string | null;
  image_thumb_url: string | null;
  product_id: string | null;
}

/** Fila cruda de `coupons`, tal como vuelve de `dataSource.query`. */
interface CouponRow {
  id: string;
  code: string;
  discount_type: DiscountType;
  discount_percent: number | null;
  discount_amount_cents: number | null;
  max_discount_amount_cents: number | null;
  min_order_amount_cents: number;
  usage_limit_per_user: number | null;
  usage_limit_total: number | null;
  valid_from: Date | null;
  valid_to: Date | null;
  active: boolean;
}

/** `store_settings` es un singleton (ver `StoreSettings`): siempre id = 1. */
const STORE_SETTINGS_ID = 1;

/**
 * Convierte una columna `time` de Postgres ("HH:MM" o "HH:MM:SS") a segundos
 * desde medianoche. Duplicado a propósito de `StoreHoursService` (mismas
 * cuatro líneas): el brief deja "compartir vs. duplicar" a criterio de quien
 * implemente, y una función privada de otro servicio no es importable.
 */
function timeToSeconds(time: string): number {
  const [hours, minutes, seconds] = time.split(':').map(Number);
  return hours * 3600 + minutes * 60 + (seconds || 0);
}

/**
 * Resuelve si un instante local (ya descompuesto en día de semana y segundos
 * desde medianoche) cae dentro de la franja `[startTime, endTime)` de una
 * promoción, para alguno de los días en `daysOfWeek`.
 *
 * Si `endSeconds > startSeconds` es una franja normal dentro del mismo día.
 * Si `endSeconds <= startSeconds` cruza medianoche: pertenece si el día local
 * está en `daysOfWeek` y ya pasó el horario de apertura, O si el día
 * ANTERIOR está en `daysOfWeek` y todavía no llegó el horario de cierre
 * (el remanente de la ventana que abrió ayer).
 */
function isWithinWindow(
  startTime: string,
  endTime: string,
  daysOfWeek: number[],
  localDow: number,
  previousDow: number,
  nowSeconds: number,
): boolean {
  const start = timeToSeconds(startTime);
  const end = timeToSeconds(endTime);
  const crossesMidnight = end <= start;

  if (!crossesMidnight) {
    return (
      nowSeconds >= start && nowSeconds < end && daysOfWeek.includes(localDow)
    );
  }

  return (
    (nowSeconds >= start && daysOfWeek.includes(localDow)) ||
    (nowSeconds < end && daysOfWeek.includes(previousDow))
  );
}

/**
 * Calcula el monto de un descuento (promoción o cupón) aplicando, en orden,
 * las seis reglas de plata del diseño:
 *
 *  1. `percent` → `floor(nonComboSubtotalCents * percent / 100)`.
 *  2. `fixed` → `discountAmountCents` tal cual.
 *  3. `free_delivery` → `deliveryFeeCents` tal cual.
 *  4. Tope de cupón `percent`: `min(monto, maxDiscountAmountCents)` si no es
 *     null (siempre null para promociones, que no tienen esa columna).
 *  5. Tope por tipo: un descuento de subtotal (percent/fixed) nunca supera
 *     `nonComboSubtotalCents`; un `free_delivery` nunca supera
 *     `deliveryFeeCents`.
 *  6. (Desempate, aplicado por el caller): con montos iguales gana la
 *     promoción; un monto 0 nunca gana.
 */
function computeAmountCents(
  discountType: DiscountType,
  discountPercent: number | null,
  discountAmountCents: number | null,
  maxDiscountAmountCents: number | null,
  nonComboSubtotalCents: number,
  deliveryFeeCents: number,
): number {
  if (discountType === DiscountType.FREE_DELIVERY) {
    return Math.min(deliveryFeeCents, deliveryFeeCents);
  }

  let amount: number;
  if (discountType === DiscountType.PERCENT) {
    amount = Math.floor(
      (nonComboSubtotalCents * (discountPercent ?? 0)) / 100,
    );
    if (maxDiscountAmountCents != null) {
      amount = Math.min(amount, maxDiscountAmountCents);
    }
  } else {
    amount = discountAmountCents ?? 0;
  }
  return Math.min(amount, nonComboSubtotalCents);
}

/**
 * Evaluador de descuentos: promociones vigentes por horario y cupón por
 * código, con las seis reglas de plata que decretan quién gana. Sólo lee —
 * nunca escribe ni bloquea nada — para que Task 4 (cotización), Task 5
 * (creación del pedido) y Task 8 (listado admin de promociones vigentes)
 * puedan llamarlo sin pisarse.
 *
 * Todo acceso a datos es SQL crudo vía `dataSource.query`/`manager.query`
 * (convención del proyecto para lógica de negocio, igual que
 * `PricingService`/`FinanceService`), nunca por `Repository<...>`.
 */
@Injectable()
export class DiscountEvaluatorService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async evaluate(input: DiscountEvaluatorInput): Promise<DiscountEvaluation> {
    const runner = input.manager ?? this.dataSource;
    const timezone = await this.readTimezone(runner);
    const { localDow, previousDow, nowSeconds } = this.resolveLocal(
      input.when,
      timezone,
    );

    const promotionRows = await this.matchingPromotions(
      runner,
      localDow,
      previousDow,
      nowSeconds,
    );

    const promotionCandidates = promotionRows
      .map((row) => ({
        row,
        amount: computeAmountCents(
          row.discount_type,
          row.discount_percent,
          row.discount_amount_cents,
          null,
          input.nonComboSubtotalCents,
          input.deliveryFeeCents,
        ),
      }))
      .filter((candidate) => candidate.amount > 0)
      // Empate entre promociones: gana la de mayor monto; si hay empate,
      // `name` ascendente (determinismo para los tests).
      .sort((a, b) => {
        if (b.amount !== a.amount) {
          return b.amount - a.amount;
        }
        return a.row.name.localeCompare(b.row.name);
      });

    const bestPromotion: EvaluatedDiscount | null =
      promotionCandidates.length > 0
        ? {
            origin: DiscountOrigin.PROMOTION,
            sourceId: promotionCandidates[0].row.id,
            labelSnapshot: promotionCandidates[0].row.name,
            amountCents: promotionCandidates[0].amount,
            isFreeDelivery:
              promotionCandidates[0].row.discount_type ===
              DiscountType.FREE_DELIVERY,
          }
        : null;

    let couponCandidate: EvaluatedDiscount | null = null;
    let couponRejectionReason: CouponRejectionReason | null = null;
    if (input.couponCode) {
      const result = await this.evaluateCoupon(runner, input);
      couponCandidate = result.candidate;
      couponRejectionReason = result.rejectionReason;
    }

    let winner: EvaluatedDiscount | null;
    if (bestPromotion && couponCandidate) {
      // Desempate: con montos iguales gana la promoción.
      winner =
        bestPromotion.amountCents >= couponCandidate.amountCents
          ? bestPromotion
          : couponCandidate;
    } else {
      winner = bestPromotion ?? couponCandidate;
    }

    return { winner, couponRejectionReason };
  }

  async activePromotions(when: Date): Promise<ActivePromotionDto[]> {
    const timezone = await this.readTimezone(this.dataSource);
    const { localDow, previousDow, nowSeconds } = this.resolveLocal(
      when,
      timezone,
    );
    const rows = await this.matchingPromotions(
      this.dataSource,
      localDow,
      previousDow,
      nowSeconds,
    );
    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        discountType: row.discount_type,
        discountPercent: row.discount_percent,
        discountAmountCents: row.discount_amount_cents,
        maxDiscountAmountCents: null,
        imageUrl: row.image_url,
        imageThumbUrl: row.image_thumb_url,
        productId: row.product_id,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async evaluateCoupon(
    runner: DataSource | EntityManager,
    input: DiscountEvaluatorInput,
  ): Promise<{
    candidate: EvaluatedDiscount | null;
    rejectionReason: CouponRejectionReason | null;
  }> {
    const [coupon]: CouponRow[] = await runner.query(
      `select id, code, discount_type, discount_percent, discount_amount_cents,
              max_discount_amount_cents, min_order_amount_cents,
              usage_limit_per_user, usage_limit_total, valid_from, valid_to, active
         from coupons
        where lower(code) = lower($1)`,
      [input.couponCode],
    );

    if (!coupon) {
      return { candidate: null, rejectionReason: 'not_found' };
    }
    if (!coupon.active) {
      return { candidate: null, rejectionReason: 'inactive' };
    }
    if (coupon.valid_from && input.when < new Date(coupon.valid_from)) {
      return { candidate: null, rejectionReason: 'not_yet_valid' };
    }
    if (coupon.valid_to && input.when > new Date(coupon.valid_to)) {
      return { candidate: null, rejectionReason: 'expired' };
    }
    // El mínimo de compra se mide contra el subtotal COMPLETO (combos
    // incluidos), no contra `nonComboSubtotalCents`.
    if (input.subtotalCents < coupon.min_order_amount_cents) {
      return { candidate: null, rejectionReason: 'min_order_not_met' };
    }

    const [{ total, perUser }]: Array<{ total: number; perUser: number }> =
      await runner.query(
        `select count(*)::int as total,
                count(*) filter (where user_id = $2)::int as "perUser"
           from coupon_redemptions
          where coupon_id = $1 and released_at is null`,
        [coupon.id, input.userId],
      );

    if (
      coupon.usage_limit_total != null &&
      total >= coupon.usage_limit_total
    ) {
      return { candidate: null, rejectionReason: 'usage_limit_total_reached' };
    }
    if (
      coupon.usage_limit_per_user != null &&
      perUser >= coupon.usage_limit_per_user
    ) {
      return {
        candidate: null,
        rejectionReason: 'usage_limit_per_user_reached',
      };
    }

    const amount = computeAmountCents(
      coupon.discount_type,
      coupon.discount_percent,
      coupon.discount_amount_cents,
      coupon.max_discount_amount_cents,
      input.nonComboSubtotalCents,
      input.deliveryFeeCents,
    );

    if (amount <= 0) {
      return { candidate: null, rejectionReason: 'no_discount' };
    }

    return {
      candidate: {
        origin: DiscountOrigin.COUPON,
        sourceId: coupon.id,
        labelSnapshot: coupon.code,
        amountCents: amount,
        isFreeDelivery: coupon.discount_type === DiscountType.FREE_DELIVERY,
      },
      rejectionReason: null,
    };
  }

  private async matchingPromotions(
    runner: DataSource | EntityManager,
    localDow: number,
    previousDow: number,
    nowSeconds: number,
  ): Promise<PromotionRow[]> {
    const rows: PromotionRow[] = await runner.query(
      `select id, name, discount_type, discount_percent, discount_amount_cents,
              days_of_week, start_time, end_time, image_url, image_thumb_url, product_id
         from promotions
        where active = true`,
    );
    return rows.filter((row) =>
      isWithinWindow(
        row.start_time,
        row.end_time,
        row.days_of_week,
        localDow,
        previousDow,
        nowSeconds,
      ),
    );
  }

  private async readTimezone(
    runner: DataSource | EntityManager,
  ): Promise<string> {
    const [row]: Array<{ timezone: string }> = await runner.query(
      `select timezone from store_settings where id = $1`,
      [STORE_SETTINGS_ID],
    );
    return row?.timezone ?? 'UTC';
  }

  private resolveLocal(
    when: Date,
    timezone: string,
  ): { localDow: number; previousDow: number; nowSeconds: number } {
    const local = DateTime.fromJSDate(when, { zone: timezone });
    // Convención de Postgres extract(dow): 0 = domingo ... 6 = sábado, igual
    // que `days_of_week` (ver `Promotion`). Luxon.weekday es ISO (1 = lunes
    // ... 7 = domingo); `% 7` lleva domingo (7) a 0 y deja el resto igual.
    const localDow = local.weekday % 7;
    const previousDow = (localDow + 6) % 7;
    const nowSeconds = local.hour * 3600 + local.minute * 60 + local.second;
    return { localDow, previousDow, nowSeconds };
  }
}
