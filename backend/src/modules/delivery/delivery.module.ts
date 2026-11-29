import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AddressesController } from './addresses.controller';
import { Address } from './entities/address.entity';
import { DeliveryZone } from './entities/delivery-zone.entity';
import { ZoneResolverService } from './zone-resolver.service';
import { ZonesAdminController } from './zones-admin.controller';
import { ZonesController } from './zones.controller';

@Module({
  // `AuthModule` provee `RolesGuard` (y la `StaffWhitelistService` de la que
  // depende), consumida por `ZonesAdminController` (Task 11) y por
  // `AddressesController` (Task 1).
  imports: [TypeOrmModule.forFeature([DeliveryZone, Address]), AuthModule],
  controllers: [ZonesController, ZonesAdminController, AddressesController],
  providers: [ZoneResolverService],
  // `OrdersModule` re-resuelve la zona por punto al crear cada pedido
  // (final review, Important 5).
  exports: [ZoneResolverService],
})
export class DeliveryModule {}
