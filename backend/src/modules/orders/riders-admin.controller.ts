import { BadRequestException, Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { RiderDto, RidersService } from './riders.service';

interface CreateRiderRequestBody {
  userId?: unknown;
  vehicleType?: unknown;
}

interface UpdateRiderRequestBody {
  vehicleType?: unknown;
  available?: unknown;
}

/**
 * ABM de repartidores (Task 2 del plan de fundaciones del dashboard).
 *
 * `GET` queda abierto a `admin`+`staff` (`@Roles(...)` a nivel de clase):
 * cocina necesita el listado para elegir a quién asignar un pedido desde
 * `OrdersAdminController.assignRider`, mismo criterio de lectura que
 * `OrdersAdminController.list`/`OrdersHistoryController.history`.
 *
 * `POST`/`PATCH` son sólo `admin` (`@Roles(UserRole.ADMIN)` a nivel de
 * método, pisa el de clase — mismo mecanismo que
 * `OrdersAdminController.cancel`, ver `RolesGuard`/
 * `Reflector.getAllAndOverride`): dar de alta o modificar personal es del
 * dueño, no de quien está en el mostrador.
 *
 * Body validado a mano (sin `class-validator`), mismo estilo que
 * `OrdersAdminController`/`OrdersHistoryController`.
 */
@Controller('admin/riders')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class RidersAdminController {
  constructor(private readonly ridersService: RidersService) {}

  @Get()
  async list(): Promise<RiderDto[]> {
    return this.ridersService.list();
  }

  @Post()
  @Roles(UserRole.ADMIN)
  async create(@Body() body: CreateRiderRequestBody): Promise<RiderDto> {
    if (typeof body.userId !== 'string' || body.userId.trim().length === 0) {
      throw new BadRequestException('userId debe ser un string no vacío');
    }
    if (typeof body.vehicleType !== 'string' || body.vehicleType.trim().length === 0) {
      throw new BadRequestException('vehicleType debe ser un string no vacío');
    }
    return this.ridersService.create({
      userId: body.userId,
      vehicleType: body.vehicleType,
    });
  }

  @Patch(':userId')
  @Roles(UserRole.ADMIN)
  async update(
    @Param('userId') userId: string,
    @Body() body: UpdateRiderRequestBody,
  ): Promise<RiderDto> {
    if (body.vehicleType !== undefined && typeof body.vehicleType !== 'string') {
      throw new BadRequestException('vehicleType debe ser un string');
    }
    if (body.available !== undefined && typeof body.available !== 'boolean') {
      throw new BadRequestException('available debe ser un booleano');
    }
    return this.ridersService.update(userId, {
      vehicleType: body.vehicleType as string | undefined,
      available: body.available as boolean | undefined,
    });
  }
}
