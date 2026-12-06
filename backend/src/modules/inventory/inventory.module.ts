import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderIngredientConsumption } from './entities/order-ingredient-consumption.entity';

@Module({
  imports: [TypeOrmModule.forFeature([OrderIngredientConsumption])],
})
export class InventoryModule {}
