import { UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { UserRole } from '../modules/auth/entities/user.entity';

/** Lo que `AuthService.issueAccessToken` firma en cada JWT. */
export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
}

/**
 * Verifica un JWT de acceso contra `secret` y devuelve su payload.
 *
 * Extraído de `RolesGuard.verifyToken` (antes privado y duplicado) para que
 * cualquier punto de entrada que necesite autenticar un JWT de la app —hoy
 * HTTP vía `RolesGuard`, y el gateway de Socket.IO desde este mismo
 * commit— comparta una única implementación. Lanza `UnauthorizedException`
 * con el mismo mensaje que antes lanzaba `RolesGuard` para no cambiar el
 * comportamiento observable de ningún endpoint HTTP existente.
 */
export function verifyAccessToken(token: string, secret: string): AccessTokenPayload {
  try {
    return jwt.verify(token, secret) as AccessTokenPayload;
  } catch {
    throw new UnauthorizedException('Token de acceso inválido');
  }
}
