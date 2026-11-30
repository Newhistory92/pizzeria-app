import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrderEventsService } from './order-events.service';
import { OrdersGateway } from './orders.gateway';

/**
 * Módulo de tiempo real (Socket.IO). Importa `AuthModule` por
 * `StaffWhitelistService`, que `OrdersGateway.handleConnection` necesita
 * para revalidar el acceso de personal en cada conexión, igual que
 * `RolesGuard` lo hace en cada request HTTP.
 *
 * `OrderEventsService` (Task 3) se declara acá, junto al `OrdersGateway` que
 * envuelve: depende únicamente de ese gateway (mismo módulo), nunca de
 * `OrdersModule`/`PaymentsModule`. Por eso `OrdersModule`/`PaymentsModule`
 * pueden importar este módulo en un solo sentido, sin `forwardRef`: este
 * módulo nunca importa de vuelta a ninguno de los dos.
 *
 * `NotificationsModule` se importa acá (Task 6) para que
 * `OrderEventsService` pueda inyectar `OrderPushService` y disparar el push
 * desde el mismo (único) punto de emisión. `OrderPushService` sólo depende
 * de `ExpoPushClient` y de la tabla `device_tokens` — nada de
 * `RealtimeModule` —, así que esta es una dependencia en un solo sentido, sin
 * `forwardRef`.
 */
@Module({
  imports: [AuthModule, NotificationsModule],
  providers: [OrdersGateway, OrderEventsService],
  exports: [OrdersGateway, OrderEventsService],
})
export class RealtimeModule {}
