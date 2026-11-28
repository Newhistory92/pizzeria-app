import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { PricingModule } from '../pricing/pricing.module';
import { StoreSettings } from '../store/entities/store-settings.entity';
import { StoreModule } from '../store/store.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/**
 * `AuthModule` provee `RolesGuard` para `OrdersController`; `PricingModule`
 * da `PricingService.priceOrder` (Task 2); `StoreModule` da
 * `StoreHoursService.isOpenAt` (plan 1). No se importa `DeliveryModule`:
 * `OrdersService` resuelve dirección/zona con SQL crudo directo a
 * `addresses`/`delivery_zones` (mismo patrón que `ZoneResolverService`),
 * sin depender de que `DeliveryModule` exporte nada.
 *
 * `TypeOrmModule.forFeature([StoreSettings])` se declara ACÁ (en vez de
 * depender de que `StoreModule` exporte su propio repositorio, que no
 * exporta) para que `OrdersService` pueda inyectar
 * `Repository<StoreSettings>` directamente — ver el comentario de
 * `OrdersService` sobre por qué esa lectura no usa SQL crudo.
 */
@Module({
  imports: [
    AuthModule,
    PricingModule,
    StoreModule,
    TypeOrmModule.forFeature([StoreSettings]),
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
