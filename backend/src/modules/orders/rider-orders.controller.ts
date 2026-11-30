import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { OrderDto, OrdersService } from './orders.service';

/**
 * Cola propia del repartidor (Task 2), separada de `OrdersController`
 * (cliente) y de `OrdersAdminController` (admin/staff sobre cualquier
 * pedido) — mismo patrón de split que `StoreController`/
 * `StoreAdminController` o `ZonesController`/`ZonesAdminController`.
 *
 * `@Roles(UserRole.RIDER)` a nivel de clase: ni `admin` ni `staff` entran
 * acá (ya tienen su propio endpoint sin acotar, `GET /admin/orders`).
 *
 * No hay `GET /rider/orders/:id`: `GET /orders/:id` (sin `@Roles(...)`, ver
 * `OrdersController`/`OrdersService.findByIdFor`, Task 1) ya deja ver a un
 * repartidor el pedido que tiene asignado — un segundo endpoint para lo
 * mismo sería superficie sin comportamiento nuevo.
 */
@Controller('rider/orders')
@UseGuards(RolesGuard)
@Roles(UserRole.RIDER)
export class RiderOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest): Promise<OrderDto[]> {
    return this.ordersService.findForRider(request.user.sub);
  }
}
