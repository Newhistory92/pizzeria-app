import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExpensesService } from './expenses.service';
import { FinanceAdminController } from './finance-admin.controller';
import { FinanceService } from './finance.service';

/**
 * `AuthModule` da `RolesGuard` (y `StaffWhitelistService`, que ese guard usa
 * para revalidar personal), igual que `InventoryModule`/`OrdersModule` lo
 * importan para sus propios controllers admin. `AuthModule` nunca importa de
 * vuelta a `FinanceModule`, así que no hace falta `forwardRef`.
 *
 * Sin `TypeOrmModule.forFeature`: ni `ExpensesService` ni `FinanceService`
 * (Task 6) inyectan ningún `Repository<...>` (SQL crudo vía
 * `dataSource.query`, ver el comentario de cada uno), y `@InjectDataSource()`
 * no depende de que ningún módulo registre `forFeature` — mismo caso que
 * `PricingModule`.
 *
 * `FinanceService` se exporta (Task 1 del plan de fundaciones del
 * dashboard): `OrdersModule` la importa para que `OrdersService.findHistory`
 * reuse `resolveBusinessDayWindowUtc` (el helper de día comercial de este
 * módulo) en vez de reimplementar esa aritmética. `FinanceModule` nunca
 * importa `OrdersModule` de vuelta, así que no hace falta `forwardRef`.
 */
@Module({
  imports: [AuthModule],
  controllers: [FinanceAdminController],
  providers: [ExpensesService, FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
