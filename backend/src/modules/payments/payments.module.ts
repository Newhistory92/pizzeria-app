import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { MercadoPagoModule } from './mercado-pago.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

/**
 * Decisión de wiring (Task 9, continúa la de Task 8 en
 * `mercado-pago.module.ts`): `PaymentsService` necesita
 * `OrdersService.transition`/`findByIdFor` para mover el pedido a cocina
 * cuando el pago se confirma, así que este módulo importa `OrdersModule`.
 * Pero desde Task 10, `OrdersModule` va a necesitar importar
 * `PaymentsModule` de vuelta (el admin de pedidos reembolsa al
 * cancelar/rechazar) — eso cierra un ciclo real entre ambos dominios, no es
 * un error de diseño.
 *
 * NestJS exige `forwardRef()` en LOS DOS extremos de un ciclo de módulos, o
 * no alcanza con arreglarlo de un solo lado: por eso este import ya usa
 * `forwardRef(() => OrdersModule)` desde ESTE task, aunque `OrdersModule`
 * todavía no importe `PaymentsModule` de vuelta (eso lo agrega Task 10). Si
 * se esperara a Task 10 para agregar el `forwardRef` de este lado, Task 10
 * se encontraría con el ciclo ya cerrado de un lado sin `forwardRef` y
 * tendría que volver a tocar este archivo. El `@Inject(forwardRef(() =>
 * OrdersService))` del lado de la clase vive en `payments.service.ts`.
 *
 * `AuthModule` da `RolesGuard` (y lo que ese guard necesita,
 * `StaffWhitelistService`) para `POST /orders/:id/payment/sync`, mismo
 * patrón que `OrdersModule`.
 */
@Module({
  imports: [AuthModule, MercadoPagoModule, forwardRef(() => OrdersModule)],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
