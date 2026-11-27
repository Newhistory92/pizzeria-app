import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { dataSource } from './database/data-source';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      ...dataSource.options,
      // Falla rápido si la base no está disponible en vez de colgar ~30s
      // con los defaults de Nest (10 intentos x 3s).
      retryAttempts: 5,
      retryDelay: 1000,
    }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
