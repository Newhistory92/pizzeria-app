import { io } from 'socket.io-client';
import type { OrderDto } from '../orders/types';

/**
 * Estado de la conexión de socket de cocina.
 *
 * `rejected` (token vencido/sin permiso, o rol sin acceso a la sala
 * `kitchen`) obliga a re-loguear: NO tiene sentido reintentar la conexión
 * con el mismo token. `disconnected` (red caída) sí amerita reintentar —
 * ver el comentario de `connectKitchenSocket` sobre cómo se distinguen.
 */
export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'rejected';

/**
 * Forma exacta de `StockAlertPayload` en
 * `backend/src/modules/realtime/orders.gateway.ts`. Las cantidades viajan
 * como `string` (columnas `numeric(10,3)`, que el driver `pg` siempre
 * devuelve así) — se muestran tal cual; si hace falta compararlas,
 * `Number(...)` explícito.
 */
export interface StockLowEvent {
  ingredientId: string;
  name: string;
  stockQuantity: string;
  minStock: string;
}

export interface KitchenSocketHandlers {
  onOrderNew(o: OrderDto): void;
  onOrderUpdated(o: OrderDto): void;
  onStatus(o: OrderDto): void;
  onStockLow(e: StockLowEvent): void;
  onConnectionChange(s: ConnectionState): void;
}

/** Ack de `subscribe:kitchen` (`handleSubscribeKitchen` en el gateway). */
interface SubscribeAck {
  ok: boolean;
}

/**
 * Un `connect_error` cuyo mensaje matchea esto es un rechazo de
 * autenticación (token vencido/inválido/ausente), no un problema de red
 * transitorio. Sólo importa si el backend llega a validar el handshake con
 * un middleware de Socket.IO (`io.use`) que corte la conexión antes de que
 * complete — hoy `OrdersGateway.handleConnection` no usa ese mecanismo (ver
 * más abajo), así que esta rama es forward-looking más que algo que el
 * backend actual dispare.
 */
const AUTH_ERROR_PATTERN = /auth|token|jwt/i;

/**
 * Razón fija que Socket.IO (no este backend) le pasa al handler `disconnect`
 * del cliente cuando es el SERVIDOR el que llama `socket.disconnect()` —
 * nunca cuando la conexión se cae sola. Ruling del controller, confirmado
 * leyendo los cinco `socket.disconnect(true)` de
 * `OrdersGateway.handleConnection` (sin token, token inválido, rol
 * revocado) y de `disconnectRevokedStaff` (sweep periódico de personal dado
 * de baja): los cinco son, sin excepción, un rechazo de autenticación o
 * autorización — no hay ningún `disconnect(true)` del lado servidor por un
 * motivo benigno en ese archivo. Por eso esta razón sí es una señal
 * confiable de `'rejected'`, a diferencia de cualquier otra razón
 * (`'transport close'`, `'ping timeout'`, `'io client disconnect'`, etc.),
 * que es caída de red o cierre del propio cliente.
 */
const SERVER_DISCONNECT_REASON = 'io server disconnect';

/**
 * Conecta al gateway de pedidos (`backend/src/modules/realtime/orders.gateway.ts`),
 * se suscribe a la sala `kitchen` (sólo admin/staff) y traduce cada evento
 * del backend a su handler. Devuelve la función para desconectar y dejar de
 * notificar.
 *
 * Cómo se clasifica cada estado:
 * - `connecting`: se reporta de entrada, antes de cualquier respuesta del
 *   servidor.
 * - `connected`: el handshake conectó Y el ack de `subscribe:kitchen`
 *   aceptó (`{ ok: true }`).
 * - `rejected`: el ack de `subscribe:kitchen` rechazó (`{ ok: false }` —
 *   rol sin acceso a la sala, p. ej. `customer`/`rider`); un `connect_error`
 *   cuyo mensaje es de autenticación (`AUTH_ERROR_PATTERN`, forward-looking,
 *   ver más arriba); o un `disconnect` con razón
 *   `SERVER_DISCONNECT_REASON` — hoy, contra el backend real, ésta es la
 *   única forma en que un token vencido/inválido/revocado se ve del lado
 *   cliente (ver nota más abajo). En cualquier caso implica re-loguear, no
 *   reintentar.
 * - `disconnected`: un `disconnect` con cualquier otra razón, o un
 *   `connect_error` que no matchea `AUTH_ERROR_PATTERN` — red caída u otro
 *   problema transitorio, se reintenta.
 *
 * Nota de discrepancia (ver reporte de la Task 3, y el ruling del
 * controller tras esa nota): el backend actual NO emite `connect_error`
 * para un token inválido/vencido/ausente — `OrdersGateway.handleConnection`
 * corre después de que el handshake ya completó, y corta con
 * `socket.disconnect(true)`. Eso es exactamente lo que
 * `SERVER_DISCONNECT_REASON` capta: Socket.IO le pasa al cliente la razón
 * fija `'io server disconnect'` sólo cuando es el servidor el que cuelga
 * la conexión, nunca en una caída de red.
 */
export function connectKitchenSocket(
  token: string,
  handlers: KitchenSocketHandlers,
): () => void {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? '';
  const socket = io(baseUrl, { auth: { token }, transports: ['websocket'] });

  handlers.onConnectionChange('connecting');

  function handleConnect(): void {
    socket.emit('subscribe:kitchen', (ack: SubscribeAck) => {
      handlers.onConnectionChange(ack?.ok ? 'connected' : 'rejected');
    });
  }

  function handleConnectError(error: Error): void {
    handlers.onConnectionChange(AUTH_ERROR_PATTERN.test(error?.message ?? '') ? 'rejected' : 'disconnected');
  }

  function handleDisconnect(reason: string): void {
    handlers.onConnectionChange(reason === SERVER_DISCONNECT_REASON ? 'rejected' : 'disconnected');
  }

  function handleOrderNew(order: OrderDto): void {
    handlers.onOrderNew(order);
  }

  function handleOrderUpdated(order: OrderDto): void {
    handlers.onOrderUpdated(order);
  }

  function handleStatus(order: OrderDto): void {
    handlers.onStatus(order);
  }

  function handleStockLow(event: StockLowEvent): void {
    handlers.onStockLow(event);
  }

  socket.on('connect', handleConnect);
  socket.on('connect_error', handleConnectError);
  socket.on('disconnect', handleDisconnect);
  socket.on('kitchen:order-new', handleOrderNew);
  socket.on('kitchen:order-updated', handleOrderUpdated);
  socket.on('order:status', handleStatus);
  socket.on('stock:low', handleStockLow);

  return () => {
    socket.off('connect', handleConnect);
    socket.off('connect_error', handleConnectError);
    socket.off('disconnect', handleDisconnect);
    socket.off('kitchen:order-new', handleOrderNew);
    socket.off('kitchen:order-updated', handleOrderUpdated);
    socket.off('order:status', handleStatus);
    socket.off('stock:low', handleStockLow);
    socket.disconnect();
  };
}
