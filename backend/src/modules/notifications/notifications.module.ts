import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceTokensController } from './device-tokens.controller';
import { EXPO_PUSH_CLIENT, ExpoPushHttpClient } from './expo-push.client';
import { OrderPushService } from './order-push.service';

/**
 * `AuthModule` provee `RolesGuard` para `DeviceTokensController` (mismo
 * patrón que `OrdersModule`/`PaymentsModule`/`DeliveryModule`/`StoreModule`).
 *
 * `EXPO_PUSH_CLIENT` se provee y exporta acá (mismo patrón de token de
 * inyección que `MERCADO_PAGO_CLIENT` en `MercadoPagoModule`) para que
 * Task 6 pueda inyectarlo donde lo necesite sin depender de
 * `ExpoPushHttpClient` concreto, y los tests puedan reemplazarlo con
 * `overrideProvider(EXPO_PUSH_CLIENT)`.
 *
 * `OrderPushService` (Task 6) también se exporta: `RealtimeModule` la
 * importa para inyectarla en `OrderEventsService`, el único punto de
 * emisión del plan.
 */
@Module({
  imports: [AuthModule],
  controllers: [DeviceTokensController],
  providers: [
    { provide: EXPO_PUSH_CLIENT, useClass: ExpoPushHttpClient },
    OrderPushService,
  ],
  exports: [EXPO_PUSH_CLIENT, OrderPushService],
})
export class NotificationsModule {}
