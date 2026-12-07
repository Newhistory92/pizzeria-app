import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { DiscountOrigin } from './entities/order-discount.entity';

/**
 * La forma de ESCRITURA de un descuento, con el id de origen. Distinta a
 * propósito de `AppliedDiscountDto` (Task 4, en `orders.service.ts`), que es
 * la forma de RESPUESTA y no expone `sourceId`: el cliente no necesita el id
 * de la promo ni del cupón, solo el nombre con el que se le aplicó. No son
 * un duplicado.
 */
export interface AppliedDiscount {
  origin: DiscountOrigin;
  sourceId: string | null;
  labelSnapshot: string;
  amountCents: number;
}

/**
 * Inserta las filas de `order_discounts` de un pedido (Task 5): el
 * descuento competitivo (promoción, cupón, u honrado de cotización) y/o el
 * del premio de fidelidad, ya decididos por `OrdersService.createOrder`.
 * Servicio chico y sin estado a propósito, para que esa orquestación (el
 * candado de `coupons`, el honrado de la cotización, el consumo del cupón)
 * no tenga que escribir SQL de inserción inline — mismo criterio que
 * separar `CombosService`/`DiscountEvaluatorService` de `OrdersService`.
 *
 * SQL crudo parametrizado vía el `manager` de la transacción del pedido
 * (nunca un `Repository<OrderDiscount>`), convención del proyecto para
 * escrituras de negocio.
 */
@Injectable()
export class OrderDiscountsService {
  async insertForOrder(
    manager: EntityManager,
    orderId: string,
    discounts: AppliedDiscount[],
  ): Promise<void> {
    for (const discount of discounts) {
      await manager.query(
        `insert into order_discounts (order_id, origin, source_id, label_snapshot, amount_cents)
         values ($1, $2, $3, $4, $5)`,
        [
          orderId,
          discount.origin,
          discount.sourceId,
          discount.labelSnapshot,
          discount.amountCents,
        ],
      );
    }
  }

  /**
   * Task 7: devuelve el uso del cupón de un pedido que murió sin completar
   * la venta (cancelado/rechazado/expirado — nunca `delivered`, ver
   * `OrdersService.writeTransition`). Libera TODAS las redenciones vivas
   * del pedido (en la práctica, a lo sumo una: `createOrder` nunca aplica
   * más de un cupón por pedido) marcando `released_at`, lo que las saca del
   * conteo de `DiscountEvaluatorService.evaluate` (`where released_at is
   * null`) y libera el cupo de `usage_limit_total`/`usage_limit_per_user`.
   *
   * Idempotente por construcción: la guardia `released_at is null` hace
   * que una segunda llamada (p. ej. si algún día algo más vuelve a invocar
   * esto sobre el mismo pedido) no encuentre filas para tocar, sin
   * necesidad de leer nada antes de escribir.
   *
   * `order_discounts` (la fila de descuento competitivo que SÍ se mostró al
   * cliente) no se toca acá a propósito: un pedido muerto no es una venta,
   * y el reporte financiero (Task 9) sólo suma `order_discounts` de
   * pedidos con estado de venta — la fila queda como constancia histórica
   * de lo que se había cotizado, aunque el cupón que la generó ya esté
   * libre para otro pedido.
   */
  async releaseCouponForOrder(
    manager: EntityManager,
    orderId: string,
  ): Promise<void> {
    await manager.query(
      `update coupon_redemptions set released_at = now()
        where order_id = $1 and released_at is null`,
      [orderId],
    );
  }
}
