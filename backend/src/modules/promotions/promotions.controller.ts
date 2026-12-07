import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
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
