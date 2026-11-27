import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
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
  constructor(private readonly catalogService: CatalogService) {}

  // --- Products ------------------------------------------------------

  @Post('products')
  createProduct(@Body() body: CreateProductInput): Promise<AdminProductDto> {
    return this.catalogService.createProduct(body);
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
