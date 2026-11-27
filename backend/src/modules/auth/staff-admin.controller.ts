import {
  Body,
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
  active: boolean;
}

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
    return this.staffWhitelist.create({
      email: body.email,
      role: body.role,
      invitedBy: request.user.email,
    });
  }

  @Patch(':email')
  async setActive(
    @Param('email') email: string,
    @Body() body: UpdateStaffEmailRequest,
  ): Promise<StaffAllowedEmail> {
    const updated = await this.staffWhitelist.setActive(email, body.active);
    if (!updated) {
      throw new NotFoundException('Email no encontrado en la lista blanca');
    }
    return updated;
  }
}
