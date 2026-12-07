import { Module } from '@nestjs/common';
import { DiscountEvaluatorService } from './discount-evaluator.service';
import { OrderDiscountsService } from './order-discounts.service';
import { QuoteTokenService } from './quote-token.service';

/**
 * El evaluador (Task 2), el token de cotización (Task 4) y el escritor de
 * `order_discounts` (Task 5) del plan de marketing. Sin
 * `TypeOrmModule.forFeature`: `DiscountEvaluatorService`/`OrderDiscountsService`
 * usan SQL crudo vía `@InjectDataSource()`/el `manager` de la transacción
 * del caller, igual que `PricingModule`/`FinanceModule` — ninguno inyecta un
 * `Repository<...>`; `QuoteTokenService` no toca la base para nada (sólo
 * criptografía y comparación de carritos en memoria). Los tres se exportan
 * porque `OrdersModule` los necesita para `POST /orders` y
 * `POST /orders/quote`: el evaluador para decidir el descuento competitivo,
 * el token para firmarlo junto con la huella del carrito, y
 * `OrderDiscountsService` para registrar lo que `createOrder` terminó
 * aplicando. Va a crecer en tareas posteriores (ABM de promociones/cupones,
 * listado admin).
 */
@Module({
  providers: [DiscountEvaluatorService, OrderDiscountsService, QuoteTokenService],
  exports: [DiscountEvaluatorService, OrderDiscountsService, QuoteTokenService],
})
export class PromotionsModule {}
