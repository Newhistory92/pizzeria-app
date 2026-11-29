import {
  Body,
  Controller,
  forwardRef,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, RolesGuard } from '../../common/roles.guard';
import { loadEnv } from '../../config/env';
import { OrderDto, OrdersService } from '../orders/orders.service';
import { verifyWebhookSignature } from './mercado-pago.signature';
import { PaymentsService } from './payments.service';

interface MercadoPagoWebhookBody {
  type?: unknown;
  data?: { id?: unknown };
  [key: string]: unknown;
}

/** Tipo de notificación de Mercado Pago que este controller sabe procesar. */
const PAYMENT_NOTIFICATION_TYPE = 'payment';

/**
 * `webhook` es público a propósito (sin `@UseGuards(RolesGuard)`, sin JWT):
 * Mercado Pago no tiene un token de este sistema, y pedirle uno sería
 * autenticar con algo que no es nuestro. La autenticidad de la notificación
 * se verifica con `verifyWebhookSignature` en su lugar — ANTES de leer
 * cualquier otra cosa del body que no sea `data.id` (la clave de búsqueda),
 * y antes de llamar a `PaymentsService`/a la API de Mercado Pago. El
 * cuerpo de la notificación (incluido lo que diga `status`) nunca se usa
 * para decidir nada: sólo `data.id` para saber QUÉ pago volver a mirar.
 *
 * `sync` SÍ exige `RolesGuard` (cualquier usuario autenticado): la
 * ownership real la valida `OrdersService.findByIdFor` más abajo, con el
 * mismo criterio que Task 5 (un pedido ajeno es un 404, nunca un 403 — no
 * se le confirma a nadie que un id ajeno existe).
 *
 * `OrdersService` se inyecta con `forwardRef` (fix defensivo de Task 10,
 * sobre un hallazgo del review de Task 9): este controller vive dentro de
 * `PaymentsModule`, que desde Task 10 participa de un ciclo REAL con
 * `OrdersModule` (`forwardRef(() => OrdersModule)` en
 * `payments.module.ts`, recíproco de `forwardRef(() => PaymentsModule)` en
 * `orders.module.ts`) — antes de Task 10 ese ciclo no existía todavía
 * (`OrdersModule` no importaba `PaymentsModule` de vuelta), así que esta
 * inyección venía funcionando sin `forwardRef` sin que nada la pusiera a
 * prueba. Verificado en este task: con el ciclo ya cerrado de los dos
 * lados, `OrdersService` resuelve igual de bien con o sin `forwardRef` acá
 * (la suite completa, incluidos los tests de `sync` que dependen de
 * `this.orders.findByIdFor`, sigue en verde) — pero se deja el
 * `forwardRef` de todos modos porque es el mismo patrón, de bajo riesgo,
 * que ya usa `PaymentsService` para esta misma dependencia, y documenta la
 * intención en vez de depender de un orden de instanciación que no está
 * garantizado por Nest.
 */
@Controller()
export class PaymentsController {
  private readonly env = loadEnv();
  private readonly logger = new Logger(PaymentsController.name);

  constructor(
    private readonly paymentsService: PaymentsService,
    @Inject(forwardRef(() => OrdersService))
    private readonly orders: OrdersService,
  ) {}

  @Post('payments/mercadopago/webhook')
  @HttpCode(200)
  async webhook(
    @Query() query: Record<string, unknown>,
    @Body() body: MercadoPagoWebhookBody,
    @Headers('x-signature') signatureHeader: string | undefined,
    @Headers('x-request-id') requestId: string | undefined,
  ): Promise<{ received: true }> {
    const dataId = this.extractDataId(query ?? {}, body ?? {});

    const valid = verifyWebhookSignature({
      dataId,
      requestId,
      signatureHeader,
      secret: this.env.MP_WEBHOOK_SECRET,
    });
    if (!valid) {
      throw new UnauthorizedException('Firma de Mercado Pago inválida');
    }

    // Fix round 1, Important 5: filtrar temprano por tipo, DESPUÉS de
    // verificar la firma (esa verificación sigue siendo lo primero de todo,
    // invariante que no cambia) pero ANTES de llamar a `PaymentsService`/a
    // la API de Mercado Pago. Mercado Pago manda notificaciones de otros
    // tipos (`merchant_order`, etc.) a la misma URL; no hay nada que este
    // módulo sepa reconciliar para esos tipos, así que se responde 200 sin
    // tocar nada más.
    const type = this.extractType(query ?? {}, body ?? {});
    if (type !== PAYMENT_NOTIFICATION_TYPE) {
      this.logger.log(
        `Notificación de Mercado Pago de tipo "${type ?? '(sin tipo)'}" ignorada (no es "payment").`,
      );
      return { received: true };
    }

    // Siempre 200 una vez que la firma es válida, incluso si no hay nada
    // que hacer (`data.id` ajeno, o el estado no cambió): un 500 acá hace
    // que Mercado Pago reintente para siempre. `handleWebhookNotification`
    // ya atrapa el caso de un `data.id` que no resuelve contra la API (otro
    // caso de Important 5: no deja que esa excepción se convierta en 500).
    await this.paymentsService.handleWebhookNotification(dataId, body);
    return { received: true };
  }

  @Post('orders/:id/payment/sync')
  @HttpCode(200)
  @UseGuards(RolesGuard)
  async sync(
    @Param('id') orderId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<OrderDto> {
    // Ownership ANTES de tocar nada: un pedido ajeno nunca llega a
    // `confirmFromProvider` (ni a ninguna llamada a la API de MP).
    await this.orders.findByIdFor(orderId, request.user);
    await this.paymentsService.confirmFromProvider(orderId);
    return this.orders.findByIdFor(orderId, request.user);
  }

  /**
   * `data.id` sale primero de la query string (`?data.id=...`, el formato
   * real de las notificaciones de Mercado Pago según su documentación) y,
   * si no está ahí, del body (`{ data: { id: ... } }`, el formato que usan
   * los tests de este archivo). Ver la nota de confianza en
   * `mercado-pago.signature.ts`: no se pudo verificar cuál de los dos usa
   * Mercado Pago en notificaciones reales desde este entorno.
   */
  private extractDataId(
    query: Record<string, unknown>,
    body: MercadoPagoWebhookBody,
  ): string {
    const fromQuery = query?.['data.id'];
    if (typeof fromQuery === 'string' && fromQuery.length > 0) {
      return fromQuery;
    }

    const fromBody = body?.data?.id;
    if (typeof fromBody === 'string') {
      return fromBody;
    }
    return fromBody === undefined || fromBody === null ? '' : String(fromBody);
  }

  /**
   * Mismo criterio que `extractDataId`: primero la query string
   * (`?type=payment`, el formato real de Mercado Pago), y si no está ahí,
   * el body (`{ type: 'payment' }`, el formato que usan los tests de este
   * archivo). Fix round 1, Important 5.
   */
  private extractType(
    query: Record<string, unknown>,
    body: MercadoPagoWebhookBody,
  ): string | undefined {
    const fromQuery = query?.['type'];
    if (typeof fromQuery === 'string' && fromQuery.length > 0) {
      return fromQuery;
    }

    const fromBody = body?.type;
    return typeof fromBody === 'string' ? fromBody : undefined;
  }
}
