import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BusinessHours } from './entities/business-hours.entity';
import { StoreSettings } from './entities/store-settings.entity';
import { StoreAdminController } from './store-admin.controller';
import { StoreController } from './store.controller';
import { StoreHoursService } from './store-hours.service';

@Module({
  // `AuthModule` provee `RolesGuard` (y la `StaffWhitelistService` de la que
  // depende), consumidas por `StoreAdminController` (Task 11).
  imports: [TypeOrmModule.forFeature([StoreSettings, BusinessHours]), AuthModule],
  controllers: [StoreController, StoreAdminController],
  providers: [StoreHoursService],
  exports: [StoreHoursService, TypeOrmModule],
})
export class StoreModule {}
