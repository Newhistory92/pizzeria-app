import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MercadoPagoModule } from '../payments/mercado-pago.module';
import { PricingModule } from '../pricing/pricing.module';
import { StoreModule } from '../store/store.module';
import { OrdersAdminController } from './orders-admin.controller';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/**
 * `AuthModule` provee `RolesGuard` para `OrdersController`/
 * `OrdersAdminController` (Task 6, kanban de cocina); `PricingModule`
 * da `PricingService.priceOrder` (Task 2); `StoreModule` da
 * `StoreHoursService.isOpenAt` (plan 1). No se importa `DeliveryModule`:
 * `OrdersService` resuelve dirección/zona con SQL crudo directo a
 * `addresses`/`delivery_zones` (mismo patrón que `ZoneResolverService`),
 * sin depender de que `DeliveryModule` exporte nada.
 *
 * `MercadoPagoModule` (Task 8) da `MERCADO_PAGO_CLIENT`, que
 * `OrdersService` necesita para el camino de pago con Mercado Pago. Se
 * importa ESE módulo chico, nunca `PaymentsModule` (que todavía no existe
 * como dependencia real — Task 9 lo crea): `PaymentsService` va a
 * necesitar `OrdersService.transition` más adelante, así que si
 * `OrdersModule` importara `PaymentsModule` acá se cerraría un ciclo real
 * entre ambos módulos. Ver la "Decisión de wiring" en
 * `mercado-pago.module.ts`.
 *
 * No se declara `TypeOrmModule.forFeature([StoreSettings])` acá: `StoreModule`
 * ya re-exporta su propio `TypeOrmModule` (que registró `StoreSettings` y
 * `BusinessHours`), así que `OrdersService` puede inyectar
 * `Repository<StoreSettings>` directamente a través de ese import, sin
 * una segunda registración del mismo entity en dos módulos distintos — ver
 * el comentario de `OrdersService` sobre por qué esa lectura no usa SQL
 * crudo.
 */
@Module({
  imports: [AuthModule, PricingModule, StoreModule, MercadoPagoModule],
  controllers: [OrdersController, OrdersAdminController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
