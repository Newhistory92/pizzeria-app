import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OrderStatus } from './entities/order.entity';
import { OrdersService } from './orders.service';

/**
 * Job de expiración de pagos pendientes (Task 11): "un `pending_payment`
 * expira a los 30 minutos por un job programado. Nada queda colgado para
 * siempre."
 *
 * `expires_at` lo fija `OrdersService.createOrder` (Task 8) a `created_at +
 * 30 minutos`, sólo para el camino de Mercado Pago — un pedido en efectivo
 * nace con `expires_at = null` y nunca es candidato acá.
 *
 * `expireStalePendingPayments` hace dos pasos separados a propósito:
 *
 * 1. Selecciona los ids candidatos (`status = 'pending_payment' and
 *    expires_at <= now`) con una lectura simple, SIN lock — el lock real
 *    pasa a estar en el paso 2, dentro de `transition()`.
 * 2. Llama a `OrdersService.transition(id, EXPIRED, null)` UNO POR UNO (no
 *    en batch) para que cada expiración pase por la misma máquina de
 *    estados que el resto del sistema (Task 6) y deje su propia fila de
 *    `order_status_history`, con `changed_by_user_id = null` porque lo
 *    dispara el sistema, no un admin/staff humano.
 *
 * La corrida que este diseño anticipa (ver el comentario de
 * `PaymentsService.attemptTransition`, Task 9): el webhook de Mercado Pago
 * puede estar aprobando el MISMO pedido justo cuando este job lo toma como
 * candidato. No hace falta ningún lock nuevo para resolver esa carrera —
 * `transition()` ya toma `select ... for update` sobre la fila ANTES de
 * revalidar su estado (`lockForTransition`, Task 10): quien llegue segundo
 * (este job o el webhook) encuentra el pedido ya movido por el otro y
 * `canTransition` rechaza la transición con `ConflictException`. El pedido
 * termina SIEMPRE en un solo estado consistente (`expired` o
 * `pending_acceptance`, nunca los dos ni algo intermedio) — nunca pago y
 * expirado a la vez.
 *
 * Por esto el `catch` de acá adentro del loop es necesario: perder esa
 * carrera para un pedido particular (`ConflictException`) — o cualquier
 * otro fallo puntual de un id del batch — no debe abortar el resto de la
 * corrida; se loguea y se sigue con el siguiente candidato. El valor que
 * devuelve el método es la cantidad REAL de pedidos que esta llamada
 * expiró, no la cantidad de candidatos que encontró (un candidato que
 * perdió la carrera no cuenta).
 */
@Injectable()
export class OrderExpiryService {
  private readonly logger = new Logger(OrderExpiryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly orders: OrdersService,
  ) {}

  /**
   * El reloj del job en sí: no se testea (el brief es explícito: "el reloj
   * del job no se testea"). Este método no hace nada más que invocar
   * `expireStalePendingPayments` con la hora actual — todo lo que hay para
   * probar vive en ese método, que los tests llaman directo.
   */
  @Cron('*/5 * * * *')
  async handleExpiryCron(): Promise<void> {
    await this.expireStalePendingPayments(new Date());
  }

  /**
   * Expira todo `pending_payment` cuyo `expires_at` ya pasó. Devuelve
   * cuántos pedidos expiró de verdad (no cuántos candidatos encontró).
   */
  async expireStalePendingPayments(now: Date): Promise<number> {
    const candidates: Array<{ id: string }> = await this.dataSource.query(
      `select id from orders where status = $1 and expires_at <= $2`,
      [OrderStatus.PENDING_PAYMENT, now],
    );

    let expiredCount = 0;
    for (const { id } of candidates) {
      try {
        await this.orders.transition(id, OrderStatus.EXPIRED, null);
        expiredCount++;
      } catch (error) {
        // Un candidato que perdió la carrera contra el webhook (u otro
        // fallo puntual de este id) no debe abortar el resto del batch: se
        // loguea y se sigue con el siguiente.
        this.logger.warn(
          `No se pudo expirar el pedido ${id}: ${(error as Error).message}. ` +
            `Probablemente ya avanzó por otra vía (por ejemplo el webhook de ` +
            `Mercado Pago, Task 9) justo antes de esta corrida. Se sigue con ` +
            `el resto del batch.`,
        );
      }
    }
    return expiredCount;
  }
}
