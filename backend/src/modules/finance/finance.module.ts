import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExpensesService } from './expenses.service';
import { FinanceAdminController } from './finance-admin.controller';

/**
 * `AuthModule` da `RolesGuard` (y `StaffWhitelistService`, que ese guard usa
 * para revalidar personal), igual que `InventoryModule`/`OrdersModule` lo
 * importan para sus propios controllers admin. `AuthModule` nunca importa de
 * vuelta a `FinanceModule`, así que no hace falta `forwardRef`.
 *
 * Sin `TypeOrmModule.forFeature`: `ExpensesService` no inyecta ningún
 * `Repository<Expense>` (SQL crudo vía `dataSource.query`, ver su propio
 * comentario), y `@InjectDataSource()` no depende de que ningún módulo
 * registre `forFeature` — mismo caso que `PricingModule`.
 */
@Module({
  imports: [AuthModule],
  controllers: [FinanceAdminController],
  providers: [ExpensesService],
})
export class FinanceModule {}
