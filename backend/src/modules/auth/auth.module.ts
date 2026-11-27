import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OAuth2Client } from 'google-auth-library';
import { RolesGuard } from '../../common/roles.guard';
import { StaffAllowedEmail } from './entities/staff-allowed-email.entity';
import { User } from './entities/user.entity';
import { AuthController } from './auth.controller';
import { AuthService, GOOGLE_OAUTH_CLIENT } from './auth.service';
import { StaffAdminController } from './staff-admin.controller';
import { StaffWhitelistService } from './staff-whitelist.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, StaffAllowedEmail])],
  controllers: [AuthController, StaffAdminController],
  providers: [
    AuthService,
    StaffWhitelistService,
    RolesGuard,
    {
      provide: GOOGLE_OAUTH_CLIENT,
      // Sin `clientId` fijo: `loginWithGoogle` pasa la lista completa de
      // `GOOGLE_CLIENT_IDS` como `audience` en cada llamada a
      // `verifyIdToken`, así que el cliente no necesita conocerlos de
      // antemano.
      useFactory: () => new OAuth2Client(),
    },
  ],
  // `RolesGuard` y `StaffWhitelistService` se exportan para que otros
  // módulos (ej. `CatalogModule`, Task 9) puedan aplicar `@UseGuards(RolesGuard)`
  // en sus propios controllers sin reinventar la autorización por rol.
  exports: [RolesGuard, StaffWhitelistService],
})
export class AuthModule {}
