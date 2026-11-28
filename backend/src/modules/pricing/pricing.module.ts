import { Module } from '@nestjs/common';
import { PricingService } from './pricing.service';

/**
 * Sólo el servicio: no expone controller propio. Task 4 (pedidos) y Task 5
 * (pagos) consumen `PricingService.priceOrder` directamente, importando
 * este módulo.
 */
@Module({
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
