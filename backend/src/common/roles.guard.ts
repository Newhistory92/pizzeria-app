import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import type { FastifyRequest } from 'fastify';
import { loadEnv } from '../config/env';
import { UserRole } from '../modules/auth/entities/user.entity';
import { StaffWhitelistService } from '../modules/auth/staff-whitelist.service';
import { ROLES_KEY } from './roles.decorator';

/** Lo que `AuthService.issueAccessToken` firma en cada JWT. */
export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
}

/** Augmenta el request de Fastify con el usuario autenticado que deja la guard. */
export interface AuthenticatedRequest extends FastifyRequest {
  user: AccessTokenPayload;
}

/**
 * Guard de autenticación + autorización por rol.
 *
 * 1. Valida el JWT del header `Authorization: Bearer <token>`.
 * 2. Si el handler tiene `@Roles(...)`, exige que el rol del token esté en
 *    esa lista.
 * 3. Punto central de Task 4: si el rol del token NO es `customer`, vuelve a
 *    consultar `staff_allowed_emails` (vía `StaffWhitelistService`, nunca
 *    cacheado) en cada request, y rechaza con 403 si la fila ya no está
 *    activa. Así un empleado dado de baja pierde el acceso en el acto, en
 *    vez de seguir entrando hasta que su JWT venza (hasta 12hs). A un
 *    `customer` nunca se le hace esta consulta extra: su acceso no depende
 *    de la lista blanca.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly env = loadEnv();

  constructor(
    private readonly reflector: Reflector,
    private readonly staffWhitelist: StaffWhitelistService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const payload = this.verifyToken(request);

    if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(payload.role)) {
      throw new ForbiddenException('No tenés permiso para acceder a este recurso');
    }

    if (payload.role !== UserRole.CUSTOMER) {
      const currentRole = await this.staffWhitelist.resolveRole(payload.email);
      if (currentRole === null) {
        throw new ForbiddenException('El acceso de personal fue revocado');
      }
    }

    request.user = payload;
    return true;
  }

  private verifyToken(request: FastifyRequest): AccessTokenPayload {
    const header = request.headers['authorization'];
    const token = typeof header === 'string' ? header.replace(/^Bearer\s+/i, '') : undefined;

    if (!token) {
      throw new UnauthorizedException('Falta el token de acceso');
    }

    try {
      return jwt.verify(token, this.env.JWT_SECRET) as AccessTokenPayload;
    } catch {
      throw new UnauthorizedException('Token de acceso inválido');
    }
  }
}
