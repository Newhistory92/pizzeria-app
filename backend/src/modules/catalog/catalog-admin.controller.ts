import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { FastifyRequest } from 'fastify';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import {
  AdminCategoryDto,
  AdminCrustDto,
  AdminCrustWithPricesDto,
  AdminIngredientDto,
  AdminIngredientOptionDto,
  AdminModifierGroupDto,
  AdminModifierOptionDto,
  AdminProductDetailDto,
  AdminProductDto,
  AdminProductListItem,
  AdminSizeDto,
  CatalogService,
  CreateCategoryInput,
  CreateCrustInput,
  CreateIngredientInput,
  CreateModifierGroupInput,
  CreateModifierOptionInput,
  CreateProductInput,
  CreateSizeInput,
  UpdateCategoryInput,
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

// --- Combos (Task 3) ----------------------------------------------------

interface ComboItemRequest {
  productId?: unknown;
  sizeId?: unknown;
  crustId?: unknown;
  quantity?: unknown;
}

interface CreateComboRequest {
  name?: unknown;
  priceCents?: unknown;
  items?: unknown;
}

interface UpdateComboRequest {
  name?: unknown;
  priceCents?: unknown;
  active?: unknown;
  items?: unknown;
}

interface ParsedComboItem {
  productId: string;
  sizeId: string;
  crustId: string;
  quantity: number;
}

export interface AdminComboItemDto {
  productId: string;
  sizeId: string;
  crustId: string;
  quantity: number;
}

export interface AdminComboDto {
  id: string;
  name: string;
  priceCents: number;
  active: boolean;
  items: AdminComboItemDto[];
}

interface ComboRow {
  id: string;
  name: string;
  price_cents: number;
  active: boolean;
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
    // Combos (Task 3) no pasan por `CatalogService`: siguen el mismo patrón
    // que `ZonesAdminController` (SQL crudo propio del controller, sin una
    // capa de servicio intermedia) porque toda su lógica es ABM + validación,
    // sin nada que otro módulo necesite reutilizar.
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  // --- Products ------------------------------------------------------

  /**
   * `GET /admin/products?includeDeleted=` (admin + staff, Task 3 del plan
   * de fundaciones del dashboard): mismo override que `setAvailability` —
   * staff necesita ver un producto inactivo para poder reactivarlo, cosa
   * que el catálogo público (`CatalogController`) esconde a propósito.
   * `includeDeleted` sólo entra como `true` si el string es exactamente
   * `"true"`; cualquier otro valor (ausente, `"1"`, `"false"`) es `false`,
   * igual que el resto de los query params boolean-ish de este backend no
   * tira 400 por un valor no reconocido — simplemente no activa el filtro.
   */
  @Get('products')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  listProducts(
    @Query('includeDeleted') includeDeleted?: string,
  ): Promise<AdminProductListItem[]> {
    return this.catalogService.listProductsForAdmin({
      includeDeleted: includeDeleted === 'true',
    });
  }

  /**
   * `GET /admin/products/:id` (sólo admin, sin override de `@Roles`): el
   * detalle del producto con todos sus tamaños, incluidos los inactivos.
   */
  @Get('products/:id')
  getProduct(@Param('id') id: string): Promise<AdminProductDetailDto> {
    return this.catalogService.getProductForAdmin(id);
  }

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

  // --- Categories / sizes (lectura para los selectores del editor) -----

  @Get('categories')
  listCategories(): Promise<AdminCategoryDto[]> {
    return this.catalogService.listCategoriesForAdmin();
  }

  @Get('sizes')
  listSizes(): Promise<AdminSizeDto[]> {
    return this.catalogService.listSizesForAdmin();
  }

  @Get('ingredients')
  listIngredients(): Promise<AdminIngredientOptionDto[]> {
    return this.catalogService.listIngredientsForAdmin();
  }

  // --- Categories --------------------------------------------------------

  @Post('categories')
  createCategory(@Body() body: CreateCategoryInput): Promise<AdminCategoryDto> {
    return this.catalogService.createCategory(body);
  }

  @Patch('categories/:id')
  updateCategory(
    @Param('id') id: string,
    @Body() body: UpdateCategoryInput,
  ): Promise<AdminCategoryDto> {
    return this.catalogService.updateCategory(id, body);
  }

  @Delete('categories/:id')
  @HttpCode(200)
  async deleteCategory(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.deleteCategory(id);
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

  @Get('crusts')
  listCrusts(): Promise<AdminCrustWithPricesDto[]> {
    return this.catalogService.listCrustsWithPrices();
  }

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

  /**
   * `POST /admin/ingredients/:id/archive` y `/restore` (Task 2 del plan de
   * Stock): sin override de `@Roles` — la clase ya es admin-only, y acá no
   * hay excepción para staff como la de `setAvailability`.
   */
  @Post('ingredients/:id/archive')
  @HttpCode(200)
  async archiveIngredient(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.archiveIngredient(id);
    return { ok: true };
  }

  @Post('ingredients/:id/restore')
  @HttpCode(200)
  async restoreIngredient(@Param('id') id: string): Promise<{ ok: true }> {
    await this.catalogService.restoreIngredient(id);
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

  // --- Combos (Task 3) ------------------------------------------------
  //
  // Sin `DELETE` físico: un combo se desactiva con `PATCH .../:id` +
  // `{ active: false }`, igual que `setProductAvailability` para productos.
  // La validación de "incotizable" (ningún precio de masa/tamaño, ningún
  // grupo de modificadores obligatorio) corre ANTES de escribir nada, mismo
  // criterio que `assertSizesCents` en `CatalogService.createProduct`: un
  // combo a medio insertar que falla en el segundo ítem es peor que
  // rechazarlo entero de entrada.

  @Post('combos')
  async createCombo(@Body() body: CreateComboRequest): Promise<AdminComboDto> {
    const name = this.assertComboName(body?.name);
    const priceCents = this.assertComboPriceCents(body?.priceCents);
    const items = this.assertComboItems(body?.items);
    await this.assertItemsPriceable(items);

    return this.dataSource.transaction(async (manager) => {
      const [combo]: ComboRow[] = await manager.query(
        `insert into combos (name, price_cents, active) values ($1, $2, true)
         returning id, name, price_cents, active`,
        [name, priceCents],
      );
      await this.insertComboItems(manager, combo.id, items);
      return this.toAdminComboDto(combo, items);
    });
  }

  @Get('combos')
  async listCombos(): Promise<AdminComboDto[]> {
    const combos: ComboRow[] = await this.dataSource.query(
      `select id, name, price_cents, active from combos order by name asc`,
    );
    if (combos.length === 0) {
      return [];
    }
    const itemsByCombo = await this.loadComboItems(combos.map((c) => c.id));
    return combos.map((combo) =>
      this.toAdminComboDto(combo, itemsByCombo.get(combo.id) ?? []),
    );
  }

  @Patch('combos/:id')
  async updateCombo(
    @Param('id') id: string,
    @Body() body: UpdateComboRequest,
  ): Promise<AdminComboDto> {
    const current = await this.findComboOrFail(id);

    const name =
      body?.name !== undefined ? this.assertComboName(body.name) : current.name;
    const priceCents =
      body?.priceCents !== undefined
        ? this.assertComboPriceCents(body.priceCents)
        : current.priceCents;
    if (body?.active !== undefined && typeof body.active !== 'boolean') {
      throw new BadRequestException('active debe ser boolean');
    }
    const active =
      body?.active !== undefined ? (body.active as boolean) : current.active;

    let items: ParsedComboItem[] | undefined;
    if (body?.items !== undefined) {
      items = this.assertComboItems(body.items);
      await this.assertItemsPriceable(items);
    }

    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `update combos set name = $1, price_cents = $2, active = $3 where id = $4`,
        [name, priceCents, active, id],
      );
      if (items !== undefined) {
        // Reemplazo completo: se borran los ítems viejos y se insertan los
        // nuevos, en vez de intentar un diff — mismo enfoque que
        // `ZonesAdminController` no necesita acá por no tener sub-filas,
        // pero es el que ya usa `upsertModifierGroup`-style ABM de este
        // mismo controller para colecciones completas.
        await manager.query(`delete from combo_items where combo_id = $1`, [
          id,
        ]);
        await this.insertComboItems(manager, id, items);
      }
    });

    return this.findComboOrFail(id);
  }

  private async insertComboItems(
    manager: EntityManager,
    comboId: string,
    items: ParsedComboItem[],
  ): Promise<void> {
    for (const item of items) {
      await manager.query(
        `insert into combo_items (combo_id, product_id, size_id, crust_id, quantity)
         values ($1, $2, $3, $4, $5)`,
        [comboId, item.productId, item.sizeId, item.crustId, item.quantity],
      );
    }
  }

  private async loadComboItems(
    comboIds: string[],
  ): Promise<Map<string, AdminComboItemDto[]>> {
    const rows: Array<{
      combo_id: string;
      product_id: string;
      size_id: string;
      crust_id: string;
      quantity: number;
    }> = await this.dataSource.query(
      `select combo_id, product_id, size_id, crust_id, quantity
       from combo_items where combo_id = any($1)`,
      [comboIds],
    );
    const itemsByCombo = new Map<string, AdminComboItemDto[]>();
    for (const row of rows) {
      const list = itemsByCombo.get(row.combo_id) ?? [];
      list.push({
        productId: row.product_id,
        sizeId: row.size_id,
        crustId: row.crust_id,
        quantity: Number(row.quantity),
      });
      itemsByCombo.set(row.combo_id, list);
    }
    return itemsByCombo;
  }

  private toAdminComboDto(
    combo: ComboRow,
    items: AdminComboItemDto[] | ParsedComboItem[],
  ): AdminComboDto {
    return {
      id: combo.id,
      name: combo.name,
      priceCents: Number(combo.price_cents),
      active: combo.active,
      items: items.map((item) => ({
        productId: item.productId,
        sizeId: item.sizeId,
        crustId: item.crustId,
        quantity: item.quantity,
      })),
    };
  }

  private async findComboOrFail(id: string): Promise<AdminComboDto> {
    const [row]: ComboRow[] = await this.dataSource.query(
      `select id, name, price_cents, active from combos where id = $1`,
      [id],
    );
    if (!row) {
      throw new NotFoundException(`Combo ${id} no encontrado`);
    }
    const itemsByCombo = await this.loadComboItems([id]);
    return this.toAdminComboDto(row, itemsByCombo.get(id) ?? []);
  }

  private assertComboName(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new BadRequestException('name es requerido');
    }
    return raw;
  }

  private assertComboPriceCents(raw: unknown): number {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
      throw new BadRequestException(
        'priceCents debe ser un entero mayor a cero',
      );
    }
    return raw;
  }

  private assertComboItems(raw: unknown): ParsedComboItem[] {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new BadRequestException('items debe ser un array no vacío');
    }
    return raw.map((rawItem, index) => {
      const item = (rawItem ?? {}) as ComboItemRequest;
      if (typeof item.productId !== 'string' || item.productId.length === 0) {
        throw new BadRequestException(`items[${index}].productId es requerido`);
      }
      if (typeof item.sizeId !== 'string' || item.sizeId.length === 0) {
        throw new BadRequestException(`items[${index}].sizeId es requerido`);
      }
      if (typeof item.crustId !== 'string' || item.crustId.length === 0) {
        throw new BadRequestException(`items[${index}].crustId es requerido`);
      }
      if (
        typeof item.quantity !== 'number' ||
        !Number.isInteger(item.quantity) ||
        item.quantity <= 0
      ) {
        throw new BadRequestException(
          `items[${index}].quantity debe ser un entero mayor a cero`,
        );
      }
      return {
        productId: item.productId,
        sizeId: item.sizeId,
        crustId: item.crustId,
        quantity: item.quantity,
      };
    });
  }

  /**
   * Valida que cada ítem sea cotizable por `PricingService` antes de
   * guardarlo: existe fila en `crust_prices` para (crustId, sizeId) —
   * `pricing.service.ts:254-265` tira `BadRequestException` si no, al
   * cotizar el pedido real — y ningún producto del combo tiene un grupo de
   * modificadores obligatorio (`min_select > 0`, propio o global vía
   * `product_id is null`): un ítem de combo nunca elige modificadores (ver
   * `CombosService.expandCombos`, que expande cada ítem con `addedOptionIds`
   * vacío), así que un grupo obligatorio deja a ese producto imposible de
   * cotizar dentro de un combo.
   */
  private async assertItemsPriceable(items: ParsedComboItem[]): Promise<void> {
    const crustIds = [...new Set(items.map((item) => item.crustId))];
    const sizeIds = [...new Set(items.map((item) => item.sizeId))];
    const priceRows: Array<{ crust_id: string; size_id: string }> =
      await this.dataSource.query(
        `select crust_id, size_id from crust_prices
         where crust_id = any($1) and size_id = any($2)`,
        [crustIds, sizeIds],
      );
    const priceable = new Set(
      priceRows.map((row) => `${row.crust_id}:${row.size_id}`),
    );
    for (const item of items) {
      if (!priceable.has(`${item.crustId}:${item.sizeId}`)) {
        throw new BadRequestException(
          `No hay precio de la masa elegida para el tamaño del ítem (producto ${item.productId})`,
        );
      }
    }

    const productIds = [...new Set(items.map((item) => item.productId))];
    const groupRows: Array<{ product_id: string | null }> =
      await this.dataSource.query(
        `select product_id from modifier_groups
         where (product_id = any($1) or product_id is null) and min_select > 0`,
        [productIds],
      );
    if (groupRows.length > 0) {
      const hasGlobalMandatoryGroup = groupRows.some(
        (row) => row.product_id === null,
      );
      const productIdsWithMandatoryGroup = new Set(
        groupRows
          .filter((row) => row.product_id !== null)
          .map((row) => row.product_id as string),
      );
      const offending = items.find(
        (item) =>
          hasGlobalMandatoryGroup ||
          productIdsWithMandatoryGroup.has(item.productId),
      );
      if (offending) {
        throw new BadRequestException(
          `El producto ${offending.productId} tiene modificadores obligatorios y no puede incluirse en un combo`,
        );
      }
    }
  }
}
