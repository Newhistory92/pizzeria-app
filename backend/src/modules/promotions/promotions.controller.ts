import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import {
  ActivePromotionDto,
  DiscountEvaluatorService,
} from './discount-evaluator.service';
import { LoyaltyBalanceDto, LoyaltyService } from './loyalty.service';

/**
 * `GET /loyalty/me` (Task 6): cualquier usuario autenticado puede ver SU
 * propio saldo (sin `@Roles(...)`, mismo patrón que `OrdersController`
 * `create`/`findMine` — `userId` sale siempre de `request.user.sub`, nunca
 * de un parámetro, así que nadie puede pedir el saldo de otro).
 */
@Controller('loyalty')
@UseGuards(RolesGuard)
export class PromotionsController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('me')
  async me(@Req() request: AuthenticatedRequest): Promise<LoyaltyBalanceDto> {
    return this.loyaltyService.balanceDto(request.user.sub);
  }
}

/**
 * `GET /promotions/active` (Task 8): catálogo público de promociones
 * vigentes AHORA MISMO (día de semana + franja horaria local, resuelto por
 * `DiscountEvaluatorService.activePromotions`, Task 2 — este controller no
 * reimplementa esa lógica, sólo la llama). Autenticado igual que el resto
 * de rutas de catálogo que exigen login, pero sin `@Roles(...)`: cualquier
 * rol autenticado puede verlas, a diferencia de `PromotionsAdminController`
 * (admin-only).
 *
 * Segundo `@Controller(...)` en este archivo porque un controller de Nest
 * tiene un único prefijo de ruta: `GET /loyalty/me` y `GET /promotions/
 * active` no pueden convivir en la misma clase.
 */
@Controller('promotions')
@UseGuards(RolesGuard)
export class ActivePromotionsController {
  constructor(
    private readonly discountEvaluator: DiscountEvaluatorService,
  ) {}

  @Get('active')
  async active(): Promise<ActivePromotionDto[]> {
    return this.discountEvaluator.activePromotions(new Date());
  }
}
