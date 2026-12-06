import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RealtimeModule } from '../realtime/realtime.module';
import { OrderIngredientConsumption } from './entities/order-ingredient-consumption.entity';
import { InventoryService } from './inventory.service';

/**
 * `InventoryService.freezeConsumption` (Task 2) se exporta para que
 * `OrdersModule` pueda inyectarlo en `OrdersService`, que lo llama dentro de
 * la misma transacción de `createOrder` que inserta el pedido.
 *
 * `RealtimeModule` (Task 4 del plan de stock por receta) da
 * `OrdersGateway.emitStockAlert`, que `InventoryService.alertIfCrossedMinimum`
 * llama al cruzar el mínimo de un insumo. `RealtimeModule` nunca importa de
 * vuelta a `InventoryModule` (ver el comentario de `RealtimeModule`), así que
 * esto es una dependencia en un solo sentido, sin `forwardRef`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([OrderIngredientConsumption]),
    RealtimeModule,
  ],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
