import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { InventoryService } from '../inventory/inventory.service';
import { PaymentStatus } from '../payments/entities/payment.entity';
import { PaymentsService } from '../payments/payments.service';
import { OrderStatus, PaymentMethod } from './entities/order.entity';
import { OrderDto, OrdersService } from './orders.service';

interface AssignRiderRequestBody {
  riderUserId?: unknown;
}

interface CancelOrderRequestBody {
  reason?: unknown;
}

/**
 * Motivo de reembolso por defecto cuando `reject` dispara uno como
 * CONSECUENCIA del rechazo de un pedido ya pago (Task 10): a diferencia de
 * `cancel`, `reject` no recibe un `reason` del body (su contrato no cambió
 * desde Task 6), así que `refunds.reason` (columna no nula) necesita un
 * texto fijo que describa por qué se generó este reembolso en particular.
 */
const REJECT_REFUND_REASON = 'Reembolso automático: pedido ya pago rechazado';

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
 *
 * Desde Task 10, `cancel`/`reject` orquestan el reembolso: si el pedido es
 * reembolsable (ver `isRefundableMercadoPagoOrder`), delegan en
 * `PaymentsService.refundOrder`, que hace el reembolso Y la transición a
 * `CANCELLED`/`REJECTED` atómicamente dentro de una sola transacción — este
 * controller ya NO llama a `transition` por separado en ese camino (fix
 * round 1, Critical 1: antes sí lo hacía, y una transición ilegal después
 * de un reembolso ya confirmado dejaba el pedido "reembolsado pero
 * activo" para siempre; ver el comentario de `refundOrder`). Sólo en el
 * camino NO reembolsable (efectivo, o Mercado Pago sin pago `approved`)
 * este controller llama a `OrdersService.transition` directo, como
 * siempre. Este controller inyecta `PaymentsService` directo, sin
 * `forwardRef`: el ciclo de MÓDULOS entre `OrdersModule`/`PaymentsModule`
 * se resuelve en los `imports` de ambos (`orders.module.ts`/
 * `payments.module.ts`), y el ciclo de CLASES que sí necesitaría
 * `forwardRef` en un constructor es el de `OrdersService` ↔
 * `PaymentsService` — que este diseño evita a propósito poniendo la
 * orquestación acá: ninguno de los dos services inyecta al otro.
 *
 * `cancel` es la única acción de este controller restringida a `admin`
 * (`@Roles(UserRole.ADMIN)` a nivel de método pisa el `@Roles(...)` de
 * clase, ver `RolesGuard.canActivate`/`Reflector.getAllAndOverride`): la
 * matriz de permisos del diseño da "cancelar pedido pago" sólo a `admin`.
 * `reject` sigue abierto a `admin`+`staff` como siempre — el reembolso que
 * dispara sobre un pedido de Mercado Pago ya aprobado es una CONSECUENCIA
 * de rechazar, no una facultad nueva de `staff`.
 */
@Controller('admin/orders')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class OrdersAdminController {
  private readonly logger = new Logger(OrdersAdminController.name);

  constructor(
    private readonly ordersService: OrdersService,
    private readonly paymentsService: PaymentsService,
    private readonly inventoryService: InventoryService,
  ) {}

  @Get()
  async list(): Promise<OrderDto[]> {
    return this.ordersService.findForKitchen();
  }

  /**
   * Aceptar (Task 6; Task 3 del plan de stock por receta agrega el
   * descuento). Después de que `transition` resolvió —la transacción del
   * cambio de estado ya commiteó—, `InventoryService.applyConsumption`
   * suma el consumo que `freezeConsumption` congeló al crear el pedido
   * (Task 2) y lo aplica como movimientos de stock negativos. Envuelto en
   * try/catch que loguea y nunca propaga, mismo criterio que
   * `OrderEventsService.emitStatusChanged`: el pedido ya está `accepted`, y
   * un fallo al descontar stock no puede (ni debe) revertir esa transición
   * ya consumada.
   */
  @Post(':id/accept')
  @HttpCode(200)
  async accept(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    const order = await this.ordersService.transition(id, OrderStatus.ACCEPTED, request.user.sub);
    try {
      await this.inventoryService.applyConsumption(id);
    } catch (error) {
      this.logger.warn(
        `No se pudo descontar el stock del pedido ${id} al aceptarlo: ${(error as Error).message}. ` +
          `El pedido ya está "accepted"; un fallo al descontar stock no lo revierte.`,
      );
    }
    return order;
  }

  /**
   * Rechazar (Task 6; Task 10 agrega el reembolso). Si el pago del pedido
   * es de Mercado Pago y ya está `approved`, `refundOrder` reembolsa Y
   * transiciona a `REJECTED` atómicamente (fix round 1, Critical 1; ver su
   * comentario) — con `createdBy` del usuario que rechaza (`staff` o
   * `admin`, lo que sea: `refunds.created_by` registra quién disparó el
   * reembolso en la práctica, no un rol fijo). Un pedido en efectivo, o de
   * Mercado Pago pero todavía no `approved`, rechaza sin tocar Mercado
   * Pago, igual que siempre, vía `OrdersService.transition` directo.
   */
  @Post(':id/reject')
  @HttpCode(200)
  async reject(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    const order = await this.ordersService.findByIdFor(id, request.user);
    if (this.isRefundableMercadoPagoOrder(order)) {
      await this.paymentsService.refundOrder(
        id,
        OrderStatus.REJECTED,
        REJECT_REFUND_REASON,
        request.user.sub,
      );
      return this.ordersService.findByIdFor(id, request.user);
    }
    return this.ordersService.transition(id, OrderStatus.REJECTED, request.user.sub);
  }

  /**
   * Cancelar (Task 10): única acción de este controller restringida a
   * `admin` (ver el comentario de la clase). Si corresponde reembolsar,
   * `refundOrder` reembolsa Y transiciona a `CANCELLED` atómicamente (fix
   * round 1, Critical 1; ver su comentario) — nunca dos pasos separados,
   * porque un pedido `cancelled` con la plata todavía en Mercado Pago (o,
   * peor, reembolsado pero sin poder transicionar) es exactamente el
   * escenario que este diseño existe para evitar. Un pedido en efectivo, o
   * de Mercado Pago pero con pago todavía no `approved` (`pending`),
   * cancela sin tocar Mercado Pago, vía `OrdersService.transition` directo.
   */
  @Post(':id/cancel')
  @HttpCode(200)
  @Roles(UserRole.ADMIN)
  async cancel(
    @Param('id') id: string,
    @Body() body: CancelOrderRequestBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    if (typeof body.reason !== 'string' || body.reason.trim().length === 0) {
      throw new BadRequestException('reason debe ser un string no vacío');
    }

    const order = await this.ordersService.findByIdFor(id, request.user);
    if (this.isRefundableMercadoPagoOrder(order)) {
      await this.paymentsService.refundOrder(
        id,
        OrderStatus.CANCELLED,
        body.reason,
        request.user.sub,
      );
      return this.ordersService.findByIdFor(id, request.user);
    }
    return this.ordersService.transition(id, OrderStatus.CANCELLED, request.user.sub);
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

  /**
   * ¿Corresponde reembolsar antes de cancelar/rechazar este pedido? Sólo
   * si es de Mercado Pago Y su pago ya está `approved` — un pedido en
   * efectivo, o uno de Mercado Pago cuyo pago nunca se confirmó (`pending`/
   * `rejected`), no tiene plata que devolver.
   */
  private isRefundableMercadoPagoOrder(order: OrderDto): boolean {
    return (
      order.paymentMethod === PaymentMethod.MERCADOPAGO &&
      order.paymentStatus === PaymentStatus.APPROVED
    );
  }
}
