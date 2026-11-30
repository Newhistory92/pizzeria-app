import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceTokensController } from './device-tokens.controller';

/**
 * `AuthModule` provee `RolesGuard` para `DeviceTokensController` (mismo
 * patrón que `OrdersModule`/`PaymentsModule`/`DeliveryModule`/`StoreModule`).
 */
@Module({
  imports: [AuthModule],
  controllers: [DeviceTokensController],
})
export class NotificationsModule {}
