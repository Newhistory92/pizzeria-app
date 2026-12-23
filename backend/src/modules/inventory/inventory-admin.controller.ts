import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/roles.decorator';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import { StockMovementType } from './entities/stock-movement.entity';
import {
  DetailedMovementDto,
  InventoryService,
  MovementDto,
  StockRowDto,
  StockScreenRowDto,
} from './inventory.service';

interface RegisterMovementRequestBody {
  ingredientId?: unknown;
  type?: unknown;
  quantity?: unknown;
  reason?: unknown;
  unitCostCents?: unknown;
}

/** Los únicos tres tipos que este endpoint acepta a mano — `consumption` sólo lo escribe `applyConsumption` (Task 3), nunca este controller. */
const MANUAL_MOVEMENT_TYPES: StockMovementType[] = [
  StockMovementType.PURCHASE,
  StockMovementType.WASTE,
  StockMovementType.ADJUSTMENT,
];

/** `reason` es obligatorio para estos dos tipos (un ajuste/desperdicio sin explicación es un agujero en la auditoría) y opcional para `purchase`. */
const REASON_REQUIRED_TYPES: StockMovementType[] = [
  StockMovementType.WASTE,
  StockMovementType.ADJUSTMENT,
];

/** Límite por defecto de `GET /admin/inventory/movements` cuando no se pasa `limit`. */
const DEFAULT_MOVEMENTS_LIMIT = 50;

/**
 * Task 5 del plan de stock por receta: movimientos manuales de stock
 * (compra/desperdicio/ajuste) y existencias, para admin/staff — mismo
 * patrón de guard/roles que `OrdersAdminController`
 * (`@UseGuards(RolesGuard)` + `@Roles(...)` a nivel de clase). Task 4 del
 * plan de la pantalla de Stock agregó la ÚNICA excepción a "sin ninguna
 * acción restringida a un solo rol": `ingredients` (más abajo) pisa esto con
 * `@Roles(UserRole.ADMIN)` a nivel de método, mismo patrón que
 * `OrdersAdminController.cancel` — ver el comentario de ese método.
 *
 * Valida el body a mano (sin class-validator), mismo estilo que el resto
 * del proyecto (`OrdersController`, `ZonesController`): cualquier campo que
 * no sea exactamente lo esperado tira `BadRequestException` ACÁ, antes de
 * llegar al service — así una cantidad inválida nunca llega a tocar la
 * base (brief, "Reglas del movimiento manual").
 *
 * Ninguno de `registerMovement`/`stock`/`movements` expone
 * `cost_per_unit_cents` (Global Constraints del plan): ni este controller
 * ni `InventoryService.listStock`/`registerMovement`/`listMovements` lo
 * seleccionan en ningún `select`. La única excepción es, de nuevo,
 * `ingredients` (Task 4 del plan de la pantalla de Stock): admin-only
 * justamente porque sí expone ese costo y el precio de la última compra —
 * ver el comentario del método.
 */
@Controller('admin/inventory')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class InventoryAdminController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Post('movements')
  @HttpCode(201)
  async registerMovement(
    @Body() body: RegisterMovementRequestBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ ok: true; stockQuantity: string }> {
    const ingredientId = this.parseIngredientId(body.ingredientId);
    const type = this.parseType(body.type);
    const quantity = this.parseQuantity(body.quantity);
    const reason = this.parseReason(body.reason, type);
    const unitCostCents = this.parseUnitCostCents(body.unitCostCents);

    const stockQuantity = await this.inventoryService.registerMovement(
      { ingredientId, type, quantity, reason, unitCostCents },
      request.user.sub,
    );
    return { ok: true, stockQuantity };
  }

  @Get('stock')
  async stock(): Promise<StockRowDto[]> {
    return this.inventoryService.listStock();
  }

  @Get('movements')
  async movements(
    @Query('ingredientId') ingredientId?: string,
    @Query('limit') limitRaw?: string,
  ): Promise<MovementDto[]> {
    return this.inventoryService.listMovements({
      ingredientId: ingredientId || undefined,
      limit: this.parseLimit(limitRaw),
    });
  }

  /**
   * Task 5 del plan de la pantalla de Stock: historial enriquecido (nombre
   * de insumo, número de pedido legible, nombre de quien cargó el
   * movimiento) para `GET /admin/inventory/movements/detailed` —
   * `@Roles(UserRole.ADMIN)` a nivel de método pisa el `@Roles(ADMIN, STAFF)`
   * de la clase (mismo patrón que `ingredients`, más abajo), así que `staff`
   * recibe 403 acá aunque sí entre a `movements`. Ruta estática (sin
   * `:param` de por medio en este controller), así que el orden de
   * declaración respecto de `movements` no genera ninguna colisión.
   */
  @Get('movements/detailed')
  @Roles(UserRole.ADMIN)
  async movementsDetailed(
    @Query('ingredientId') ingredientId?: string,
    @Query('limit') limitRaw?: string,
  ): Promise<DetailedMovementDto[]> {
    return this.inventoryService.listMovementsDetailed({
      ingredientId: ingredientId || undefined,
      limit: this.parseLimit(limitRaw),
    });
  }

  /**
   * Task 4 del plan de la pantalla de Stock: único endpoint de este
   * controller que expone `cost_per_unit_cents`/el precio de la última
   * compra — `@Roles(UserRole.ADMIN)` a nivel de método pisa el
   * `@Roles(ADMIN, STAFF)` de la clase (mismo patrón que
   * `OrdersAdminController.cancel`), así que `staff` recibe 403 acá aunque
   * sí entre a `stock`/`movements`.
   */
  @Get('ingredients')
  @Roles(UserRole.ADMIN)
  async ingredients(
    @Query('includeArchived') includeArchived?: string,
  ): Promise<StockScreenRowDto[]> {
    return this.inventoryService.listIngredientsForStockScreen(
      includeArchived === 'true',
    );
  }

  private parseIngredientId(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new BadRequestException('ingredientId debe ser un string no vacío');
    }
    return raw;
  }

  /** `consumption` es un `StockMovementType` válido pero NO uno manual: cae acá como "no está en la lista permitida", 400 — no un 500. */
  private parseType(raw: unknown): StockMovementType {
    if (typeof raw !== 'string' || !MANUAL_MOVEMENT_TYPES.includes(raw as StockMovementType)) {
      throw new BadRequestException(
        `type debe ser uno de: ${MANUAL_MOVEMENT_TYPES.join(', ')}`,
      );
    }
    return raw as StockMovementType;
  }

  /**
   * Validado a mano, antes de la base (brief): número finito, distinto de
   * cero, con 3 decimales como máximo. El chequeo de 3 decimales
   * (`Math.round(raw * 1000) / 1000 !== raw`) sólo compara el mismo valor
   * `number` contra sí mismo redondeado a milésimas — nunca pasa por una
   * conversión a string, así que no hay ningún margen para que un
   * `toFixed`/`parseFloat` introduzca su propio error de redondeo antes de
   * esta comparación.
   */
  private parseQuantity(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new BadRequestException('quantity debe ser un número finito');
    }
    if (raw === 0) {
      throw new BadRequestException('quantity no puede ser cero');
    }
    if (Math.round(raw * 1000) / 1000 !== raw) {
      throw new BadRequestException('quantity admite hasta 3 decimales como máximo');
    }
    return raw;
  }

  /**
   * Task 3 del plan de reportes financieros: `undefined`/`null` ⇒ `null`
   * ("no vino, que el service caiga al costo del insumo" — ver
   * `InventoryService.registerMovement`). Si viene, tiene que ser un entero
   * `>= 0`: `0` es un costo válido (un insumo regalado o una muestra
   * realmente cuesta cero, eso es un hecho, no un dato faltante), así que el
   * chequeo es `>= 0`, nunca `if (!raw)` ni ninguna otra forma que trate
   * `0` como "no vino".
   */
  private parseUnitCostCents(raw: unknown): number | null {
    if (raw === undefined || raw === null) {
      return null;
    }
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
      throw new BadRequestException(
        'unitCostCents debe ser un entero mayor o igual a cero',
      );
    }
    return raw;
  }

  private parseReason(raw: unknown, type: StockMovementType): string | null {
    if (raw === undefined || raw === null) {
      if (REASON_REQUIRED_TYPES.includes(type)) {
        throw new BadRequestException(`reason es obligatorio para type = "${type}"`);
      }
      return null;
    }
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new BadRequestException('reason debe ser un string no vacío');
    }
    return raw;
  }

  private parseLimit(raw: string | undefined): number | undefined {
    if (raw === undefined || raw === '') {
      return DEFAULT_MOVEMENTS_LIMIT;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value <= 0) {
      throw new BadRequestException('limit debe ser un entero positivo');
    }
    return value;
  }
}
