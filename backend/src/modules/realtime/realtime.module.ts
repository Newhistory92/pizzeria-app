import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersGateway } from './orders.gateway';

/**
 * Módulo de tiempo real (Socket.IO). Importa `AuthModule` por
 * `StaffWhitelistService`, que `OrdersGateway.handleConnection` necesita
 * para revalidar el acceso de personal en cada conexión, igual que
 * `RolesGuard` lo hace en cada request HTTP.
 */
@Module({
  imports: [AuthModule],
  providers: [OrdersGateway],
  exports: [OrdersGateway],
})
export class RealtimeModule {}
