import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { FinanceModule } from '../finance/finance.module';
import { DiscountEvaluatorService } from './discount-evaluator.service';
import { LoyaltyService } from './loyalty.service';
import { MarketingAdminController } from './marketing-admin.controller';
import { MarketingSummaryService } from './marketing-summary.service';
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
 * patrón que `CatalogModule`/`OrdersModule`. Para su ABM, `PromotionsAdminController`
 * hace SQL crudo propio vía `@InjectDataSource()`, sin capa de servicio
 * intermedia; el único provider que sí necesita es `ProductImageService`
 * (ver `CatalogModule` abajo), para el banner de una promoción.
 *
 * `FinanceModule` (Task 4 del plan de dashboard de marketing) da
 * `FinanceService.resolveBusinessDayWindowUtc`, que
 * `MarketingSummaryService.summary` necesita para traducir la ventana de día
 * comercial a un rango de instantes, igual que `OrdersModule` ya hace con el
 * mismo import (ver el comentario de `orders.module.ts`). Import de un solo
 * sentido, sin `forwardRef`: `FinanceModule` nunca importa `PromotionsModule`
 * de vuelta. Sin controller propio todavía (Task 5 del plan registra el
 * endpoint); por eso `MarketingSummaryService` no se exporta — nada fuera de
 * este módulo lo necesita aún.
 *
 * `CatalogModule` da `ProductImageService` (Task 9 del plan de marketing,
 * banners de promoción en la vitrina de la app móvil): `PromotionsAdminController.
 * uploadPromotionImage` lo reutiliza tal cual para procesar la foto del
 * banner, mismo par de WebP detalle/tarjeta que ya usa la foto de un
 * producto, sin duplicar esa lógica. Import de un solo sentido también —
 * `CatalogModule` no referencia nada de este módulo.
 */
@Module({
  imports: [AuthModule, CatalogModule, FinanceModule],
  controllers: [
    PromotionsController,
    ActivePromotionsController,
    PromotionsAdminController,
    MarketingAdminController,
  ],
  providers: [
    DiscountEvaluatorService,
    LoyaltyService,
    MarketingSummaryService,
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
