import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Get,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { FastifyRequest } from 'fastify';
import { DataSource } from 'typeorm';
import { Roles } from '../../common/roles.decorator';
import { RolesGuard } from '../../common/roles.guard';
import { UserRole } from '../auth/entities/user.entity';
import {
  ProductImageService,
  StoredProductImage,
} from '../catalog/product-image.service';
import { DiscountType } from './entities/promotion.entity';

// --- Request bodies (tipado laxo: la validación real vive en los `assertX`) --

interface PromotionRequestBody {
  name?: unknown;
  discountType?: unknown;
  discountPercent?: unknown;
  discountAmountCents?: unknown;
  daysOfWeek?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  active?: unknown;
  /**
   * Sólo se acepta en `PATCH` (nunca en `POST`, donde la promoción todavía
   * no tiene id para asociarle una foto) y sólo como `null`: es la vía para
   * "quitar la foto" del banner, mismo patrón que `ProductEditor` (dashboard)
   * usa para productos. Para *poner* una foto se usa siempre el endpoint de
   * subida (`POST .../:id/image`), nunca este campo con una URL a mano.
   */
  imageUrl?: unknown;
  imageThumbUrl?: unknown;
  /**
   * Producto al que lleva el banner en la app (opcional). `null` = quitar el
   * vínculo (el banner vuelve a llevar al menú general); un string = atarlo
   * a ese producto, validado contra `products` en `assertProductRef`.
   */
  productId?: unknown;
}

interface CouponRequestBody {
  code?: unknown;
  discountType?: unknown;
  discountPercent?: unknown;
  discountAmountCents?: unknown;
  maxDiscountAmountCents?: unknown;
  minOrderAmountCents?: unknown;
  usageLimitPerUser?: unknown;
  usageLimitTotal?: unknown;
  validFrom?: unknown;
  validTo?: unknown;
  active?: unknown;
}

interface RewardRequestBody {
  name?: unknown;
  stampsRequired?: unknown;
  description?: unknown;
  productId?: unknown;
  sizeId?: unknown;
  crustId?: unknown;
  active?: unknown;
}

// --- DTOs de salida -----------------------------------------------------

export interface AdminPromotionDto {
  id: string;
  name: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  active: boolean;
  imageUrl: string | null;
  imageThumbUrl: string | null;
  productId: string | null;
}

export interface AdminCouponDto {
  id: string;
  code: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
  maxDiscountAmountCents: number | null;
  minOrderAmountCents: number;
  usageLimitPerUser: number | null;
  usageLimitTotal: number | null;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

export interface AdminLoyaltyRewardDto {
  id: string;
  name: string;
  stampsRequired: number;
  description: string;
  productId: string | null;
  sizeId: string | null;
  crustId: string | null;
  active: boolean;
}

// --- Filas crudas, tal como vuelven de `dataSource.query('select *...')` --

interface PromotionRow {
  id: string;
  name: string;
  discount_type: DiscountType;
  discount_percent: number | null;
  discount_amount_cents: number | null;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  active: boolean;
  image_url: string | null;
  image_thumb_url: string | null;
  product_id: string | null;
}

interface CouponRow {
  id: string;
  code: string;
  discount_type: DiscountType;
  discount_percent: number | null;
  discount_amount_cents: number | null;
  max_discount_amount_cents: number | null;
  min_order_amount_cents: number;
  usage_limit_per_user: number | null;
  usage_limit_total: number | null;
  valid_from: Date | string | null;
  valid_to: Date | string | null;
  active: boolean;
}

interface LoyaltyRewardRow {
  id: string;
  name: string;
  stamps_required: number;
  description: string;
  product_id: string | null;
  size_id: string | null;
  crust_id: string | null;
  active: boolean;
}

/**
 * ABM admin de promociones, cupones y premios de fidelidad (Task 8 del plan
 * de marketing). Sin `DELETE` físico en ninguno de los tres recursos: se
 * desactivan con `PATCH .../:id` + `{ active: false }`, mismo criterio que
 * `CatalogAdminController` para combos/productos — una promoción o un cupón
 * ya usado (en `order_discounts`/`coupon_redemptions`) no puede desaparecer
 * de la base sin romper el snapshot de pedidos pasados.
 *
 * Sin capa de servicio intermedia (a diferencia de `FinanceAdminController`):
 * como `CatalogAdminController` con sus combos, toda la lógica es ABM +
 * validación sin nada que otro módulo reutilice, así que el controller habla
 * SQL crudo directo vía `@InjectDataSource()`. Validación a mano, estilo
 * `FinanceAdminController`/`CatalogAdminController`: un método `assertX`
 * privado por campo, cada uno tira `BadRequestException` con un mensaje
 * claro ante un valor inválido, ANTES de tocar la base.
 */
@Controller('promotions-admin')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class PromotionsAdminController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly productImageService: ProductImageService,
  ) {}

  // --- Promotions -------------------------------------------------------

  @Post('promotions')
  async createPromotion(
    @Body() body: PromotionRequestBody,
  ): Promise<AdminPromotionDto> {
    const name = this.assertNonEmptyString(body?.name, 'name');
    const discountType = this.assertDiscountType(body?.discountType);
    const { discountPercent, discountAmountCents } = this.assertDiscountCombo(
      discountType,
      body?.discountPercent,
      body?.discountAmountCents,
    );
    const daysOfWeek = this.assertDaysOfWeek(body?.daysOfWeek);
    const startTime = this.assertTime(body?.startTime, 'startTime');
    const endTime = this.assertTime(body?.endTime, 'endTime');
    this.assertTimeWindowDiffers(startTime, endTime);
    const active =
      body?.active === undefined ? true : this.assertBoolean(body.active, 'active');
    const productId = await this.assertProductRefOrNull(body?.productId);

    const [row]: PromotionRow[] = await this.dataSource.query(
      `insert into promotions
        (name, discount_type, discount_percent, discount_amount_cents, days_of_week, start_time, end_time, active, product_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       returning *`,
      [
        name,
        discountType,
        discountPercent,
        discountAmountCents,
        daysOfWeek,
        startTime,
        endTime,
        active,
        productId,
      ],
    );
    return this.toAdminPromotionDto(row);
  }

  @Get('promotions')
  async listPromotions(): Promise<AdminPromotionDto[]> {
    const rows: PromotionRow[] = await this.dataSource.query(
      `select * from promotions order by name asc`,
    );
    return rows.map((row) => this.toAdminPromotionDto(row));
  }

  @Get('promotions/:id')
  async getPromotion(@Param('id') id: string): Promise<AdminPromotionDto> {
    return this.findPromotionOrFail(id);
  }

  @Patch('promotions/:id')
  async updatePromotion(
    @Param('id') id: string,
    @Body() body: PromotionRequestBody,
  ): Promise<AdminPromotionDto> {
    const current = await this.findPromotionOrFail(id);
    const { addSet, sets, values } = this.createSetBuilder();

    if (body?.name !== undefined) {
      addSet('name', this.assertNonEmptyString(body.name, 'name'));
    }

    const discountTouched =
      body?.discountType !== undefined ||
      body?.discountPercent !== undefined ||
      body?.discountAmountCents !== undefined;
    if (discountTouched) {
      const effectiveType =
        body?.discountType !== undefined
          ? this.assertDiscountType(body.discountType)
          : current.discountType;
      const typeChanged = effectiveType !== current.discountType;
      const rawPercent =
        body?.discountPercent !== undefined
          ? body.discountPercent
          : typeChanged
            ? null
            : current.discountPercent;
      const rawAmount =
        body?.discountAmountCents !== undefined
          ? body.discountAmountCents
          : typeChanged
            ? null
            : current.discountAmountCents;
      const { discountPercent, discountAmountCents } = this.assertDiscountCombo(
        effectiveType,
        rawPercent,
        rawAmount,
      );
      addSet('discount_type', effectiveType);
      addSet('discount_percent', discountPercent);
      addSet('discount_amount_cents', discountAmountCents);
    }

    if (body?.daysOfWeek !== undefined) {
      addSet('days_of_week', this.assertDaysOfWeek(body.daysOfWeek));
    }

    const timeTouched = body?.startTime !== undefined || body?.endTime !== undefined;
    if (timeTouched) {
      const startTime =
        body?.startTime !== undefined
          ? this.assertTime(body.startTime, 'startTime')
          : current.startTime;
      const endTime =
        body?.endTime !== undefined
          ? this.assertTime(body.endTime, 'endTime')
          : current.endTime;
      this.assertTimeWindowDiffers(startTime, endTime);
      if (body?.startTime !== undefined) addSet('start_time', startTime);
      if (body?.endTime !== undefined) addSet('end_time', endTime);
    }

    if (body?.active !== undefined) {
      addSet('active', this.assertBoolean(body.active, 'active'));
    }

    if (body?.imageUrl !== undefined) {
      addSet('image_url', this.assertNullForPhotoRemoval(body.imageUrl, 'imageUrl'));
    }
    if (body?.imageThumbUrl !== undefined) {
      addSet(
        'image_thumb_url',
        this.assertNullForPhotoRemoval(body.imageThumbUrl, 'imageThumbUrl'),
      );
    }

    if (body?.productId !== undefined) {
      addSet('product_id', await this.assertProductRefOrNull(body.productId));
    }

    if (sets.length === 0) {
      throw new BadRequestException(
        'El body debe incluir al menos un campo reconocido',
      );
    }

    values.push(id);
    await this.dataSource.query(
      `update promotions set ${sets.join(', ')} where id = $${values.length}`,
      values,
    );
    return this.findPromotionOrFail(id);
  }

  /**
   * `POST /promotions-admin/promotions/:id/image` (multipart, campo
   * `file`). Banner de la promoción en la vitrina de la app móvil (Task 9
   * del plan de marketing). Mismo flujo que `CatalogAdminController.
   * uploadProductImage` — dos WebP (detalle/tarjeta) vía `ProductImageService.
   * store`, con la misma validación de tipo real de archivo y el mismo tope
   * de 8 MB resuelto en la capa de multipart — pero persistiendo acá con
   * SQL crudo (`update promotions ...`) en vez de un service de catálogo,
   * consistente con el resto de este controller.
   */
  @Post('promotions/:id/image')
  async uploadPromotionImage(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
  ): Promise<StoredProductImage> {
    await this.findPromotionOrFail(id);

    const part = await request.file();
    if (!part) {
      throw new BadRequestException(
        'Falta el archivo de la imagen (campo "file")',
      );
    }

    let buffer: Buffer;
    try {
      buffer = await part.toBuffer();
    } catch (err) {
      if ((err as { code?: string })?.code === 'FST_REQ_FILE_TOO_LARGE') {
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

    await this.dataSource.query(
      `update promotions set image_url = $1, image_thumb_url = $2 where id = $3`,
      [stored.imageUrl, stored.imageThumbUrl, id],
    );

    return stored;
  }

  // --- Coupons ------------------------------------------------------------

  @Post('coupons')
  async createCoupon(@Body() body: CouponRequestBody): Promise<AdminCouponDto> {
    const code = this.assertCouponCode(body?.code);
    const discountType = this.assertDiscountType(body?.discountType);
    const { discountPercent, discountAmountCents } = this.assertDiscountCombo(
      discountType,
      body?.discountPercent,
      body?.discountAmountCents,
    );
    const maxDiscountAmountCents = this.assertOptionalPositiveInteger(
      body?.maxDiscountAmountCents,
      'maxDiscountAmountCents',
    );
    const minOrderAmountCents =
      body?.minOrderAmountCents === undefined
        ? 0
        : this.assertNonNegativeInteger(body.minOrderAmountCents, 'minOrderAmountCents');
    const usageLimitPerUser = this.assertOptionalPositiveInteger(
      body?.usageLimitPerUser,
      'usageLimitPerUser',
    );
    const usageLimitTotal = this.assertOptionalPositiveInteger(
      body?.usageLimitTotal,
      'usageLimitTotal',
    );
    const validFrom = this.assertOptionalIsoDateTime(body?.validFrom, 'validFrom');
    const validTo = this.assertOptionalIsoDateTime(body?.validTo, 'validTo');
    this.assertValidityWindow(validFrom, validTo);
    const active =
      body?.active === undefined ? true : this.assertBoolean(body.active, 'active');

    await this.assertCouponCodeFree(code);

    try {
      const [row]: CouponRow[] = await this.dataSource.query(
        `insert into coupons
          (code, discount_type, discount_percent, discount_amount_cents, max_discount_amount_cents,
           min_order_amount_cents, usage_limit_per_user, usage_limit_total, valid_from, valid_to, active)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         returning *`,
        [
          code,
          discountType,
          discountPercent,
          discountAmountCents,
          maxDiscountAmountCents,
          minOrderAmountCents,
          usageLimitPerUser,
          usageLimitTotal,
          validFrom,
          validTo,
          active,
        ],
      );
      return this.toAdminCouponDto(row);
    } catch (err) {
      // Red de seguridad ante una carrera entre el pre-check (arriba,
      // `assertCouponCodeFree`, que ya compara `lower(code)`) y el insert.
      // Final review, Important 4: lo que realmente la hace efectiva contra
      // dos códigos que sólo difieren en mayúsculas/minúsculas (`"ABC"` vs.
      // `"abc"`) es el índice único funcional `UQ_coupons_code_lower` sobre
      // `lower(code)` — el `UQ_coupons_code` plano (case-sensitive) sólo
      // atrapa una colisión exacta, nunca una cross-case. El pre-check es la
      // vía normal; esto cubre el caso de baja probabilidad en un ABM
      // admin-only de bajo tráfico.
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictException(`Ya existe un cupón con el código ${code}`);
      }
      throw err;
    }
  }

  @Get('coupons')
  async listCoupons(): Promise<AdminCouponDto[]> {
    const rows: CouponRow[] = await this.dataSource.query(
      `select * from coupons order by code asc`,
    );
    return rows.map((row) => this.toAdminCouponDto(row));
  }

  @Get('coupons/:id')
  async getCoupon(@Param('id') id: string): Promise<AdminCouponDto> {
    return this.findCouponOrFail(id);
  }

  @Patch('coupons/:id')
  async updateCoupon(
    @Param('id') id: string,
    @Body() body: CouponRequestBody,
  ): Promise<AdminCouponDto> {
    const current = await this.findCouponOrFail(id);
    const { addSet, sets, values } = this.createSetBuilder();

    if (body?.code !== undefined) {
      const code = this.assertCouponCode(body.code);
      if (code.toLowerCase() !== current.code.toLowerCase()) {
        await this.assertCouponCodeFree(code, id);
      }
      addSet('code', code);
    }

    const discountTouched =
      body?.discountType !== undefined ||
      body?.discountPercent !== undefined ||
      body?.discountAmountCents !== undefined;
    if (discountTouched) {
      const effectiveType =
        body?.discountType !== undefined
          ? this.assertDiscountType(body.discountType)
          : current.discountType;
      const typeChanged = effectiveType !== current.discountType;
      const rawPercent =
        body?.discountPercent !== undefined
          ? body.discountPercent
          : typeChanged
            ? null
            : current.discountPercent;
      const rawAmount =
        body?.discountAmountCents !== undefined
          ? body.discountAmountCents
          : typeChanged
            ? null
            : current.discountAmountCents;
      const { discountPercent, discountAmountCents } = this.assertDiscountCombo(
        effectiveType,
        rawPercent,
        rawAmount,
      );
      addSet('discount_type', effectiveType);
      addSet('discount_percent', discountPercent);
      addSet('discount_amount_cents', discountAmountCents);
    }

    if (body?.maxDiscountAmountCents !== undefined) {
      addSet(
        'max_discount_amount_cents',
        body.maxDiscountAmountCents === null
          ? null
          : this.assertPositiveInteger(body.maxDiscountAmountCents, 'maxDiscountAmountCents'),
      );
    }
    if (body?.minOrderAmountCents !== undefined) {
      addSet(
        'min_order_amount_cents',
        this.assertNonNegativeInteger(body.minOrderAmountCents, 'minOrderAmountCents'),
      );
    }
    if (body?.usageLimitPerUser !== undefined) {
      addSet(
        'usage_limit_per_user',
        body.usageLimitPerUser === null
          ? null
          : this.assertPositiveInteger(body.usageLimitPerUser, 'usageLimitPerUser'),
      );
    }
    if (body?.usageLimitTotal !== undefined) {
      addSet(
        'usage_limit_total',
        body.usageLimitTotal === null
          ? null
          : this.assertPositiveInteger(body.usageLimitTotal, 'usageLimitTotal'),
      );
    }

    const validFromTouched = body?.validFrom !== undefined;
    const validToTouched = body?.validTo !== undefined;
    if (validFromTouched || validToTouched) {
      const validFrom = validFromTouched
        ? body.validFrom === null
          ? null
          : this.assertIsoDateTime(body.validFrom, 'validFrom')
        : this.toDateOrNull(current.validFrom);
      const validTo = validToTouched
        ? body.validTo === null
          ? null
          : this.assertIsoDateTime(body.validTo, 'validTo')
        : this.toDateOrNull(current.validTo);
      this.assertValidityWindow(validFrom, validTo);
      if (validFromTouched) addSet('valid_from', validFrom);
      if (validToTouched) addSet('valid_to', validTo);
    }

    if (body?.active !== undefined) {
      addSet('active', this.assertBoolean(body.active, 'active'));
    }

    if (sets.length === 0) {
      throw new BadRequestException(
        'El body debe incluir al menos un campo reconocido',
      );
    }

    values.push(id);
    try {
      await this.dataSource.query(
        `update coupons set ${sets.join(', ')} where id = $${values.length}`,
        values,
      );
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictException('Ya existe un cupón con ese código');
      }
      throw err;
    }
    return this.findCouponOrFail(id);
  }

  // --- Loyalty rewards ------------------------------------------------

  @Post('rewards')
  async createReward(
    @Body() body: RewardRequestBody,
  ): Promise<AdminLoyaltyRewardDto> {
    const name = this.assertNonEmptyString(body?.name, 'name');
    const description = this.assertNonEmptyString(body?.description, 'description');
    const stampsRequired = this.assertPositiveInteger(
      body?.stampsRequired,
      'stampsRequired',
    );
    const productId = this.assertNonEmptyString(body?.productId, 'productId');
    const sizeId = this.assertNonEmptyString(body?.sizeId, 'sizeId');
    const crustId = this.assertNonEmptyString(body?.crustId, 'crustId');
    await this.assertRewardPriceable(productId, sizeId, crustId);
    const active =
      body?.active === undefined ? true : this.assertBoolean(body.active, 'active');

    const [row]: LoyaltyRewardRow[] = await this.dataSource.query(
      `insert into loyalty_rewards (name, stamps_required, description, product_id, size_id, crust_id, active)
       values ($1,$2,$3,$4,$5,$6,$7)
       returning *`,
      [name, stampsRequired, description, productId, sizeId, crustId, active],
    );
    return this.toAdminRewardDto(row);
  }

  @Get('rewards')
  async listRewards(): Promise<AdminLoyaltyRewardDto[]> {
    const rows: LoyaltyRewardRow[] = await this.dataSource.query(
      `select * from loyalty_rewards order by name asc`,
    );
    return rows.map((row) => this.toAdminRewardDto(row));
  }

  @Get('rewards/:id')
  async getReward(@Param('id') id: string): Promise<AdminLoyaltyRewardDto> {
    return this.findRewardOrFail(id);
  }

  @Patch('rewards/:id')
  async updateReward(
    @Param('id') id: string,
    @Body() body: RewardRequestBody,
  ): Promise<AdminLoyaltyRewardDto> {
    const current = await this.findRewardOrFail(id);
    const { addSet, sets, values } = this.createSetBuilder();

    if (body?.name !== undefined) {
      addSet('name', this.assertNonEmptyString(body.name, 'name'));
    }
    if (body?.description !== undefined) {
      addSet('description', this.assertNonEmptyString(body.description, 'description'));
    }
    if (body?.stampsRequired !== undefined) {
      addSet(
        'stamps_required',
        this.assertPositiveInteger(body.stampsRequired, 'stampsRequired'),
      );
    }

    const tripleTouched =
      body?.productId !== undefined ||
      body?.sizeId !== undefined ||
      body?.crustId !== undefined;
    if (tripleTouched) {
      const productId =
        body?.productId !== undefined
          ? this.assertNonEmptyString(body.productId, 'productId')
          : current.productId;
      const sizeId =
        body?.sizeId !== undefined
          ? this.assertNonEmptyString(body.sizeId, 'sizeId')
          : current.sizeId;
      const crustId =
        body?.crustId !== undefined
          ? this.assertNonEmptyString(body.crustId, 'crustId')
          : current.crustId;
      if (!productId || !sizeId || !crustId) {
        throw new BadRequestException('productId, sizeId y crustId son obligatorios');
      }
      await this.assertRewardPriceable(productId, sizeId, crustId);
      addSet('product_id', productId);
      addSet('size_id', sizeId);
      addSet('crust_id', crustId);
    }

    if (body?.active !== undefined) {
      addSet('active', this.assertBoolean(body.active, 'active'));
    }

    if (sets.length === 0) {
      throw new BadRequestException(
        'El body debe incluir al menos un campo reconocido',
      );
    }

    values.push(id);
    await this.dataSource.query(
      `update loyalty_rewards set ${sets.join(', ')} where id = $${values.length}`,
      values,
    );
    return this.findRewardOrFail(id);
  }

  // --- Helpers de lectura ------------------------------------------------

  private async findPromotionOrFail(id: string): Promise<AdminPromotionDto> {
    const [row]: PromotionRow[] = await this.dataSource.query(
      `select * from promotions where id = $1`,
      [id],
    );
    if (!row) {
      throw new NotFoundException(`Promoción ${id} no encontrada`);
    }
    return this.toAdminPromotionDto(row);
  }

  private async findCouponOrFail(id: string): Promise<AdminCouponDto> {
    const [row]: CouponRow[] = await this.dataSource.query(
      `select * from coupons where id = $1`,
      [id],
    );
    if (!row) {
      throw new NotFoundException(`Cupón ${id} no encontrado`);
    }
    return this.toAdminCouponDto(row);
  }

  private async findRewardOrFail(id: string): Promise<AdminLoyaltyRewardDto> {
    const [row]: LoyaltyRewardRow[] = await this.dataSource.query(
      `select * from loyalty_rewards where id = $1`,
      [id],
    );
    if (!row) {
      throw new NotFoundException(`Premio ${id} no encontrado`);
    }
    return this.toAdminRewardDto(row);
  }

  /**
   * Valida que el premio sea cotizable por `PricingService` antes de
   * guardarlo (si no, `PricingService` rechazaría la línea del canje y el
   * premio sería incanjeable — ver `pricing.service.ts:254-265`), adaptando
   * a una sola tripleta `(productId, sizeId, crustId)` la misma validación
   * que `CatalogAdminController.assertItemsPriceable` (`catalog-admin.
   * controller.ts:614-661`) hace para arrays de ítems de combo: existe fila
   * en `crust_prices` para (masa, tamaño), y el producto no tiene ningún
   * grupo de modificadores obligatorio (`min_select > 0`, propio o global
   * vía `product_id is null`) — un premio nunca elige modificadores al
   * canjearse, así que un grupo obligatorio lo deja imposible de cotizar.
   * A diferencia de la validación de combos, acá también se exige que el
   * producto esté activo y no borrado lógicamente (nada en el validador de
   * combos lo chequea porque no lo necesita).
   */
  private async assertRewardPriceable(
    productId: string,
    sizeId: string,
    crustId: string,
  ): Promise<void> {
    const [product]: Array<{ active: boolean; deleted_at: Date | null }> =
      await this.dataSource.query(
        `select active, deleted_at from products where id = $1`,
        [productId],
      );
    if (!product) {
      throw new BadRequestException(`El producto ${productId} no existe`);
    }
    if (!product.active || product.deleted_at !== null) {
      throw new BadRequestException(
        `El producto ${productId} no está activo`,
      );
    }

    const [priceRow] = await this.dataSource.query(
      `select 1 from crust_prices where crust_id = $1 and size_id = $2`,
      [crustId, sizeId],
    );
    if (!priceRow) {
      throw new BadRequestException(
        'No hay precio de la masa elegida para el tamaño del premio',
      );
    }

    const groupRows: Array<{ product_id: string | null }> =
      await this.dataSource.query(
        `select product_id from modifier_groups
         where (product_id = $1 or product_id is null) and min_select > 0`,
        [productId],
      );
    if (groupRows.length > 0) {
      throw new BadRequestException(
        `El producto ${productId} tiene modificadores obligatorios y el premio sería incanjeable`,
      );
    }
  }

  /**
   * `productId` es opcional y, a diferencia de la tripleta de `loyalty_rewards`
   * (`assertRewardPriceable`), sólo es un destino de navegación en la app —
   * no se cotiza nada con él, así que alcanza con que el producto exista y
   * esté activo (no borrado lógicamente), sin chequear precio ni
   * modificadores obligatorios. `undefined`/`null` → `null` (sin vínculo).
   */
  private async assertProductRefOrNull(raw: unknown): Promise<string | null> {
    if (raw === undefined || raw === null) {
      return null;
    }
    const productId = this.assertNonEmptyString(raw, 'productId');
    const [product]: Array<{ active: boolean; deleted_at: Date | null }> =
      await this.dataSource.query(
        `select active, deleted_at from products where id = $1`,
        [productId],
      );
    if (!product) {
      throw new BadRequestException(`El producto ${productId} no existe`);
    }
    if (!product.active || product.deleted_at !== null) {
      throw new BadRequestException(`El producto ${productId} no está activo`);
    }
    return productId;
  }

  // --- Mapeo snake_case -> DTO --------------------------------------------

  private toAdminPromotionDto(row: PromotionRow): AdminPromotionDto {
    return {
      id: row.id,
      name: row.name,
      discountType: row.discount_type,
      discountPercent: row.discount_percent,
      discountAmountCents: row.discount_amount_cents,
      daysOfWeek: row.days_of_week,
      startTime: row.start_time,
      endTime: row.end_time,
      active: row.active,
      imageUrl: row.image_url,
      imageThumbUrl: row.image_thumb_url,
      productId: row.product_id,
    };
  }

  private toAdminCouponDto(row: CouponRow): AdminCouponDto {
    return {
      id: row.id,
      code: row.code,
      discountType: row.discount_type,
      discountPercent: row.discount_percent,
      discountAmountCents: row.discount_amount_cents,
      maxDiscountAmountCents: row.max_discount_amount_cents,
      minOrderAmountCents: Number(row.min_order_amount_cents),
      usageLimitPerUser: row.usage_limit_per_user,
      usageLimitTotal: row.usage_limit_total,
      validFrom: row.valid_from ? new Date(row.valid_from).toISOString() : null,
      validTo: row.valid_to ? new Date(row.valid_to).toISOString() : null,
      active: row.active,
    };
  }

  private toAdminRewardDto(row: LoyaltyRewardRow): AdminLoyaltyRewardDto {
    return {
      id: row.id,
      name: row.name,
      stampsRequired: Number(row.stamps_required),
      description: row.description,
      productId: row.product_id,
      sizeId: row.size_id,
      crustId: row.crust_id,
      active: row.active,
    };
  }

  private toDateOrNull(raw: Date | string | null): Date | null {
    return raw ? new Date(raw) : null;
  }

  // --- Validadores ---------------------------------------------------------

  private assertNonEmptyString(raw: unknown, field: string): string {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw new BadRequestException(`${field} es requerido`);
    }
    return raw;
  }

  /**
   * `imageUrl`/`imageThumbUrl` sólo se aceptan en `PATCH` como `null` —
   * "quitar la foto". Poner una foto nueva siempre pasa por `POST
   * .../:id/image` (que ya la procesa con `ProductImageService` y valida que
   * el archivo sea una imagen real); aceptar acá una URL arbitraria tipeada
   * a mano abriría la puerta a servir cualquier URL externa como si fuera
   * un banner propio, sin ninguna de esas garantías.
   */
  private assertNullForPhotoRemoval(raw: unknown, field: string): null {
    if (raw !== null) {
      throw new BadRequestException(
        `${field} sólo puede mandarse como null (para quitar la foto) — para poner una, usar POST .../:id/image`,
      );
    }
    return null;
  }

  private assertBoolean(raw: unknown, field: string): boolean {
    if (typeof raw !== 'boolean') {
      throw new BadRequestException(`${field} debe ser boolean`);
    }
    return raw;
  }

  private assertPositiveInteger(raw: unknown, field: string): number {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
      throw new BadRequestException(`${field} debe ser un entero mayor a cero`);
    }
    return raw;
  }

  private assertNonNegativeInteger(raw: unknown, field: string): number {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
      throw new BadRequestException(
        `${field} debe ser un entero mayor o igual a cero`,
      );
    }
    return raw;
  }

  /** `null`/`undefined` → `null` (campo opcional, "sin límite"); presente → entero > 0. */
  private assertOptionalPositiveInteger(
    raw: unknown,
    field: string,
  ): number | null {
    if (raw === undefined || raw === null) {
      return null;
    }
    return this.assertPositiveInteger(raw, field);
  }

  private assertDiscountType(raw: unknown): DiscountType {
    if (
      typeof raw !== 'string' ||
      !Object.values(DiscountType).includes(raw as DiscountType)
    ) {
      throw new BadRequestException(
        `discountType debe ser uno de: ${Object.values(DiscountType).join(', ')}`,
      );
    }
    return raw as DiscountType;
  }

  /**
   * `percent` exige `discountPercent` entre 1 y 100 y prohíbe
   * `discountAmountCents`; `fixed` exige `discountAmountCents > 0` y
   * prohíbe `discountPercent`; `free_delivery` prohíbe los dos. Compartido
   * entre promociones y cupones: ambas entidades tienen exactamente las
   * mismas dos columnas excluyentes para el mismo `DiscountType`.
   */
  private assertDiscountCombo(
    discountType: DiscountType,
    rawPercent: unknown,
    rawAmountCents: unknown,
  ): { discountPercent: number | null; discountAmountCents: number | null } {
    const hasPercent = rawPercent !== undefined && rawPercent !== null;
    const hasAmount = rawAmountCents !== undefined && rawAmountCents !== null;

    if (discountType === DiscountType.PERCENT) {
      if (hasAmount) {
        throw new BadRequestException(
          'discountAmountCents no debe enviarse cuando discountType es percent',
        );
      }
      if (
        typeof rawPercent !== 'number' ||
        !Number.isInteger(rawPercent) ||
        rawPercent < 1 ||
        rawPercent > 100
      ) {
        throw new BadRequestException(
          'discountPercent debe ser un entero entre 1 y 100 cuando discountType es percent',
        );
      }
      return { discountPercent: rawPercent, discountAmountCents: null };
    }

    if (discountType === DiscountType.FIXED) {
      if (hasPercent) {
        throw new BadRequestException(
          'discountPercent no debe enviarse cuando discountType es fixed',
        );
      }
      if (
        typeof rawAmountCents !== 'number' ||
        !Number.isInteger(rawAmountCents) ||
        rawAmountCents <= 0
      ) {
        throw new BadRequestException(
          'discountAmountCents debe ser un entero mayor a cero cuando discountType es fixed',
        );
      }
      return { discountPercent: null, discountAmountCents: rawAmountCents };
    }

    // FREE_DELIVERY: ninguna de las dos columnas aplica.
    if (hasPercent || hasAmount) {
      throw new BadRequestException(
        'discountPercent/discountAmountCents no deben enviarse cuando discountType es free_delivery',
      );
    }
    return { discountPercent: null, discountAmountCents: null };
  }

  private assertDaysOfWeek(raw: unknown): number[] {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new BadRequestException(
        'daysOfWeek debe ser un array no vacío de enteros entre 0 y 6',
      );
    }
    for (const day of raw) {
      if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) {
        throw new BadRequestException(
          'daysOfWeek debe ser un array no vacío de enteros entre 0 y 6',
        );
      }
    }
    if (new Set(raw).size !== raw.length) {
      throw new BadRequestException('daysOfWeek no debe tener días repetidos');
    }
    return raw as number[];
  }

  private assertTime(raw: unknown, field: string): string {
    if (typeof raw !== 'string' || !/^\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
      throw new BadRequestException(`${field} debe tener el formato HH:MM o HH:MM:SS`);
    }
    const [hours, minutes, seconds] = raw.split(':').map(Number);
    if (hours > 23 || minutes > 59 || (seconds !== undefined && seconds > 59)) {
      throw new BadRequestException(`${field} no es una hora válida`);
    }
    return raw;
  }

  private timeToSeconds(time: string): number {
    const [hours, minutes, seconds] = time.split(':').map(Number);
    return hours * 3600 + minutes * 60 + (seconds || 0);
  }

  /**
   * Una franja de 24hs se expresaría como `00:00`–`00:00`, pero esa pareja
   * es ambigua con "franja vacía" (ver `DiscountEvaluatorService.
   * isWithinWindow`, que trata `end <= start` como "cruza medianoche", nunca
   * como "todo el día") — se rechaza siempre y se documenta acá en vez de
   * intentar desambiguarla.
   */
  private assertTimeWindowDiffers(startTime: string, endTime: string): void {
    if (this.timeToSeconds(startTime) === this.timeToSeconds(endTime)) {
      throw new BadRequestException(
        'startTime y endTime no pueden representar la misma hora (franja ambigua; usar 00:00–00:00 para "todo el día" está prohibido)',
      );
    }
  }

  private assertCouponCode(raw: unknown): string {
    if (typeof raw !== 'string' || raw.length < 3 || raw.length > 32) {
      throw new BadRequestException('code debe tener entre 3 y 32 caracteres');
    }
    return raw;
  }

  private async assertCouponCodeFree(
    code: string,
    excludingId?: string,
  ): Promise<void> {
    const rows = excludingId
      ? await this.dataSource.query(
          `select 1 from coupons where lower(code) = lower($1) and id <> $2`,
          [code, excludingId],
        )
      : await this.dataSource.query(
          `select 1 from coupons where lower(code) = lower($1)`,
          [code],
        );
    if (rows.length > 0) {
      throw new ConflictException(`Ya existe un cupón con el código ${code}`);
    }
  }

  private assertIsoDateTime(raw: unknown, field: string): Date {
    if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) {
      throw new BadRequestException(`${field} debe ser una fecha ISO válida`);
    }
    return new Date(raw);
  }

  private assertOptionalIsoDateTime(raw: unknown, field: string): Date | null {
    if (raw === undefined || raw === null) {
      return null;
    }
    return this.assertIsoDateTime(raw, field);
  }

  private assertValidityWindow(
    validFrom: Date | null,
    validTo: Date | null,
  ): void {
    if (validFrom && validTo && validTo.getTime() <= validFrom.getTime()) {
      throw new BadRequestException('validTo debe ser posterior a validFrom');
    }
  }

  /**
   * Constructor incremental de `set col = $n, ...` + `values[]` para un
   * `PATCH` dinámico: evita rastrear a mano el índice de cada parámetro
   * posicional a medida que cada campo opcional decide si participa o no.
   * Compartido por los tres recursos (promociones, cupones, premios).
   */
  private createSetBuilder(): {
    addSet: (column: string, value: unknown) => void;
    sets: string[];
    values: unknown[];
  } {
    const sets: string[] = [];
    const values: unknown[] = [];
    const addSet = (column: string, value: unknown): void => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    return { addSet, sets, values };
  }
}
