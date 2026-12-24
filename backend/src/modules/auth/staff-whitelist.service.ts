import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StaffAllowedEmail } from './entities/staff-allowed-email.entity';
import { UserRole } from './entities/user.entity';

export interface CreateStaffAllowedEmailInput {
  email: string;
  role: UserRole;
  invitedBy?: string | null;
}

export interface UpdateStaffAllowedEmailInput {
  active?: boolean;
  role?: UserRole;
}

@Injectable()
export class StaffWhitelistService {
  constructor(
    @InjectRepository(StaffAllowedEmail)
    private readonly staffAllowedEmails: Repository<StaffAllowedEmail>,
  ) {}

  /**
   * Resuelve el rol de personal vigente para un email, o `null` si el email
   * no está en la lista blanca o su fila está desactivada.
   *
   * Es la única fuente de verdad para "¿este email tiene acceso de personal
   * en este momento?" — tanto `AuthService.loginWithGoogle` (al emitir el
   * rol del usuario) como `RolesGuard` (al revalidar en cada request para
   * roles no-`customer`) dependen de que esta consulta golpee la base cada
   * vez, sin resultados cacheados: es lo que hace que dar de baja a un
   * empleado corte su acceso de inmediato en vez de esperar a que venza su
   * JWT.
   */
  async resolveRole(email: string): Promise<UserRole | null> {
    const normalized = email.toLowerCase();
    const row = await this.staffAllowedEmails.findOne({
      where: { email: normalized, active: true },
    });
    return row ? row.role : null;
  }

  async list(): Promise<StaffAllowedEmail[]> {
    return this.staffAllowedEmails.find({ order: { createdAt: 'ASC' } });
  }

  /** Búsqueda case-insensitive (columna `citext`) usada para el chequeo de duplicado. */
  async findByEmail(email: string): Promise<StaffAllowedEmail | null> {
    const normalized = email.toLowerCase();
    return this.staffAllowedEmails.findOne({ where: { email: normalized } });
  }

  async create(input: CreateStaffAllowedEmailInput): Promise<StaffAllowedEmail> {
    const email = input.email.toLowerCase();
    const created = this.staffAllowedEmails.create({
      email,
      role: input.role,
      invitedBy: input.invitedBy ?? null,
      active: true,
    });
    return this.staffAllowedEmails.save(created);
  }

  /** Reemplaza a `setActive`: ahora también permite cambiar `role`. */
  async update(
    email: string,
    input: UpdateStaffAllowedEmailInput,
  ): Promise<StaffAllowedEmail | null> {
    const normalized = email.toLowerCase();
    const row = await this.staffAllowedEmails.findOne({ where: { email: normalized } });
    if (!row) {
      return null;
    }
    if (input.active !== undefined) {
      row.active = input.active;
    }
    if (input.role !== undefined) {
      row.role = input.role;
    }
    return this.staffAllowedEmails.save(row);
  }
}
