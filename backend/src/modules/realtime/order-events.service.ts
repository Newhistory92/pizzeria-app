import { Injectable, Logger } from '@nestjs/common';
import { OrderStatus } from '../orders/entities/order.entity';
import type { OrderDto } from '../orders/orders.service';
import { OrderPushService } from '../notifications/order-push.service';
import { OrdersGateway } from './orders.gateway';

/**
 * Único emisor de eventos de tiempo real sobre cambios de `orders.status`
 * (Task 3). Lo llaman los tres caminos que de verdad escriben esa columna
 * (`OrdersService.transition` — que a su vez cubre el job de expiración y el
 * webhook de Mercado Pago, que pasan por `transition` internamente —, el
 * camino en efectivo de `OrdersService.createOrder`, y
 * `PaymentsService.refundOrder`), siempre DESPUÉS de que la transacción de
 * cada uno ya hizo commit: el cambio de estado es un hecho consumado antes
 * de que este servicio intente avisar a nadie.
 *
 * `OrdersGateway.emitToOrder`/`emitToKitchen` son los dos únicos puntos de
 * salida de socket — nada más en el sistema los llama. Este servicio es el
 * único cliente de esos dos métodos. Desde Task 6, también es el único
 * cliente de `OrderPushService.notifyStatusChanged`: el mismo único punto de
 * emisión del plan vale tanto para los sockets como para el push al cliente.
 *
 * Todo el cuerpo de `emitStatusChanged` corre envuelto en try/catch: un
 * socket roto o cualquier otro fallo al emitir se loguea y nunca propaga. El
 * estado ya está confirmado en la base; no hay nada que una excepción acá
 * pueda (ni deba) revertir.
 *
 * Final review, Important 1: el push NO se espera acá. `notifyStatusChanged`
 * pega un fetch a Expo sin límite de latencia propio más allá del timeout de
 * `ExpoPushHttpClient.sendBatch` (final review, mismo finding) — un Expo
 * lento, no caído, bastaba para colgar la respuesta HTTP de los tres
 * caminos reales que llaman a este método (`transition`, el camino en
 * efectivo de `createOrder`, `refundOrder`). Se dispara "fire-and-forget"
 * (sin `await`, con `void`) después del socket, que sigue sin cambios. Esto
 * es seguro porque todo el cuerpo de `notifyStatusChanged` ya corre en su
 * propio try/catch que loguea y nunca propaga (Task 6) — una llamada que no
 * puede tirar sincrónicamente y traga sus propios rechazos async no puede
 * generar un unhandled rejection. De yapa, decoupla el push de un fallo del
 * socket: antes, si `emitToOrder`/`emitToKitchen` tiraba, el push ni se
 * intentaba (mismo try/catch, socket primero); ahora un socket roto ya no le
 * impide al cliente recibir su notificación.
 */
@Injectable()
export class OrderEventsService {
  private readonly logger = new Logger(OrderEventsService.name);

  constructor(
    private readonly gateway: OrdersGateway,
    private readonly orderPush: OrderPushService,
  ) {}

  /**
   * `sendPush` (default `true`) controla sólo el push — el socket emite
   * siempre, sin condición. Final review, Important 2: el camino en
   * efectivo de `OrdersService.createOrder` nace en `pending_acceptance` sin
   * haber cobrado nada todavía, y el copy de ese estado ("Recibimos tu
   * pago") es el de la OTRA forma de llegar a `pending_acceptance` — la
   * aprobación del webhook de Mercado Pago. La resolución adoptada es saltar
   * el push entero en ese único call site, no reescribir el copy general
   * (que sigue siendo correcto para el webhook). `sendPush: false` existe
   * para que ese call site (y sólo ése) pueda optar afuera.
   */
  async emitStatusChanged(
    order: OrderDto,
    customerUserId: string,
    sendPush = true,
  ): Promise<void> {
    try {
      this.gateway.emitToOrder(order.id, 'order:status', order);

      if (order.status === OrderStatus.PENDING_ACCEPTANCE) {
        this.gateway.emitToKitchen('kitchen:order-new', order);
      } else {
        this.gateway.emitToKitchen('kitchen:order-updated', order);
      }
    } catch (error) {
      this.logger.warn(
        `No se pudo emitir el cambio de estado del pedido ${order.id} ` +
          `(dueño ${customerUserId}) a "${order.status}": ${(error as Error).message}. ` +
          `El cambio de estado ya está commiteado en la base; un socket roto no lo revierte.`,
      );
    }

    if (sendPush) {
      void this.orderPush.notifyStatusChanged(order, customerUserId);
    }
  }
}
