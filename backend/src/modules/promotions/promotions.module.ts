import { Module } from '@nestjs/common';
import { DiscountEvaluatorService } from './discount-evaluator.service';
import { QuoteTokenService } from './quote-token.service';

/**
 * El evaluador (Task 2) y el token de cotización (Task 4) del plan de
 * marketing. Sin `TypeOrmModule.forFeature`: `DiscountEvaluatorService` usa
 * SQL crudo vía `@InjectDataSource()`, igual que `PricingModule`/
 * `FinanceModule` — no inyecta ningún `Repository<...>`; `QuoteTokenService`
 * no toca la base para nada (sólo criptografía y comparación de carritos en
 * memoria). Ambos se exportan porque `OrdersModule` (Task 4) los necesita
 * para `POST /orders/quote`: el evaluador para decidir el descuento
 * competitivo, el token para firmarlo junto con la huella del carrito. Va a
 * crecer en tareas posteriores (ABM de promociones/cupones, listado admin).
 */
@Module({
  providers: [DiscountEvaluatorService, QuoteTokenService],
  exports: [DiscountEvaluatorService, QuoteTokenService],
})
export class PromotionsModule {}
