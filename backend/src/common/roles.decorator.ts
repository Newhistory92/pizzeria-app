import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../modules/auth/entities/user.entity';

/** Key de metadata donde `@Roles(...)` guarda los roles permitidos, leída por `RolesGuard`. */
export const ROLES_KEY = 'roles';

/**
 * Restringe un handler (o controller entero) a los roles indicados.
 * Requiere `RolesGuard` aplicado vía `@UseGuards(RolesGuard)` — el decorator
 * sólo adjunta metadata, no hace cumplir nada por sí mismo. Un handler con
 * `RolesGuard` pero sin `@Roles(...)` sigue exigiendo un JWT válido (y, para
 * roles no-`customer`, la revalidación contra la lista blanca); simplemente
 * no filtra por rol específico — "cualquier usuario autenticado".
 */
export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
