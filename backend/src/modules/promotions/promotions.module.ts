import { Module } from '@nestjs/common';
import { DiscountEvaluatorService } from './discount-evaluator.service';

/**
 * Sólo el evaluador por ahora (Task 2 del plan de marketing). Sin
 * `TypeOrmModule.forFeature`: `DiscountEvaluatorService` usa SQL crudo vía
 * `@InjectDataSource()`, igual que `PricingModule`/`FinanceModule` — no
 * inyecta ningún `Repository<...>`. Va a crecer en tareas posteriores (ABM
 * de promociones/cupones, listado admin).
 */
@Module({
  providers: [DiscountEvaluatorService],
  exports: [DiscountEvaluatorService],
})
export class PromotionsModule {}
