import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { MercadoPagoModule } from './mercado-pago.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

/**
 * Decisión de wiring (Task 9, continúa la de Task 8 en
 * `mercado-pago.module.ts`): `PaymentsService` necesita
 * `OrdersService.transition`/`findByIdFor` para mover el pedido a cocina
 * cuando el pago se confirma, así que este módulo importa `OrdersModule`.
 * Desde Task 10, `OrdersModule` importa `PaymentsModule` de vuelta (el
 * admin de pedidos reembolsa al cancelar/rechazar un pedido ya pago) — eso
 * cierra un ciclo real entre ambos dominios, no es un error de diseño.
 *
 * NestJS exige `forwardRef()` en LOS DOS extremos de un ciclo de módulos, o
 * no alcanza con arreglarlo de un solo lado: por eso este import ya usaba
 * `forwardRef(() => OrdersModule)` desde Task 9, antes incluso de que
 * `OrdersModule` importara `PaymentsModule` de vuelta (eso lo agregó Task
 * 10, en `orders.module.ts`, con el mismo `forwardRef` del lado recíproco).
 * El `@Inject(forwardRef(() => OrdersService))` del lado de la clase vive
 * en `payments.service.ts`.
 *
 * `AuthModule` da `RolesGuard` (y lo que ese guard necesita,
 * `StaffWhitelistService`) para `POST /orders/:id/payment/sync`, mismo
 * patrón que `OrdersModule`.
 *
 * `RealtimeModule` (Task 3) da `OrderEventsService`, que `PaymentsService`
 * necesita para emitir al terminar `refundOrder` — mismo motivo e import de
 * un solo sentido (sin `forwardRef`) que en `orders.module.ts`.
 */
@Module({
  imports: [
    AuthModule,
    MercadoPagoModule,
    RealtimeModule,
    forwardRef(() => OrdersModule),
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
