import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DiscountEvaluatorService } from './discount-evaluator.service';
import { LoyaltyService } from './loyalty.service';
import { OrderDiscountsService } from './order-discounts.service';
import { PromotionsAdminController } from './promotions-admin.controller';
import {
  ActivePromotionsController,
  PromotionsController,
} from './promotions.controller';
import { QuoteTokenService } from './quote-token.service';

/**
 * El evaluador (Task 2), el token de cotización (Task 4), el escritor de
 * `order_discounts` (Task 5) y los sellos de fidelidad (Task 6) del plan de
 * marketing. Sin `TypeOrmModule.forFeature`: todos los servicios usan SQL
 * crudo vía `@InjectDataSource()`/el `manager` de la transacción del
 * caller, igual que `PricingModule`/`FinanceModule` — ninguno inyecta un
 * `Repository<...>`; `QuoteTokenService` no toca la base para nada (sólo
 * criptografía y comparación de carritos en memoria). Los cuatro servicios
 * se exportan porque `OrdersModule` los necesita para `POST /orders` y
 * `POST /orders/quote`: el evaluador para decidir el descuento competitivo,
 * el token para firmarlo junto con la huella del carrito,
 * `OrderDiscountsService` para registrar lo que `createOrder` terminó
 * aplicando, y `LoyaltyService` para el lookup del premio canjeable, el
 * candado de `users` y el canje/otorgamiento de sellos.
 *
 * `AuthModule` provee `RolesGuard` (y la `StaffWhitelistService` de la que
 * depende), que `PromotionsController` (`GET /loyalty/me`),
 * `ActivePromotionsController` (`GET /promotions/active`) y
 * `PromotionsAdminController` (Task 8, ABM admin-only) consumen — mismo
 * patrón que `CatalogModule`/`OrdersModule`. `PromotionsAdminController` no
 * necesita ningún provider nuevo: como los combos de `CatalogAdminController`,
 * hace SQL crudo propio vía `@InjectDataSource()`, sin capa de servicio
 * intermedia.
 */
@Module({
  imports: [AuthModule],
  controllers: [
    PromotionsController,
    ActivePromotionsController,
    PromotionsAdminController,
  ],
  providers: [
    DiscountEvaluatorService,
    LoyaltyService,
    OrderDiscountsService,
    QuoteTokenService,
  ],
  exports: [
    DiscountEvaluatorService,
    LoyaltyService,
    OrderDiscountsService,
    QuoteTokenService,
  ],
})
export class PromotionsModule {}
