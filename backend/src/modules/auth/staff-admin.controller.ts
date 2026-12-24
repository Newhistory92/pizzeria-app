import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { StaffAllowedEmail } from './entities/staff-allowed-email.entity';
import { UserRole } from './entities/user.entity';
import { StaffWhitelistService } from './staff-whitelist.service';

interface CreateStaffEmailRequest {
  email: string;
  role: UserRole;
}

interface UpdateStaffEmailRequest {
  active?: boolean;
  role?: UserRole;
}

/** Roles de personal asignables desde el ABM; `customer` nunca se invita acá. */
const STAFF_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.STAFF, UserRole.RIDER];

/** Forma básica `algo@algo.algo` — sin pretender RFC 5322 completo. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Administración de la lista blanca de personal. Todo endpoint acá exige
 * rol `admin` vía `@Roles('admin')` + `RolesGuard` — ni `staff` ni `rider`
 * pueden invitar o dar de baja a otros empleados.
 */
@Controller('admin/staff-emails')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class StaffAdminController {
  constructor(private readonly staffWhitelist: StaffWhitelistService) {}

  @Get()
  async list(): Promise<StaffAllowedEmail[]> {
    return this.staffWhitelist.list();
  }

  @Post()
  async create(
    @Body() body: CreateStaffEmailRequest,
    @Req() request: AuthenticatedRequest,
  ): Promise<StaffAllowedEmail> {
    this.assertEmail(body?.email);
    this.assertStaffRole(body?.role);

    const normalized = body.email.toLowerCase();
    const existing = await this.staffWhitelist.findByEmail(normalized);
    if (existing) {
      throw new ConflictException(
        `El email "${normalized}" ya está en la lista blanca de personal`,
      );
    }

    return this.staffWhitelist.create({
      email: body.email,
      role: body.role,
      invitedBy: request.user.email,
    });
  }

  @Patch(':email')
  async update(
    @Param('email') email: string,
    @Body() body: UpdateStaffEmailRequest,
  ): Promise<StaffAllowedEmail> {
    if (body?.active === undefined && body?.role === undefined) {
      throw new BadRequestException(
        'Hay que mandar al menos uno de: active, role',
      );
    }
    if (body.active !== undefined && typeof body.active !== 'boolean') {
      throw new BadRequestException('active debe ser boolean');
    }
    if (body.role !== undefined) {
      this.assertStaffRole(body.role);
    }

    const updated = await this.staffWhitelist.update(email, {
      active: body.active,
      role: body.role,
    });
    if (!updated) {
      throw new NotFoundException('Email no encontrado en la lista blanca');
    }
    return updated;
  }

  private assertEmail(value: unknown): asserts value is string {
    if (typeof value !== 'string' || !EMAIL_PATTERN.test(value)) {
      throw new BadRequestException('email inválido');
    }
  }

  private assertStaffRole(value: unknown): asserts value is UserRole {
    if (typeof value !== 'string' || !STAFF_ROLES.includes(value as UserRole)) {
      throw new BadRequestException(
        `role debe ser uno de: ${STAFF_ROLES.join(', ')}`,
      );
    }
  }
}
