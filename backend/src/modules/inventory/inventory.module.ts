import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { OrderIngredientConsumption } from './entities/order-ingredient-consumption.entity';
import { InventoryAdminController } from './inventory-admin.controller';
import { InventoryService } from './inventory.service';

/**
 * `InventoryService.freezeConsumption` (Task 2) se exporta para que
 * `OrdersModule` pueda inyectarlo en `OrdersService`, que lo llama dentro de
 * la misma transacción de `createOrder` que inserta el pedido.
 *
 * `RealtimeModule` (Task 4 del plan de stock por receta) da
 * `OrdersGateway.emitStockAlert`, que `InventoryService.applyConsumption`/
 * `registerMovement` llaman (después de confirmar su propia transacción, con
 * el payload que `buildCrossedMinimumAlert` calculó) al cruzar el mínimo de
 * un insumo. `RealtimeModule` nunca importa de vuelta a `InventoryModule`
 * (ver el comentario de `RealtimeModule`), así que esto es una dependencia en
 * un solo sentido, sin `forwardRef`.
 *
 * `AuthModule` (Task 5) da `RolesGuard`, que `InventoryAdminController`
 * aplica vía `@UseGuards(RolesGuard)` — mismo motivo por el que
 * `OrdersModule` importa `AuthModule` para `OrdersAdminController`.
 * `AuthModule` nunca importa de vuelta a `InventoryModule`, así que esto
 * tampoco necesita `forwardRef`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([OrderIngredientConsumption]),
    RealtimeModule,
    AuthModule,
  ],
  controllers: [InventoryAdminController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
