import { io, type Socket } from 'socket.io-client';

import { API_BASE_URL, getAuthToken } from '@/lib/api/client';
import type { OrderDto } from '@/types/api';

/**
 * Task 5 de la rebanada 3 (seguimiento): wrapper fino sobre
 * `socket.io-client` para la sala en vivo de un pedido. El gateway del
 * backend (`backend/src/modules/realtime/orders.gateway.ts`) autentica por
 * `socket.handshake.auth.token` — no por header HTTP — así que el token va
 * en `auth`, no en `apiFetch`.
 *
 * No decide *cuándo* conectarse: asume que ya hay sesión y que corresponde
 * abrir el socket ahora. Task 6 es quien llama a `subscribeToOrder` en el
 * momento justo (sesión hidratada, pedido vivo).
 */

export interface OrderSocketHandlers {
  onOrder: (order: OrderDto) => void;
  onConnectionChange?: (connected: boolean) => void;
}

interface SubscribeAck {
  ok: boolean;
}

/**
 * Conecta al namespace por defecto de `API_BASE_URL`, se suscribe a la sala
 * del pedido y entrega cada `order:status` a `handlers.onOrder`.
 *
 * Las salas de Socket.IO no sobreviven a una reconexión: el servidor ve un
 * socket nuevo en cada handshake, así que `subscribe:order` se reemite en
 * todo `connect`, incluido el primero. Si el ack vuelve con `ok: false` —el
 * pedido no es de este cliente, id equivocado o no es el dueño— el socket se
 * cierra y no se reintenta: no hay nada más que escuchar en esa sala.
 *
 * El retorno cierra el socket; lo usa quien llama para desconectar al salir
 * de la pantalla de seguimiento.
 */
export function subscribeToOrder(orderId: string, handlers: OrderSocketHandlers): () => void {
  const socket: Socket = io(API_BASE_URL, {
    auth: { token: getAuthToken() },
  });

  socket.on('connect', () => {
    handlers.onConnectionChange?.(true);
    socket.emit('subscribe:order', { orderId }, (ack: SubscribeAck) => {
      if (!ack.ok) {
        socket.close();
      }
    });
  });

  socket.on('disconnect', () => {
    handlers.onConnectionChange?.(false);
  });

  socket.on('order:status', (order: OrderDto) => {
    handlers.onOrder(order);
  });

  return () => {
    socket.close();
  };
}
