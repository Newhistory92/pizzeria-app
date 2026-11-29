import { Module } from '@nestjs/common';
import {
  MERCADO_PAGO_CLIENT,
  MercadoPagoHttpClient,
} from './mercado-pago.client';

/**
 * Módulo chico y deliberadamente aislado (ver "Decisión de wiring" del
 * brief de Task 8): sólo provee y exporta `MERCADO_PAGO_CLIENT`, sin
 * `imports`. Esto es lo que rompe el ciclo real entre `OrdersModule` y
 * `PaymentsModule` — `OrdersService` necesita el cliente de Mercado Pago
 * (este task) y, más adelante, `PaymentsService` necesita
 * `OrdersService.transition` (Task 9). Si el cliente de MP viviera dentro
 * de `PaymentsModule`, `OrdersModule` tendría que importar `PaymentsModule`
 * para este task, cerrando el ciclo con la mitad que Task 9 todavía no
 * resolvió. Al salir de este tercer módulo, que tanto `OrdersModule` como
 * `PaymentsModule` importan directamente, ninguno de los dos necesita
 * importar al otro para esto.
 */
@Module({
  providers: [{ provide: MERCADO_PAGO_CLIENT, useClass: MercadoPagoHttpClient }],
  exports: [MERCADO_PAGO_CLIENT],
})
export class MercadoPagoModule {}
