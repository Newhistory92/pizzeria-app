import {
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

  /**
   * Las tres acciones del repartidor (Task 3). Cada una hace
   * `assertRiderAssigned(id, request.user.sub)` ANTES de delegar: eso es lo
   * único que agrega este controller, el resto (transición válida, qué
   * columna estampar, qué tira cada service) ya lo resuelven
   * `markOnTheWay`/`markDelivered`/`markCashCollected` tal cual existen
   * (mismos gemelos que `OrdersAdminController`), así que acá no se
   * duplica esa validación ni se recapturan sus excepciones.
   *
   * `changedBy` es `request.user.sub` (el propio repartidor), no un
   * `staff`/`admin`: `order_status_history.changed_by_user_id` tiene que
   * reflejar quién hizo el cambio en la práctica.
   *
   * No hay lock compartido entre el chequeo y la transición: la ventana en
   * la que el dashboard podría reasignar el pedido justo en el medio no se
   * defiende a propósito (ver el comentario del plan) — lo que
   * `assertRiderAssigned` evita es que un repartidor DISTINTO toque un
   * pedido que no es suyo, no una reasignación concurrente de milisegundos.
   *
   * `@HttpCode(200)` en los tres: NestJS pone 201 por default en `@Post`,
   * y los gemelos de `OrdersAdminController` ya lo pisan a 200 — mismo
   * contrato.
   */
  @Post(':id/on-the-way')
  @HttpCode(200)
  async onTheWay(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    await this.ordersService.assertRiderAssigned(id, request.user.sub);
    return this.ordersService.markOnTheWay(id, request.user.sub);
  }

  /**
   * Task 3 (rebanada 3, seguimiento): a diferencia de `onTheWay`/
   * `cashCollected`, este endpoint exige el código de 4 caracteres que el
   * cliente le dicta al repartidor en la puerta (`orders.delivery_code`,
   * Task 1) — `assertDeliveryCode` corre DESPUÉS de `assertRiderAssigned`,
   * nunca antes: el orden no es decorativo (ver el comentario de la clase)
   * — un repartidor sin el pedido asignado tiene que recibir 404 sin
   * enterarse de si el código que mandó era el correcto. El equivalente del
   * dashboard (`OrdersAdminController.delivered`) no pide código — sigue
   * siendo la salida para cuando el cliente no lo tiene a mano.
   */
  @Post(':id/delivered')
  @HttpCode(200)
  async delivered(
    @Param('id') id: string,
    @Body() body: { code?: unknown },
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    await this.ordersService.assertRiderAssigned(id, request.user.sub);
    await this.ordersService.assertDeliveryCode(id, body?.code);
    return this.ordersService.markDelivered(id, request.user.sub);
  }

  /** Cobro en efectivo: no toca `orders.status`, por eso no devuelve `OrderDto`. */
  @Post(':id/cash-collected')
  @HttpCode(200)
  async cashCollected(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ ok: true }> {
    await this.ordersService.assertRiderAssigned(id, request.user.sub);
    await this.ordersService.markCashCollected(id);
    return { ok: true };
  }
}
