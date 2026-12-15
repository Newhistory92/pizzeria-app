import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { isIsoDate } from '../finance/business-day';
import { OrderStatus } from './entities/order.entity';
import { OrderHistoryPage, OrdersService } from './orders.service';

/** Default/techo de `limit` si no viene en el query (ver `OrdersService.findHistory`, fuente de verdad del techo). */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const DEFAULT_OFFSET = 0;

/**
 * Historial completo de pedidos (Task 1 del plan de fundaciones del
 * dashboard): separado de `OrdersAdminController` (cola de cocina activa,
 * `GET /admin/orders` → `findForKitchen`) — mismo patrón de split de
 * responsabilidades que ese controller tiene con `RiderOrdersController`.
 * Comparte el path base `admin/orders`, así que ambos controllers coexisten
 * en `OrdersModule` sin pisarse (Nest resuelve por el path completo, `GET
 * /admin/orders` vs. `GET /admin/orders/history`).
 *
 * `@Roles(ADMIN, STAFF)`: misma matriz de permisos de lectura que el
 * kanban (`OrdersAdminController.list`) — ver su comentario de clase.
 *
 * Validación a mano (sin `class-validator`), mismo estilo que
 * `FinanceAdminController`/`InventoryAdminController`: un método `parseX`
 * privado por campo, cada uno tira `BadRequestException` ante un valor
 * inválido, ANTES de llegar al service.
 */
@Controller('admin/orders')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class OrdersHistoryController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get('history')
  async history(
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<OrderHistoryPage> {
    return this.ordersService.findHistory({
      statuses: this.parseStatuses(status),
      from: this.parseBusinessDay(from, 'from'),
      to: this.parseBusinessDay(to, 'to'),
      limit: this.parseIntParam(limit, DEFAULT_LIMIT, 'limit'),
      offset: this.parseIntParam(offset, DEFAULT_OFFSET, 'offset'),
    });
  }

  /**
   * Ausente o vacío no filtra (todos los estados). Una lista separada por
   * comas (`status=rejected,delivered`) permite más de un estado a la vez,
   * igual que `statuses?: OrderStatus[]` del filtro — cualquier valor que
   * no sea del enum `OrderStatus` es 400, nombrando el valor inválido.
   */
  private parseStatuses(raw: string | undefined): OrderStatus[] | undefined {
    if (raw === undefined || raw === '') {
      return undefined;
    }
    const validValues = Object.values(OrderStatus) as string[];
    const values = raw.split(',').map((value) => value.trim());
    for (const value of values) {
      if (!validValues.includes(value)) {
        throw new BadRequestException(
          `status debe ser una de: ${validValues.join(', ')}`,
        );
      }
    }
    return values as OrderStatus[];
  }

  /** `from`/`to`: días comerciales (`YYYY-MM-DD`) — ausente/vacío es válido (sin filtrar por ese extremo). */
  private parseBusinessDay(
    raw: string | undefined,
    field: 'from' | 'to',
  ): string | undefined {
    if (raw === undefined || raw === '') {
      return undefined;
    }
    if (!isIsoDate(raw)) {
      throw new BadRequestException(
        `${field} debe tener el formato YYYY-MM-DD y ser una fecha calendario válida`,
      );
    }
    return raw;
  }

  /**
   * `limit`/`offset`: ausente/vacío cae al default; presente tiene que ser
   * un entero no negativo (`^\d+$`), cualquier otra cosa es 400. El techo
   * de `limit` (200) lo aplica `OrdersService.findHistory`, no acá — este
   * método sólo valida formato, nunca rango.
   */
  private parseIntParam(
    raw: string | undefined,
    defaultValue: number,
    field: 'limit' | 'offset',
  ): number {
    if (raw === undefined || raw === '') {
      return defaultValue;
    }
    if (!/^\d+$/.test(raw)) {
      throw new BadRequestException(`${field} debe ser un entero no negativo`);
    }
    return Number(raw);
  }
}
