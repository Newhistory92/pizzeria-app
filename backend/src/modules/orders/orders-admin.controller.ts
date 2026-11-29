import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { OrderStatus } from './entities/order.entity';
import { OrderDto, OrdersService } from './orders.service';

interface AssignRiderRequestBody {
  riderUserId?: unknown;
}

/**
 * Kanban de cocina para admin/staff (Task 6), separado de `OrdersController`
 * (cliente) — mismo patrón de split que `StoreController`/
 * `StoreAdminController` o `ZonesController`/`ZonesAdminController`.
 *
 * `@Roles(UserRole.ADMIN, UserRole.STAFF)` a nivel de clase: la matriz de
 * permisos del diseño da las cinco acciones (aceptar/rechazar/listo/en
 * camino/entregado) a ambos roles por igual — a diferencia de
 * `ZonesAdminController` (admin-only) o de la mayoría de `StoreAdminController`
 * (admin-only salvo pausar/reanudar), acá no hay ninguna acción exclusiva de
 * admin.
 *
 * Cada acción delega en `OrdersService.transition`, el único código que
 * escribe `orders.status`: este controller nunca toca la columna
 * directamente. `request.user.sub` queda en `order_status_history.changed_by_user_id`
 * — a diferencia del webhook/job de expiración (Task 9/11), que llaman a
 * `transition` con `changedBy = null` porque no hay un humano detrás.
 */
@Controller('admin/orders')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class OrdersAdminController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  async list(): Promise<OrderDto[]> {
    return this.ordersService.findForKitchen();
  }

  @Post(':id/accept')
  @HttpCode(200)
  async accept(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    return this.ordersService.transition(id, OrderStatus.ACCEPTED, request.user.sub);
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    return this.ordersService.transition(id, OrderStatus.REJECTED, request.user.sub);
  }

  @Post(':id/ready')
  @HttpCode(200)
  async ready(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    return this.ordersService.transition(id, OrderStatus.READY, request.user.sub);
  }

  @Post(':id/on-the-way')
  @HttpCode(200)
  async onTheWay(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    return this.ordersService.markOnTheWay(id, request.user.sub);
  }

  @Post(':id/delivered')
  @HttpCode(200)
  async delivered(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    return this.ordersService.markDelivered(id, request.user.sub);
  }

  /**
   * Asignar repartidor (Task 7). Body validado a mano (sin class-validator),
   * mismo estilo que `OrdersController`: cualquier `riderUserId` que no sea
   * exactamente un string no vacío tira 400 acá, antes de llegar al
   * service (que a su vez valida que SÍ tenga fila en `riders`).
   */
  @Post(':id/assign-rider')
  @HttpCode(200)
  async assignRider(
    @Param('id') id: string,
    @Body() body: AssignRiderRequestBody,
  ): Promise<{ ok: true }> {
    if (typeof body.riderUserId !== 'string' || body.riderUserId.trim().length === 0) {
      throw new BadRequestException('riderUserId debe ser un string no vacío');
    }
    await this.ordersService.assignRider(id, body.riderUserId);
    return { ok: true };
  }

  /** Cobro en efectivo (Task 7): no toca `orders.status`. */
  @Post(':id/cash-collected')
  @HttpCode(200)
  async cashCollected(@Param('id') id: string): Promise<{ ok: true }> {
    await this.ordersService.markCashCollected(id);
    return { ok: true };
  }
}
