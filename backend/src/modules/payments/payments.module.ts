import { Module } from '@nestjs/common';
import { MercadoPagoModule } from './mercado-pago.module';

/**
 * Cascarón mínimo para este task: Task 9/10 le agregan `PaymentsService`
 * (webhook de Mercado Pago, reembolsos) y su controller. Importa
 * `MercadoPagoModule` ahora porque esa `PaymentsService` futura va a
 * necesitar `MERCADO_PAGO_CLIENT` — ver la "Decisión de wiring" en
 * `mercado-pago.module.ts` sobre por qué ese cliente no vive directamente
 * acá.
 */
@Module({
  imports: [MercadoPagoModule],
})
export class PaymentsModule {}
