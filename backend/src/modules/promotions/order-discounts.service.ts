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
}
