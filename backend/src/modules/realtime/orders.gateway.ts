import { Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { AccessTokenPayload, verifyAccessToken } from '../../common/access-token';
import { loadEnv } from '../../config/env';
import { UserRole } from '../auth/entities/user.entity';
import { StaffWhitelistService } from '../auth/staff-whitelist.service';

/** Mismo augment que `AuthenticatedRequest` hace para Fastify, pero para un socket. */
export interface AuthenticatedSocket extends Socket {
  data: { user: AccessTokenPayload };
}

/**
 * Payload de `stock:low` (Task 4 del plan de stock por receta, ver
 * `emitStockAlert`). `stockQuantity`/`minStock` viajan como `string`: son
 * columnas `numeric(10,3)`, que el driver `pg` siempre devuelve como string
 * (mismo motivo que el comentario de `freezeConsumption` en
 * `InventoryService`), nunca como `number`.
 */
export interface StockAlertPayload {
  ingredientId: string;
  name: string;
  stockQuantity: string;
  minStock: string;
}

/**
 * Formato de UUID (sin atarse a una versión en particular, igual que
 * `orders.id`, generado por Postgres). Fix round 1 (Important 2 del
 * reviewer): `handleSubscribeOrder` usa `body.orderId` tal cual en una
 * consulta parametrizada, y un valor que no es un UUID hace que Postgres
 * tire `invalid input syntax for type uuid` — esa excepción la absorbe el
 * `WsProxy` de NestJS como un evento `'exception'` genérico, nunca como el
 * ack que el cliente está esperando, así que el `subscribe:order` se queda
 * colgado para siempre. Validar el formato ANTES de consultar evita que esa
 * excepción llegue a dispararse.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Gateway de Socket.IO para los eventos de pedidos en tiempo real (Task 2 y
 * Task 3 emiten sobre esta misma instancia).
 *
 * `handleConnection` autentica el handshake con el mismo criterio que
 * `RolesGuard` usa para HTTP: el JWT viaja en `socket.handshake.auth.token`
 * (no hay header `Authorization` en un handshake de WebSocket), se verifica
 * con `verifyAccessToken` (la misma función, el mismo secreto), y si el rol
 * no es `customer` se revalida contra la lista blanca de personal — un
 * empleado dado de baja pierde el acceso en el acto, igual que en HTTP. Como
 * un gateway no tiene una respuesta HTTP para devolver, cualquier fallo en
 * ese camino se resuelve desconectando el socket en vez de lanzar.
 *
 * Task 2 agrega las salas sobre esa misma conexión autenticada
 * (`subscribe:order`/`subscribe:kitchen`, ver `handleSubscribeOrder`/
 * `handleSubscribeKitchen`) y la baja en vivo de personal revocado
 * (`disconnectRevokedStaff`, con su `@Cron` cada minuto).
 */
@WebSocketGateway({ cors: { origin: true } })
export class OrdersGateway implements OnGatewayConnection {
  private readonly logger = new Logger(OrdersGateway.name);
  private readonly env = loadEnv();

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly staffWhitelist: StaffWhitelistService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async handleConnection(socket: Socket): Promise<void> {
    const token = socket.handshake.auth?.token as string | undefined;

    if (!token) {
      this.logger.warn('Conexión rechazada: falta el token de acceso');
      socket.disconnect(true);
      return;
    }

    let payload: AccessTokenPayload;
    try {
      payload = verifyAccessToken(token, this.env.JWT_SECRET);
    } catch {
      this.logger.warn('Conexión rechazada: token de acceso inválido');
      socket.disconnect(true);
      return;
    }

    // Todo lo que sigue puede lanzar (p. ej. `resolveRole` si se cae la
    // conexión a la base), y un gateway no tiene una respuesta HTTP para
    // devolver: cualquier excepción de aquí en adelante tiene que resolverse
    // desconectando el socket, nunca como una promesa rechazada sin manejar.
    try {
      // Mismo criterio que `RolesGuard`: a un `customer` nunca se le hace la
      // consulta extra a la lista blanca, su acceso no depende de ella.
      if (payload.role !== UserRole.CUSTOMER) {
        const currentRole = await this.staffWhitelist.resolveRole(payload.email);
        if (currentRole === null) {
          this.logger.warn('Conexión rechazada: el acceso de personal fue revocado');
          socket.disconnect(true);
          return;
        }
      }

      (socket as AuthenticatedSocket).data.user = payload;
    } catch (error) {
      this.logger.warn(
        `Conexión rechazada: error al validar el acceso de personal (${(error as Error).message})`,
      );
      socket.disconnect(true);
      return;
    }
  }

  /**
   * Sala del pedido `<id>`: según la matriz de permisos del diseño, entra el
   * `customer` dueño del pedido o el `rider` asignado a él — ambos se
   * revalidan cada vez contra `orders` (nunca cacheado, mismo criterio que
   * `StaffWhitelistService`), pero con UNA sola consulta que trae
   * `user_id` y `rider_id` en el mismo viaje (Task 4): se decide con el rol
   * cuál de las dos columnas comparar, en vez de dos consultas separadas
   * según la rama. Cualquier `admin`/`staff` entra a cualquier sala sin esa
   * consulta extra. La sala `kitchen` sigue sin admitir `rider` (ver
   * `handleSubscribeKitchen`): la matriz le da al repartidor sólo "los
   * propios" pedidos, no el kanban completo. Un pedido inexistente responde
   * lo mismo que uno ajeno (de otro cliente, o asignado a otro rider) — no
   * se distingue, por la misma razón que el plan 2 devuelve 404 y no 403 por
   * HTTP.
   *
   * Chequeo defensivo: `socket.data.user` lo pone `handleConnection`, pero
   * Socket.IO le manda el ack del handshake al cliente (que ya puede emitir
   * `subscribe:order`) antes de que `handleConnection` termine de correr —
   * un cliente podría, en teoría, ganarle la carrera. Este handler no asume
   * que `handleConnection` ya corrió: si falta `socket.data.user`, responde
   * `{ ok: false }` en vez de lanzar o colgarse.
   *
   * Mismo principio de "nunca colgar el ack" para `body.orderId`: un valor
   * que no tiene forma de UUID nunca llega a la consulta (fix round 1,
   * Important 2) — si llegara, Postgres tiraría y esa excepción nunca
   * dispara el ack (ver el comentario de `UUID_PATTERN`). Responde
   * `{ ok: false }`, igual que un pedido ajeno o inexistente — no se
   * distingue, misma razón de resistencia a enumeración que esos dos casos.
   *
   * Final review, Minor (bundled): `body?.orderId` (no `body.orderId`) — un
   * `subscribe:order` sin body (o `{}`) es el único caso que el fix round 1
   * no cubría. `body` indefinido hacía que leer `.orderId` tirase un
   * `TypeError` fuera del alcance del `UUID_PATTERN.test`, y ese `TypeError`
   * cuelga el ack exactamente igual que el caso que `UUID_PATTERN` ya
   * resuelve. `UUID_PATTERN.test(undefined)` ya devuelve `false` sin tirar,
   * así que el optional chaining alcanza para que este caso caiga al mismo
   * `{ ok: false }`.
   */
  @SubscribeMessage('subscribe:order')
  async handleSubscribeOrder(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { orderId: string },
  ): Promise<{ ok: boolean }> {
    const user = (socket as AuthenticatedSocket).data.user;
    if (!user) {
      return { ok: false };
    }

    if (!UUID_PATTERN.test(body?.orderId)) {
      return { ok: false };
    }

    if (user.role === UserRole.CUSTOMER || user.role === UserRole.RIDER) {
      const [row]: Array<{ user_id: string; rider_id: string | null }> =
        await this.dataSource.query(`select user_id, rider_id from orders where id = $1`, [
          body.orderId,
        ]);
      const ownerId = user.role === UserRole.CUSTOMER ? row?.user_id : row?.rider_id;
      if (!row || ownerId !== user.sub) {
        return { ok: false };
      }
    } else if (user.role !== UserRole.ADMIN && user.role !== UserRole.STAFF) {
      return { ok: false };
    }

    socket.join(`order:${body.orderId}`);
    return { ok: true };
  }

  /**
   * Sala `kitchen`: sólo `admin`/`staff`, mismo chequeo defensivo que
   * `handleSubscribeOrder` sobre `socket.data.user`.
   */
  @SubscribeMessage('subscribe:kitchen')
  handleSubscribeKitchen(@ConnectedSocket() socket: Socket): { ok: boolean } {
    const user = (socket as AuthenticatedSocket).data.user;
    if (!user || (user.role !== UserRole.ADMIN && user.role !== UserRole.STAFF)) {
      return { ok: false };
    }

    socket.join('kitchen');
    return { ok: true };
  }

  /**
   * Emite `event` a la sala del pedido `<orderId>` (Task 3). Sólo
   * `OrderEventsService` llama a este método — es el único emisor; ningún
   * otro código del sistema emite directo sobre `this.server`. `.to(room)`
   * sobre una sala vacía (nadie suscripto todavía) no tira, simplemente no
   * tiene destinatarios — no hace falta chequear si la sala existe antes.
   */
  emitToOrder(orderId: string, event: string, payload: unknown): void {
    this.server.to(`order:${orderId}`).emit(event, payload);
  }

  /**
   * Emite `event` a la sala `kitchen` (Task 3). Mismo criterio que
   * `emitToOrder`: sólo `OrderEventsService` llama a este método para los
   * eventos de pedidos — `emitStockAlert`, más abajo, es el emisor dedicado
   * de la alerta de stock mínimo (Task 4 del plan de stock por receta), con
   * su propio único cliente (`InventoryService`), así que este método ya no
   * es el único punto de emisión a la sala `kitchen` en general.
   */
  emitToKitchen(event: string, payload: unknown): void {
    this.server.to('kitchen').emit(event, payload);
  }

  /**
   * Alerta de stock mínimo (Task 4 del plan de stock por receta): emite
   * `stock:low` a la sala `kitchen` cuando un insumo cruza su mínimo al
   * descontarlo. Sólo `InventoryService` llama a este método — es su único
   * emisor, mismo criterio que `emitToOrder`/`emitToKitchen` documentan para
   * `OrderEventsService`. Método propio (no una reutilización de
   * `emitToKitchen`) para que ese invariante de único-cliente se mantenga
   * para cada método por separado.
   */
  emitStockAlert(payload: StockAlertPayload): void {
    this.server.to('kitchen').emit('stock:low', payload);
  }

  /**
   * Final review (Important, finding 1): sacar a UN repartidor puntual de
   * la sala de UN pedido puntual — usado por `OrdersService.assignRider`
   * cuando reasigna el pedido a otro repartidor. Sin esto, el repartidor
   * anterior se queda en `order:<id>` para siempre (hasta que su socket se
   * desconecte solo) y sigue recibiendo `order:status` de un pedido que ya
   * no es suyo, aunque el lado HTTP (`assertRiderAssigned`) ya lo rechace
   * en el acto — exactamente la regla "sólo los propios" que este plan
   * entero existe para hacer cumplir.
   *
   * `fetchSockets()` (no `this.server.sockets.sockets`, que
   * `disconnectRevokedStaff` sí usa): esa es la forma soportada de Socket.IO
   * para listar los sockets de una sala en particular en vez de todos los
   * conectados al server. Compara `socket.data.user.sub` (no `socket.id`):
   * un mismo repartidor puede tener más de un socket abierto (dos
   * pestañas/dispositivos), y los dos tienen que salir de la sala, no sólo
   * el primero que matchee.
   */
  async leaveOrderRoom(orderId: string, riderUserId: string): Promise<void> {
    const sockets = await this.server.in(`order:${orderId}`).fetchSockets();
    for (const socket of sockets) {
      if ((socket.data as AuthenticatedSocket['data'])?.user?.sub === riderUserId) {
        await socket.leave(`order:${orderId}`);
      }
    }
  }

  /**
   * Cada minuto, desconecta los sockets de personal (`role !== customer`)
   * cuyo acceso fue revocado desde que se conectaron — un `customer` nunca
   * depende de la lista blanca, así que nunca es candidato. El reloj en sí
   * no se testea (mismo criterio que `OrderExpiryService.handleExpiryCron`):
   * todo lo que hay para probar vive en `disconnectRevokedStaff`.
   */
  @Cron('* * * * *')
  async handleRevokedStaffCron(): Promise<void> {
    await this.disconnectRevokedStaff();
  }

  /**
   * Recorre los sockets conectados cuyo rol no es `customer`, revalida cada
   * email contra la lista blanca (`StaffWhitelistService.resolveRole`, nunca
   * cacheada) y desconecta los que ya no están activos. Devuelve cuántos
   * sockets desconectó de verdad — no cuántos candidatos encontró, mismo
   * criterio que `OrderExpiryService.expireStalePendingPayments`. Un rol que
   * `resolveRole` resuelve distinto del que tenía al conectarse (no `null`,
   * sino otro rol de personal) no se maneja acá — está fuera de alcance de
   * este task, sólo la baja total de la lista blanca.
   *
   * Fix round 1 (Important 1 del reviewer): cada candidato se revalida
   * dentro de su propio try/catch, mismo patrón que
   * `expireStalePendingPayments` — si `resolveRole` tira para uno (p. ej. un
   * hiccup transitorio de la base), se loguea y se sigue con el resto de los
   * sockets conectados en vez de abortar el sweep entero y dejar a todos los
   * demás sin revisar hasta el próximo minuto.
   */
  async disconnectRevokedStaff(): Promise<number> {
    let disconnected = 0;
    for (const socket of this.server.sockets.sockets.values()) {
      const user = (socket as AuthenticatedSocket).data.user;
      if (!user || user.role === UserRole.CUSTOMER) {
        continue;
      }

      try {
        const currentRole = await this.staffWhitelist.resolveRole(user.email);
        if (currentRole === null) {
          socket.disconnect(true);
          disconnected++;
        }
      } catch (error) {
        this.logger.warn(
          `No se pudo revalidar el acceso de personal del socket ${socket.id} ` +
            `(${user.email}): ${(error as Error).message}. Se sigue con el resto ` +
            `del sweep.`,
        );
      }
    }
    return disconnected;
  }
}
