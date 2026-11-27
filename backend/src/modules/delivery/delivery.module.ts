import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Address } from './entities/address.entity';
import { DeliveryZone } from './entities/delivery-zone.entity';
import { ZoneResolverService } from './zone-resolver.service';
import { ZonesAdminController } from './zones-admin.controller';
import { ZonesController } from './zones.controller';

@Module({
  // `AuthModule` provee `RolesGuard` (y la `StaffWhitelistService` de la que
  // depende), consumida por `ZonesAdminController` (Task 11).
  imports: [TypeOrmModule.forFeature([DeliveryZone, Address]), AuthModule],
  controllers: [ZonesController, ZonesAdminController],
  providers: [ZoneResolverService],
})
export class DeliveryModule {}
