import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CatalogAdminController } from './catalog-admin.controller';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { CombosService } from './combos.service';
import { ProductImageService } from './product-image.service';

@Module({
  // `AuthModule` provee `RolesGuard` (y la `StaffWhitelistService` que este
  // depende) consumidas por `CatalogAdminController` (Task 9).
  imports: [AuthModule],
  controllers: [CatalogController, CatalogAdminController],
  providers: [CatalogService, ProductImageService, CombosService],
  // `CombosService` se exporta porque Task 4 (pedidos) lo necesita para
  // expandir combos a líneas reales antes de cotizar con `PricingService`.
  // `ProductImageService` se exporta porque `PromotionsModule` lo reutiliza
  // para el banner de promociones (Task 9 del plan de marketing) — mismo
  // procesamiento WebP detalle/tarjeta, sin duplicarlo.
  exports: [CatalogService, CombosService, ProductImageService],
})
export class CatalogModule {}
