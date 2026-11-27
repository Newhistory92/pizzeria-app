import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Address } from './entities/address.entity';
import { DeliveryZone } from './entities/delivery-zone.entity';
import { ZoneResolverService } from './zone-resolver.service';
import { ZonesController } from './zones.controller';

@Module({
  imports: [TypeOrmModule.forFeature([DeliveryZone, Address])],
  controllers: [ZonesController],
  providers: [ZoneResolverService],
})
export class DeliveryModule {}
