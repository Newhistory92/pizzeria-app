import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../orders/entities/order.entity';
import type { OrderDto } from '../orders/orders.service';
import {
  EXPO_PUSH_CLIENT,
  ExpoPushClient,
  ExpoPushMessage,
} from './expo-push.client';

interface PushCopy {
  title: string;
  /** Algunos estados (`on_the_way`) necesitan datos del pedido en el cuerpo. */
  body: (order: OrderDto) => string;
}

/**
 * Copy exacto por estado (plan, Task 6): texto literal que no se puede
 * inventar ni paraphrasear. Un estado que no está acá (p. ej. `ready`,
 * `pending_payment`) no genera push — a propósito, no es un olvido: ver el
 * comentario de `notifyStatusChanged`.
 */
const PUSH_COPY_BY_STATUS: Partial<Record<OrderStatus, PushCopy>> = {
  [OrderStatus.PENDING_ACCEPTANCE]: {
    title: 'Recibimos tu pago',
    body: () => 'Tu pedido está esperando que la pizzería lo confirme.',
  },
  [OrderStatus.ACCEPTED]: {
    title: '¡Tu pedido está en marcha!',
    body: () => 'Ya lo estamos preparando.',
  },
  [OrderStatus.ON_THE_WAY]: {
    title: 'Tu pedido salió para allá',
    body: (order) =>
      `Llega en ${order.etaMinMinutes} a ${order.etaMaxMinutes} minutos.`,
  },
  [OrderStatus.DELIVERED]: {
    title: '¡Que lo disfrutes!',
    body: () => 'Tu pedido fue entregado.',
  },
  [OrderStatus.REJECTED]: {
    title: 'No pudimos tomar tu pedido',
    body: () => 'La pizzería no pudo aceptarlo. Si pagaste, te devolvemos la plata.',
  },
  [OrderStatus.CANCELLED]: {
    title: 'Tu pedido fue cancelado',
    body: () => 'Si ya habías pagado, te devolvemos la plata.',
  },
  [OrderStatus.EXPIRED]: {
    title: 'Tu pedido venció',
    body: () => 'No llegó el pago en 30 minutos. Podés volver a pedir cuando quieras.',
  },
};

/** `device_tokens` activos del dueño del pedido, columnas snake_case. */
interface DeviceTokenRow {
  expo_push_token: string;
}

/** Valor de `ExpoPushTicket.error` que indica, según la doc de Expo, que el token ya no sirve. */
const DEVICE_NOT_REGISTERED = 'DeviceNotRegistered';

/**
 * Envía la notificación push correspondiente a un cambio de
 * `orders.status`. `ready` (y cualquier otro estado fuera de
 * `PUSH_COPY_BY_STATUS`) no manda nada a propósito: al cliente le importa
 * cuando el pedido sale, no cuando está sobre el mostrador, y un push de más
 * por pedido es justo lo que hace que la gente apague las notificaciones.
 *
 * `OrderEventsService.emitStatusChanged` (Task 3) la llama después de emitir
 * por socket, pasándole derecho el `customerUserId` que ya recibió como
 * parámetro — no vuelve a buscarlo.
 *
 * Todo el cuerpo corre envuelto en try/catch que loguea y no propaga: un
 * fallo de Expo (caído, token inválido, lo que sea) no debe romper la
 * emisión del socket ni, mucho menos, la transición de estado que ya está
 * commiteada en la base. Esto es además de (no en lugar de) que el caller
 * también la invoca dentro de su propio try/catch.
 */
@Injectable()
export class OrderPushService {
  private readonly logger = new Logger(OrderPushService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EXPO_PUSH_CLIENT) private readonly expoPushClient: ExpoPushClient,
  ) {}

  async notifyStatusChanged(order: OrderDto, customerUserId: string): Promise<void> {
    try {
      const copy = PUSH_COPY_BY_STATUS[order.status];
      if (!copy) {
        return;
      }

      const tokens: DeviceTokenRow[] = await this.dataSource.query(
        `select expo_push_token from device_tokens where user_id = $1 and active = true`,
        [customerUserId],
      );
      if (tokens.length === 0) {
        return;
      }

      const messages: ExpoPushMessage[] = tokens.map((token) => ({
        to: token.expo_push_token,
        title: copy.title,
        body: copy.body(order),
        data: { orderId: order.id },
      }));

      const tickets = await this.expoPushClient.send(messages);

      await this.deactivateUnregisteredTokens(tokens, tickets);
    } catch (error) {
      this.logger.warn(
        `No se pudo enviar el push del pedido ${order.id} (dueño ${customerUserId}) ` +
          `a "${order.status}": ${(error as Error).message}.`,
      );
    }
  }

  /**
   * Da de baja (`active = false`) cada token cuyo ticket vino con
   * `error === 'DeviceNotRegistered'` — es lo que la doc de Expo indica
   * hacer, y para lo que existe la columna `active`. Cualquier otro error de
   * ticket (`MessageRateExceeded`, etc.) no toca el token: puede ser
   * transitorio.
   */
  private async deactivateUnregisteredTokens(
    tokens: DeviceTokenRow[],
    tickets: Awaited<ReturnType<ExpoPushClient['send']>>,
  ): Promise<void> {
    const toDeactivate = tickets
      .map((ticket, index) =>
        ticket.status === 'error' && ticket.error === DEVICE_NOT_REGISTERED
          ? tokens[index]?.expo_push_token
          : null,
      )
      .filter((token): token is string => token !== null && token !== undefined);

    if (toDeactivate.length === 0) {
      return;
    }

    await this.dataSource.query(
      `update device_tokens set active = false where expo_push_token = any($1)`,
      [toDeactivate],
    );
  }
}
