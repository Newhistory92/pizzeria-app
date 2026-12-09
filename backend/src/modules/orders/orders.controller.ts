import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { PriceHalfInput, PriceItemInput } from '../pricing/pricing.service';
import { PaymentMethod } from './entities/order.entity';
import {
  CreateOrderInput,
  OrderDto,
  OrderQuoteDto,
  OrdersService,
  QuoteOrderInput,
} from './orders.service';

interface CreateOrderRequestHalf {
  productId?: unknown;
  removedIngredientIds?: unknown;
  addedOptionIds?: unknown;
}

interface CreateOrderRequestItem {
  sizeId?: unknown;
  crustId?: unknown;
  quantity?: unknown;
  halves?: unknown;
}

interface CreateOrderRequestBody {
  idempotencyKey?: unknown;
  addressId?: unknown;
  paymentMethod?: unknown;
  cashChangeForCents?: unknown;
  quotedDeliveryFeeCents?: unknown;
  items?: unknown;
  comboIds?: unknown;
  couponCode?: unknown;
  loyaltyRewardId?: unknown;
  quoteToken?: unknown;
}

interface QuoteOrderRequestBody {
  addressId?: unknown;
  items?: unknown;
  comboIds?: unknown;
  couponCode?: unknown;
  loyaltyRewardId?: unknown;
  quotedDeliveryFeeCents?: unknown;
}

interface RateOrderRequestBody {
  stars?: unknown;
  comment?: unknown;
}

/**
 * Creación y lectura de pedidos. Cualquier usuario autenticado puede pedir
 * (sin `@Roles(...)`): `userId` sale siempre de `request.user.sub`, nunca
 * del body, mismo patrón que `AddressesController`. Valida el body a mano
 * (sin DTOs de class-validator), mismo estilo que `StoreAdminController`/
 * `AddressesController`: cualquier campo que no sea exactamente lo
 * esperado tira `BadRequestException` acá, antes de llegar al service.
 *
 * Campos del body que no forman parte de `CreateOrderRequestBody` (p. ej.
 * un `totalCents` mandado por el cliente) se ignoran por completo: nunca se
 * leen, así que no hay forma de que un cliente le imponga un precio al
 * pedido.
 */
@Controller('orders')
@UseGuards(RolesGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @HttpCode(201)
  async create(
    @Body() body: CreateOrderRequestBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    const input = this.parseCreateOrderInput(body);
    return this.ordersService.createOrder(request.user.sub, input);
  }

  /**
   * Cotización firmada (Task 4): sólo lectura, nunca escribe nada. Cualquier
   * usuario autenticado puede cotizar (sin `@Roles(...)`), mismo patrón que
   * `create`: `userId` sale siempre de `request.user.sub`, nunca del body.
   */
  @Post('quote')
  @HttpCode(200)
  async quote(
    @Body() body: QuoteOrderRequestBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderQuoteDto> {
    const input = this.parseQuoteOrderInput(body);
    return this.ordersService.quoteOrder(request.user.sub, input);
  }

  /**
   * Antes de `:id` a propósito: si `:id` se registrara primero, "mine"
   * podría resolverse como un valor de `id` en vez de como esta ruta
   * literal (depende del router subyacente, y no vale la pena apostar a su
   * orden de prioridad interno).
   */
  @Get('mine')
  async findMine(@Req() request: AuthenticatedRequest): Promise<OrderDto[]> {
    return this.ordersService.findForUser(request.user.sub);
  }

  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    return this.ordersService.findByIdFor(id, request.user);
  }

  /**
   * Calificación rápida del pedido entregado (Task 13). `userId` sale de
   * `request.user.sub`, nunca del body, mismo patrón que `create`/
   * `findMine`: un cliente nunca puede calificar a nombre de otro.
   */
  @Post(':id/rating')
  @HttpCode(201)
  async rate(
    @Param('id') id: string,
    @Body() body: RateOrderRequestBody,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const { stars, comment } = this.parseRateOrderInput(body);
    await this.ordersService.rateOrder(id, request.user.sub, stars, comment);
  }

  private parseRateOrderInput(
    body: RateOrderRequestBody,
  ): { stars: number; comment: string | null } {
    if (typeof body.stars !== 'number') {
      throw new BadRequestException('stars debe ser un número');
    }
    if (
      body.comment !== undefined &&
      body.comment !== null &&
      typeof body.comment !== 'string'
    ) {
      throw new BadRequestException('comment debe ser un string');
    }
    const comment =
      body.comment === undefined || body.comment === null
        ? null
        : body.comment;
    return { stars: body.stars, comment };
  }

  private parseCreateOrderInput(body: CreateOrderRequestBody): CreateOrderInput {
    const idempotencyKey = this.assertNonEmptyString(
      body.idempotencyKey,
      'idempotencyKey',
    );
    const addressId = this.assertNonEmptyString(body.addressId, 'addressId');
    const paymentMethod = this.assertPaymentMethod(body.paymentMethod);
    // Final review, Important 2: `items` sólo tiene que ser no vacío cuando
    // no hay ningún combo — un carrito "sólo combo" (`items: []` +
    // `comboIds` con al menos uno) es un pedido válido, igual que ya lo era
    // una cotización válida en `parseQuoteOrderInput`/`POST /orders/quote`
    // (ver el comentario de `assertItems`, más abajo, que documenta esta
    // misma regla).
    const comboIds = this.assertOptionalStringArray(body.comboIds, 'comboIds');
    const items = this.assertItems(body.items, comboIds);

    const cashChangeForCents =
      body.cashChangeForCents === undefined
        ? undefined
        : this.assertCents(body.cashChangeForCents, 'cashChangeForCents');

    const quotedDeliveryFeeCents =
      body.quotedDeliveryFeeCents === undefined
        ? undefined
        : this.assertCents(
            body.quotedDeliveryFeeCents,
            'quotedDeliveryFeeCents',
          );

    // Task 5: los tres campos nuevos de descuentos/premio/cotización — todos
    // opcionales, mismo patrón de validación que `parseQuoteOrderInput` (más
    // abajo) para los mismos campos. `comboIds` ya se parseó arriba (hace
    // falta antes, para `assertItems`).
    const couponCode =
      body.couponCode === undefined
        ? undefined
        : this.assertNonEmptyString(body.couponCode, 'couponCode');
    const loyaltyRewardId =
      body.loyaltyRewardId === undefined
        ? undefined
        : this.assertNonEmptyString(body.loyaltyRewardId, 'loyaltyRewardId');
    const quoteToken =
      body.quoteToken === undefined
        ? undefined
        : this.assertNonEmptyString(body.quoteToken, 'quoteToken');

    return {
      idempotencyKey,
      addressId,
      paymentMethod,
      cashChangeForCents,
      quotedDeliveryFeeCents,
      items,
      comboIds,
      couponCode,
      loyaltyRewardId,
      quoteToken,
    };
  }

  private parseQuoteOrderInput(body: QuoteOrderRequestBody): QuoteOrderInput {
    const addressId = this.assertNonEmptyString(body.addressId, 'addressId');
    const items = this.parseItemsArray(body.items);
    const comboIds = this.assertOptionalStringArray(body.comboIds, 'comboIds');
    const couponCode =
      body.couponCode === undefined
        ? undefined
        : this.assertNonEmptyString(body.couponCode, 'couponCode');
    const loyaltyRewardId =
      body.loyaltyRewardId === undefined
        ? undefined
        : this.assertNonEmptyString(body.loyaltyRewardId, 'loyaltyRewardId');
    const quotedDeliveryFeeCents =
      body.quotedDeliveryFeeCents === undefined
        ? undefined
        : this.assertCents(
            body.quotedDeliveryFeeCents,
            'quotedDeliveryFeeCents',
          );

    return {
      addressId,
      items,
      comboIds,
      couponCode,
      loyaltyRewardId,
      quotedDeliveryFeeCents,
    };
  }

  private assertPaymentMethod(value: unknown): PaymentMethod {
    if (value !== PaymentMethod.CASH && value !== PaymentMethod.MERCADOPAGO) {
      throw new BadRequestException(
        'paymentMethod debe ser "cash" o "mercadopago"',
      );
    }
    return value;
  }

  /**
   * `create` exige al menos un ítem O al menos un combo — no se puede pedir
   * un carrito totalmente vacío, pero un carrito "sólo combo" (`items: []`
   * + `comboIds` con al menos uno) es un pedido válido: `POST /orders/quote`
   * ya lo permite como "una cotización válida" (ver `parseQuoteOrderInput`,
   * que reusa `parseItemsArray` sin este chequeo), y antes de este fix
   * `create` lo rechazaba igual, aunque la cotización previa lo hubiera
   * aceptado (Final review, Important 2). `comboIds` no cambia su propia
   * validación (sigue siendo `assertOptionalStringArray`), sólo se usa acá
   * para decidir si `items` puede estar vacío.
   */
  private assertItems(
    value: unknown,
    comboIds: string[] | undefined,
  ): PriceItemInput[] {
    const items = this.parseItemsArray(value);
    if (items.length === 0 && (comboIds?.length ?? 0) === 0) {
      throw new BadRequestException(
        'items debe ser un array no vacío (o incluir al menos un comboId)',
      );
    }
    return items;
  }

  private parseItemsArray(value: unknown): PriceItemInput[] {
    if (!Array.isArray(value)) {
      throw new BadRequestException('items debe ser un array');
    }
    return value.map((item, idx) => this.assertItem(item, idx));
  }

  private assertItem(value: unknown, idx: number): PriceItemInput {
    const item = (value ?? {}) as CreateOrderRequestItem;
    const sizeId = this.assertNonEmptyString(
      item.sizeId,
      `items[${idx}].sizeId`,
    );
    const crustId = this.assertNonEmptyString(
      item.crustId,
      `items[${idx}].crustId`,
    );
    if (
      typeof item.quantity !== 'number' ||
      !Number.isInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new BadRequestException(
        `items[${idx}].quantity debe ser un entero mayor a cero`,
      );
    }
    if (!Array.isArray(item.halves) || item.halves.length === 0) {
      throw new BadRequestException(
        `items[${idx}].halves debe ser un array no vacío`,
      );
    }
    const halves = item.halves.map((half, hIdx) =>
      this.assertHalf(half, idx, hIdx),
    );
    return { sizeId, crustId, quantity: item.quantity, halves };
  }

  private assertHalf(
    value: unknown,
    idx: number,
    hIdx: number,
  ): PriceHalfInput {
    const half = (value ?? {}) as CreateOrderRequestHalf;
    const productId = this.assertNonEmptyString(
      half.productId,
      `items[${idx}].halves[${hIdx}].productId`,
    );
    const removedIngredientIds = this.assertOptionalStringArray(
      half.removedIngredientIds,
      `items[${idx}].halves[${hIdx}].removedIngredientIds`,
    );
    const addedOptionIds = this.assertOptionalStringArray(
      half.addedOptionIds,
      `items[${idx}].halves[${hIdx}].addedOptionIds`,
    );
    return { productId, removedIngredientIds, addedOptionIds };
  }

  private assertOptionalStringArray(
    value: unknown,
    field: string,
  ): string[] | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
      throw new BadRequestException(`${field} debe ser un array de strings`);
    }
    return value;
  }

  private assertNonEmptyString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(`${field} debe ser un string no vacío`);
    }
    return value;
  }

  /**
   * Final review, Critical 1: además de entero, NO NEGATIVO. Sin este
   * chequeo, un `quotedDeliveryFeeCents` negativo ganaba siempre el
   * `Math.min(quoted, zoneFee)` de `OrdersService.createOrder` y le restaba
   * al total lo que el cliente quisiera (hasta dejarlo en cero o negativo);
   * en un pedido de Mercado Pago, `payments.amount_cents` salía de ese mismo
   * total adulterado, así que el chequeo de monto del webhook no lo podía
   * detectar. Aplica también a `cashChangeForCents` (un vuelto negativo
   * tampoco tiene sentido).
   */
  private assertCents(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BadRequestException(
        `${field} debe ser un entero no negativo en centavos`,
      );
    }
    return value;
  }
}
