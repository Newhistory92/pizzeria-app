import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OAuth2Client } from 'google-auth-library';
import { User } from './entities/user.entity';
import { AuthController } from './auth.controller';
import { AuthService, GOOGLE_OAUTH_CLIENT } from './auth.service';

@Module({
  imports: [TypeOrmModule.forFeature([User])],
  controllers: [AuthController],
  providers: [
    AuthService,
    {
      provide: GOOGLE_OAUTH_CLIENT,
      // Sin `clientId` fijo: `loginWithGoogle` pasa la lista completa de
      // `GOOGLE_CLIENT_IDS` como `audience` en cada llamada a
      // `verifyIdToken`, así que el cliente no necesita conocerlos de
      // antemano.
      useFactory: () => new OAuth2Client(),
    },
  ],
})
export class AuthModule {}
