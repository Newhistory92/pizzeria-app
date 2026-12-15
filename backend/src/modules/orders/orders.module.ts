import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { FinanceModule } from '../finance/finance.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MercadoPagoModule } from '../payments/mercado-pago.module';
import { PaymentsModule } from '../payments/payments.module';
import { PricingModule } from '../pricing/pricing.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { StoreModule } from '../store/store.module';
import { OrderExpiryService } from './order-expiry.service';
import { OrdersAdminController } from './orders-admin.controller';
import { OrdersController } from './orders.controller';
import { OrdersHistoryController } from './orders-history.controller';
import { OrdersService } from './orders.service';
import { RiderOrdersController } from './rider-orders.controller';
import { RidersAdminController } from './riders-admin.controller';
import { RidersService } from './riders.service';

/**
 * `AuthModule` provee `RolesGuard` para `OrdersController`/
 * `OrdersAdminController` (Task 6, kanban de cocina); `PricingModule`
 * da `PricingService.priceOrder` (Task 2); `StoreModule` da
 * `StoreHoursService.isOpenAt` (plan 1). `DeliveryModule` da
 * `ZoneResolverService` (final review, Important 5): `createOrder` vuelve a
 * resolver la zona por el punto de la dirección en el momento del pedido,
 * en vez de confiar en el `delivery_zone_id` guardado al crear la dirección.
 *
 * `MercadoPagoModule` (Task 8) da `MERCADO_PAGO_CLIENT`, que
 * `OrdersService` necesita para el camino de pago con Mercado Pago.
 *
 * `PaymentsModule` (Task 10, cierra el ciclo que la "Decisión de wiring" de
 * `payments.module.ts` dejó anunciado desde Task 9): `OrdersAdminController`
 * necesita `PaymentsService.refundOrder` para reembolsar al cancelar/
 * rechazar un pedido ya pago. `PaymentsModule` ya importa `OrdersModule`
 * con `forwardRef` desde Task 9 (`PaymentsService` necesita
 * `OrdersService.transition`/`findByIdFor`); este import, con el mismo
 * `forwardRef`, es el lado recíproco que NestJS exige para resolver un
 * ciclo real entre dos módulos — no alcanza con arreglarlo de un solo lado.
 * `OrdersAdminController` inyecta `PaymentsService` SIN `forwardRef` en su
 * constructor: el `forwardRef` en la clase sólo hace falta donde el ciclo
 * de CLASES se cierra (`OrdersService` ↔ `PaymentsService`, si en algún
 * lugar se inyectaran entre sí), y acá eso nunca pasa a propósito —
 * `OrdersService` nunca inyecta `PaymentsService`, ni al revés; la
 * orquestación ("reembolsar antes de transicionar") vive en el controller.
 * Ver la "Decisión de wiring" del plan de Task 10 para el detalle completo.
 *
 * `RealtimeModule` (Task 3) da `OrderEventsService`, que `OrdersService`
 * necesita para emitir sobre el gateway de Socket.IO en los dos caminos que
 * tocan `orders.status` desde este service (`transition`, y el camino en
 * efectivo de `createOrder`). Import de un solo sentido, sin `forwardRef`:
 * `RealtimeModule` nunca importa `OrdersModule` de vuelta (ver el comentario
 * de `realtime.module.ts`).
 *
 * `OrderExpiryService` (Task 11) se declara como provider propio de este
 * módulo (no uno aparte) porque sólo necesita `OrdersService.transition` —
 * no hay ningún ciclo que resolver, a diferencia de `PaymentsModule`. El
 * `@Cron` que lleva adentro depende de `ScheduleModule.forRoot()`, que vive
 * en `AppModule` (una sola vez para toda la app, no por módulo).
 *
 * `InventoryModule` (Task 2) da `InventoryService.freezeConsumption`, que
 * `createOrder` llama dentro de su propia transacción, justo después de
 * insertar los ítems del pedido, para congelar cuánto va a consumir de cada
 * insumo según la receta vigente en ese momento.
 *
 * No se declara `TypeOrmModule.forFeature([StoreSettings])` acá: `StoreModule`
 * ya re-exporta su propio `TypeOrmModule` (que registró `StoreSettings` y
 * `BusinessHours`), así que `OrdersService` puede inyectar
 * `Repository<StoreSettings>` directamente a través de ese import, sin
 * una segunda registración del mismo entity en dos módulos distintos — ver
 * el comentario de `OrdersService` sobre por qué esa lectura no usa SQL
 * crudo.
 *
 * `CatalogModule` y `PromotionsModule` (Task 4, cotización firmada): dan
 * `CombosService` (expandir combos a líneas reales antes de cotizar) y
 * `DiscountEvaluatorService`/`QuoteTokenService` (decidir el descuento
 * competitivo y firmar la cotización) respectivamente, que
 * `OrdersService.resolvePricing`/`quoteOrder` necesitan. Ningún import
 * necesita `forwardRef`, a diferencia de `PaymentsModule` arriba: ni
 * `CatalogModule` ni `PromotionsModule` importan `OrdersModule` de vuelta —
 * no hay ciclo real que resolver entre esos módulos y éste.
 *
 * `FinanceModule` (Task 1 del plan de fundaciones del dashboard) da
 * `FinanceService.resolveBusinessDayWindowUtc`, que
 * `OrdersService.findHistory` necesita para traducir el filtro `from`/`to`
 * (días comerciales) a un rango de `created_at`, sin reimplementar esa
 * aritmética. Import de un solo sentido, sin `forwardRef`: igual que
 * `RealtimeModule`, `FinanceModule` nunca importa `OrdersModule` de vuelta.
 * `OrdersHistoryController` (el historial completo, separado de
 * `OrdersAdminController` — la cola de cocina activa) se registra acá junto
 * al resto de los controllers de este módulo.
 *
 * `RidersService`/`RidersAdminController` (Task 2 del plan de fundaciones
 * del dashboard): el ABM de `riders` que faltaba — hasta esta tarea nada
 * insertaba en esa tabla, así que `OrdersService.assignRider` (que ya
 * validaba contra ella desde Task 7) fallaba siempre. Vive en este módulo,
 * no en uno propio, por lo mismo que `OrderExpiryService`: no hay ningún
 * ciclo que resolver, y el único consumidor fuera de este módulo
 * (`OrdersAdminController.assignRider`) ya está acá.
 */
@Module({
  imports: [
    AuthModule,
    CatalogModule,
    DeliveryModule,
    FinanceModule,
    InventoryModule,
    PricingModule,
    PromotionsModule,
    StoreModule,
    MercadoPagoModule,
    RealtimeModule,
    forwardRef(() => PaymentsModule),
  ],
  controllers: [
    OrdersController,
    OrdersAdminController,
    OrdersHistoryController,
    RiderOrdersController,
    RidersAdminController,
  ],
  providers: [OrdersService, OrderExpiryService, RidersService],
  exports: [OrdersService],
})
export class OrdersModule {}
