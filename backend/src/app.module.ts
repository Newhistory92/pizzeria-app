import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { dataSource } from './database/data-source';
import { HealthController } from './health/health.controller';
import { AuthModule } from './modules/auth/auth.module';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      ...dataSource.options,
      // Falla rápido si la base no está disponible en vez de colgar ~30s
      // con los defaults de Nest (10 intentos x 3s).
      retryAttempts: 5,
      retryDelay: 1000,
    }),
    AuthModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
