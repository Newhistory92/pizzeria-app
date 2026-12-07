import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { dataSource } from './database/data-source';
import { HealthController } from './health/health.controller';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { FinanceModule } from './modules/finance/finance.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { StoreModule } from './modules/store/store.module';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      ...dataSource.options,
      // Falla rápido si la base no está disponible en vez de colgar ~30s
      // con los defaults de Nest (10 intentos x 3s).
      retryAttempts: 5,
      retryDelay: 1000,
    }),
    // Habilita el `@Cron(...)` de `OrderExpiryService` (Task 11). Una sola
    // vez para toda la app, no por módulo.
    ScheduleModule.forRoot(),
    AuthModule,
    CatalogModule,
    DeliveryModule,
    FinanceModule,
    InventoryModule,
    NotificationsModule,
    OrdersModule,
    PaymentsModule,
    PricingModule,
    PromotionsModule,
    RealtimeModule,
    StoreModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
