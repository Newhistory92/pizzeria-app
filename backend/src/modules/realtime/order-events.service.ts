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
 * socket roto, un fallo de Expo, o cualquier otro fallo al emitir/notificar
 * se loguea y nunca propaga. El estado ya está confirmado en la base; no hay
 * nada que una excepción acá pueda (ni deba) revertir.
 */
@Injectable()
export class OrderEventsService {
  private readonly logger = new Logger(OrderEventsService.name);

  constructor(
    private readonly gateway: OrdersGateway,
    private readonly orderPush: OrderPushService,
  ) {}

  async emitStatusChanged(order: OrderDto, customerUserId: string): Promise<void> {
    try {
      this.gateway.emitToOrder(order.id, 'order:status', order);

      if (order.status === OrderStatus.PENDING_ACCEPTANCE) {
        this.gateway.emitToKitchen('kitchen:order-new', order);
      } else {
        this.gateway.emitToKitchen('kitchen:order-updated', order);
      }

      await this.orderPush.notifyStatusChanged(order, customerUserId);
    } catch (error) {
      this.logger.warn(
        `No se pudo emitir el cambio de estado del pedido ${order.id} ` +
          `(dueño ${customerUserId}) a "${order.status}": ${(error as Error).message}. ` +
          `El cambio de estado ya está commiteado en la base; un socket roto no lo revierte.`,
      );
    }
  }
}
