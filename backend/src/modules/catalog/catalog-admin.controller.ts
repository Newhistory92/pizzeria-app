import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  PayloadTooLargeException,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import {
  AdminCrustDto,
  AdminIngredientDto,
  AdminModifierGroupDto,
  AdminModifierOptionDto,
  AdminProductDto,
  AdminSizeDto,
  CatalogService,
  CreateCrustInput,
  CreateIngredientInput,
  CreateModifierGroupInput,
  CreateModifierOptionInput,
  CreateProductInput,
  CreateSizeInput,
  UpdateCrustInput,
  UpdateIngredientInput,
  UpdateModifierGroupInput,
  UpdateModifierOptionInput,
  UpdateProductInput,
  UpdateSizeInput,
} from './catalog.service';
import {
  ProductImageService,
  StoredProductImage,
} from './product-image.service';

interface SetAvailabilityRequest {
  active: boolean;
}

interface SetPriceRequest {
  extraPriceCents?: number;
  priceCents?: number;
}

/**
 * ABM de catálogo para el mostrador/back-office. A diferencia de
 * `CatalogController` (lectura pública, sin JWT), todo acá exige `RolesGuard`
 * y, por default, rol `admin` (`@Roles(UserRole.ADMIN)` a nivel de clase).
 *
 * La única excepción es `PATCH /admin/products/:id/availability`, que
 * sobreescribe con `@Roles(UserRole.ADMIN, UserRole.STAFF)`: la matriz de
 * permisos del diseño deja a cocina/mostrador activar o desactivar un
 * producto (ej. "se acabó la mozzarella") pero no tocar precios ni el resto
 * del catálogo — eso sigue siendo admin-only.
 */
@Controller('admin')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class CatalogAdminController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly productImageService: ProductImageService,
  ) {}

  // --- Products ------------------------------------------------------

  @Post('products')
  createProduct(@Body() body: CreateProductInput): Promise<AdminProductDto> {
    return this.catalogService.createProduct(body);
  }

  /**
   * `POST /admin/products/:id/image` (multipart, campo `file`). Sólo admin
   * — a diferencia de `setAvailability`, acá no hay excepción para staff:
   * la matriz de permisos del diseño deja la foto del producto como parte
   * del ABM de catálogo completo, no del día a día de mostrador/cocina.
   *
   * Genera dos WebP (detalle 1200px, tarjeta 600px — ver
   * `ProductImageService.store`) y los persiste en el producto mediante
   * `catalogService.updateProduct`, que ya tira 404 si el id no existe.
   */
  @Post('products/:id/image')
  async uploadProductImage(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
  ): Promise<StoredProductImage> {
    const part = await request.file();
    if (!part) {
      throw new BadRequestException(
        'Falta el archivo de la imagen (campo "file")',
      );
    }

    // El límite de 8 MB ya se aplica en la capa de multipart
    // (`registerUploadPlugins`), mientras se lee el stream: busboy corta la
    // lectura ahí y marca `part.file.truncated`. Según la carrera entre el
    // evento `limit` y el fin del stream, `toBuffer()` puede tirar
    // `RequestFileTooLargeError` por su cuenta, o resolver con el buffer
    // parcial sin tirar — por eso ambos casos se tratan acá como 413, sin
    // confiar únicamente en que `toBuffer()` haya tirado. Lo que nunca se
    // hace es comparar `buffer.length` contra un límite propio: la verdad
    // de si se cortó viene siempre de busboy (`truncated`/el código de
    // error de la librería), nunca de un chequeo manual después del hecho.
    let buffer: Buffer;
    try {
      buffer = await part.toBuffer();
    } catch (err) {
      if (err instanceof Error && (err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
        throw new PayloadTooLargeException(
          'El archivo supera el límite de 8 MB',
        );
      }
      throw err;
    }
    if (part.file.truncated) {
      throw new PayloadTooLargeException(
        'El archivo supera el límite de 8 MB',
      );
    }

    const stored = await this.productImageService.store(
      buffer,
      part.mimetype,
    );

    await this.catalogService.updateProduct(id, {
      imageUrl: stored.imageUrl,
      imageThumbUrl: stored.imageThumbUrl,
    });

    return stored;
  }

  @Patch('products/:id')
  updateProduct(
    @Param('id') id: string,
    @Body() body: UpdateProductInput,
  ): Promise<AdminProductDto> {
    return this.catalogService.updateProduct(id, body);
  }

  @Delete('products/:id')
  @HttpCode(200)
  async deleteProduct(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.softDeleteProduct(id);
    return { ok: true };
  }

  @Patch('products/:id/availability')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  async setAvailability(
    @Param('id') id: string,
    @Body() body: SetAvailabilityRequest,
  ): Promise<{ ok: true }> {
    await this.catalogService.setProductAvailability(id, body.active);
    return { ok: true };
  }

  // --- Sizes -----------------------------------------------------------

  @Post('sizes')
  createSize(@Body() body: CreateSizeInput): Promise<AdminSizeDto> {
    return this.catalogService.createSize(body);
  }

  @Patch('sizes/:id')
  updateSize(
    @Param('id') id: string,
    @Body() body: UpdateSizeInput,
  ): Promise<AdminSizeDto> {
    return this.catalogService.updateSize(id, body);
  }

  @Delete('sizes/:id')
  @HttpCode(200)
  async deleteSize(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.deleteSize(id);
    return { ok: true };
  }

  // --- Crusts ------------------------------------------------------------

  @Post('crusts')
  createCrust(@Body() body: CreateCrustInput): Promise<AdminCrustDto> {
    return this.catalogService.createCrust(body);
  }

  @Patch('crusts/:id')
  updateCrust(
    @Param('id') id: string,
    @Body() body: UpdateCrustInput,
  ): Promise<AdminCrustDto> {
    return this.catalogService.updateCrust(id, body);
  }

  @Delete('crusts/:id')
  @HttpCode(200)
  async deleteCrust(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.deleteCrust(id);
    return { ok: true };
  }

  @Put('crusts/:id/prices/:sizeId')
  @HttpCode(200)
  async setCrustPrice(
    @Param('id') id: string,
    @Param('sizeId') sizeId: string,
    @Body() body: SetPriceRequest,
  ): Promise<{ ok: true }> {
    await this.catalogService.setCrustPrice(
      id,
      sizeId,
      body.extraPriceCents as number,
    );
    return { ok: true };
  }

  @Delete('crusts/:id/prices/:sizeId')
  @HttpCode(200)
  async deleteCrustPrice(
    @Param('id') id: string,
    @Param('sizeId') sizeId: string,
  ): Promise<{ ok: true }> {
    await this.catalogService.deleteCrustPrice(id, sizeId);
    return { ok: true };
  }

  // --- Ingredients ---------------------------------------------------

  @Post('ingredients')
  createIngredient(
    @Body() body: CreateIngredientInput,
  ): Promise<AdminIngredientDto> {
    return this.catalogService.createIngredient(body);
  }

  @Patch('ingredients/:id')
  updateIngredient(
    @Param('id') id: string,
    @Body() body: UpdateIngredientInput,
  ): Promise<AdminIngredientDto> {
    return this.catalogService.updateIngredient(id, body);
  }

  @Delete('ingredients/:id')
  @HttpCode(200)
  async deleteIngredient(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.deleteIngredient(id);
    return { ok: true };
  }

  // --- Modifier groups -----------------------------------------------

  @Post('modifier-groups')
  createModifierGroup(
    @Body() body: CreateModifierGroupInput,
  ): Promise<AdminModifierGroupDto> {
    return this.catalogService.createModifierGroup(body);
  }

  @Patch('modifier-groups/:id')
  updateModifierGroup(
    @Param('id') id: string,
    @Body() body: UpdateModifierGroupInput,
  ): Promise<AdminModifierGroupDto> {
    return this.catalogService.updateModifierGroup(id, body);
  }

  @Delete('modifier-groups/:id')
  @HttpCode(200)
  async deleteModifierGroup(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.deleteModifierGroup(id);
    return { ok: true };
  }

  // --- Modifier options ------------------------------------------------

  @Post('modifier-options')
  createModifierOption(
    @Body() body: CreateModifierOptionInput,
  ): Promise<AdminModifierOptionDto> {
    return this.catalogService.createModifierOption(body);
  }

  @Patch('modifier-options/:id')
  updateModifierOption(
    @Param('id') id: string,
    @Body() body: UpdateModifierOptionInput,
  ): Promise<AdminModifierOptionDto> {
    return this.catalogService.updateModifierOption(id, body);
  }

  @Delete('modifier-options/:id')
  @HttpCode(200)
  async deleteModifierOption(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.deleteModifierOption(id);
    return { ok: true };
  }

  @Put('modifier-options/:id/prices/:sizeId')
  @HttpCode(200)
  async setModifierOptionPrice(
    @Param('id') id: string,
    @Param('sizeId') sizeId: string,
    @Body() body: SetPriceRequest,
  ): Promise<{ ok: true }> {
    await this.catalogService.setModifierOptionPrice(
      id,
      sizeId,
      body.priceCents as number,
    );
    return { ok: true };
  }

  @Delete('modifier-options/:id/prices/:sizeId')
  @HttpCode(200)
  async deleteModifierOptionPrice(
    @Param('id') id: string,
    @Param('sizeId') sizeId: string,
  ): Promise<{ ok: true }> {
    await this.catalogService.deleteModifierOptionPrice(id, sizeId);
    return { ok: true };
  }
}
