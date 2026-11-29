import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { AccessTokenPayload, verifyAccessToken } from '../../common/access-token';
import { loadEnv } from '../../config/env';
import { UserRole } from '../auth/entities/user.entity';
import { StaffWhitelistService } from '../auth/staff-whitelist.service';

/** Mismo augment que `AuthenticatedRequest` hace para Fastify, pero para un socket. */
export interface AuthenticatedSocket extends Socket {
  data: { user: AccessTokenPayload };
}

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
 */
@WebSocketGateway({ cors: { origin: true } })
export class OrdersGateway implements OnGatewayConnection {
  private readonly logger = new Logger(OrdersGateway.name);
  private readonly env = loadEnv();

  constructor(private readonly staffWhitelist: StaffWhitelistService) {}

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
}
