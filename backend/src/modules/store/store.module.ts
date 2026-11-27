import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BusinessHours } from './entities/business-hours.entity';
import { StoreSettings } from './entities/store-settings.entity';
import { StoreController } from './store.controller';
import { StoreHoursService } from './store-hours.service';

@Module({
  imports: [TypeOrmModule.forFeature([StoreSettings, BusinessHours])],
  controllers: [StoreController],
  providers: [StoreHoursService],
  exports: [StoreHoursService],
})
export class StoreModule {}
