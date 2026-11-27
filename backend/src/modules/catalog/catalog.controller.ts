import { Controller, Get, Param } from '@nestjs/common';
import {
  CatalogService,
  PublicCatalogDto,
  ProductCustomizationDto,
} from './catalog.service';

/**
 * Catálogo público (sin JWT): el cliente lo explora antes de iniciar sesión.
 * Solo lectura — el alta/baja/modificación de catálogo es Task 9
 * (`/admin/products` y afines).
 */
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get()
  async getPublicCatalog(): Promise<PublicCatalogDto> {
    return this.catalogService.getPublicCatalog();
  }

  @Get('products/:id')
  async getProduct(
    @Param('id') id: string,
  ): Promise<ProductCustomizationDto> {
    return this.catalogService.getProductForCustomization(id);
  }
}
