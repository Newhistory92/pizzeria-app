import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderIngredientConsumption } from './entities/order-ingredient-consumption.entity';
import { InventoryService } from './inventory.service';

/**
 * `InventoryService.freezeConsumption` (Task 2) se exporta para que
 * `OrdersModule` pueda inyectarlo en `OrdersService`, que lo llama dentro de
 * la misma transacción de `createOrder` que inserta el pedido.
 */
@Module({
  imports: [TypeOrmModule.forFeature([OrderIngredientConsumption])],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
