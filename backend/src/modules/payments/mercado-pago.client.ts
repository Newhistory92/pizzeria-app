import { Injectable } from '@nestjs/common';
import { loadEnv } from '../../config/env';

/**
 * Token de inyección del cliente de Mercado Pago. Mismo patrón que
 * `GOOGLE_OAUTH_CLIENT` (ver `auth.service.ts`/`auth.module.ts`): se expone
 * como provider separado para que los tests e2e puedan reemplazarlo con un
 * stub vía `overrideProvider(MERCADO_PAGO_CLIENT)` y así controlar
 * `createPreference`/`getPayment`/etc. sin llamadas reales a la API de
 * Mercado Pago.
 */
export const MERCADO_PAGO_CLIENT = 'MERCADO_PAGO_CLIENT';

/**
 * Error específico para un 404 de la API de Mercado Pago (fix round 2 de
 * Task 9, regresión señalada en el re-review del fix round 1): antes,
 * `MercadoPagoHttpClient.request` tiraba un `Error` plano para CUALQUIER
 * respuesta no-OK, y `PaymentsService.handleWebhookNotification` atrapaba
 * ese `Error` plano entero alrededor de `getPayment` — lo que silenciaba
 * por igual un 404 real (el caso que Important 5 quería cubrir: un
 * `data.id` que no resuelve a ningún pago) Y un 500/timeout/rate-limit de
 * la API de Mercado Pago (que SÍ debe propagar como 500 para que Mercado
 * Pago reintente la entrega). Esta clase le da al caller una forma de
 * distinguir el 404 del resto sin parsear el mensaje del error: sólo
 * `request` la tira, y sólo cuando `response.status === 404`; cualquier
 * otro status no-OK sigue tirando el `Error` genérico de siempre.
 */
export class MercadoPagoNotFoundError extends Error {
  constructor(path: string) {
    super(`Mercado Pago respondió 404 en ${path}`);
    this.name = 'MercadoPagoNotFoundError';
  }
}

export interface MercadoPagoPreference {
  id: string;
  initPoint: string;
}

export interface MercadoPagoPayment {
  id: string;
  /**
   * Todos los estados de pago que Mercado Pago documenta (fix round 1 de
   * Task 9, Important 4): además de `pending`/`approved`/`rejected`/
   * `refunded`/`cancelled` que ya existían, se agregan `authorized`,
   * `in_process`, `in_mediation` y `charged_back`, para que
   * `PaymentsService.mapProviderStatus` pueda mapear todos explícitamente
   * en vez de caer en un `default` silencioso.
   */
  status:
    | 'pending'
    | 'approved'
    | 'authorized'
    | 'in_process'
    | 'in_mediation'
    | 'rejected'
    | 'cancelled'
    | 'refunded'
    | 'charged_back';
  externalReference: string;
  amountCents: number;
  /**
   * Comisión que Mercado Pago efectivamente cobró (suma de `fee_details`,
   * redondeada una sola vez sobre el total) y lo que efectivamente se
   * recibió (`transaction_details.net_received_amount`), ambos en
   * centavos. `null` — nunca `0` — cuando Mercado Pago todavía no cargó
   * esa información en la respuesta (ver el comentario en
   * `toMercadoPagoPayment`): son dos cosas distintas, y `payments.status`
   * sólo se escribe una vez por fila.
   */
  feeCents: number | null;
  netReceivedCents: number | null;
}

/**
 * Puerto hacia Mercado Pago. `OrdersService` (Task 8) usa `createPreference`;
 * `PaymentsService` (Task 9/10) va a usar las otras tres — se declaran todas
 * ya acá para fijar la forma exacta que ese task consume, sin tener que
 * retocar esta interfaz después.
 */
export interface CreatePreferenceInput {
  orderId: string;
  totalCents: number;
  description: string;
  /**
   * Final review, Critical 2: el MISMO instante que `orders.expires_at`.
   * La preferencia deja de ser pagable cuando el pedido expira — sin esto,
   * el link de Checkout Pro seguía cobrable indefinidamente después de que
   * el job de expiración (Task 11) ya había movido el pedido a `expired`, y
   * un pago aprobado más tarde quedaba como plata cobrada sin pedido que
   * cocinar ni reembolso posible (`expired` no admite transición a nada).
   */
  expiresAt: Date;
}

export interface MercadoPagoClient {
  createPreference(input: CreatePreferenceInput): Promise<MercadoPagoPreference>;
  getPayment(mpPaymentId: string): Promise<MercadoPagoPayment>;
  findPaymentByExternalReference(
    orderId: string,
  ): Promise<MercadoPagoPayment | null>;
  refund(input: {
    mpPaymentId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<MercadoPagoRefund>;
}

/**
 * Resultado de un reembolso (final review, Important 2): `status` es un
 * `string` ABIERTO, no un union cerrado. El propio SDK oficial
 * (`mercadopago@3.6.2`, `RefundResponse`) lo tipa así, con `approved` e
 * `in_process` como ejemplos, y no promete un conjunto fijo. Quien lo
 * consume (`PaymentsService.refundOrder`) sólo trata `rejected` como
 * fracaso; cualquier otro valor es "Mercado Pago aceptó el reembolso".
 */
export interface MercadoPagoRefund {
  id: string;
  status: string;
}

const MERCADO_PAGO_API_BASE = 'https://api.mercadopago.com';

/**
 * Formato de fecha que documenta Checkout Pro para `expiration_date_*`
 * (`yyyy-MM-dd'T'HH:mm:ss.SSS±HH:mm`, p. ej. `2026-11-29T12:00:00.000-03:00`):
 * se manda en UTC con offset explícito `+00:00` en vez de la `Z` de
 * `toISOString()`, para no depender de que Mercado Pago acepte la `Z`.
 */
export const toMercadoPagoDate = (date: Date): string =>
  date.toISOString().replace(/Z$/, '+00:00');

interface MercadoPagoPreferenceResponse {
  id: string;
  init_point: string;
}

interface MercadoPagoPaymentResponse {
  id: number;
  status: MercadoPagoPayment['status'];
  external_reference: string;
  transaction_amount: number;
  fee_details?: Array<{ type: string; amount: number }>;
  transaction_details?: { net_received_amount?: number };
}

interface MercadoPagoPaymentSearchResponse {
  results: MercadoPagoPaymentResponse[];
}

interface MercadoPagoRefundResponse {
  id: number;
  status: string;
}

/**
 * Implementación real sobre `fetch` nativo, sin el SDK de Mercado Pago: la
 * superficie que se necesita son cuatro llamadas, y el `X-Idempotency-Key`
 * del reembolso (Task 10) tiene que quedar explícito y auditable en el
 * código de este archivo en vez de escondido dentro de un SDK de terceros.
 *
 * Mercado Pago factura en unidades (pesos), no en centavos: la conversión
 * `/ 100` (y la inversa `* 100` al leer montos de vuelta) vive sólo acá, el
 * resto de la app siempre trabaja en centavos.
 */
@Injectable()
export class MercadoPagoHttpClient implements MercadoPagoClient {
  private readonly env = loadEnv();

  /**
   * Final review, Critical 2: la preferencia nace con vencimiento
   * (`expires` + `expiration_date_from`/`expiration_date_to`, este último
   * igual a `orders.expires_at`) y con `binary_mode: true`, que obliga a
   * Mercado Pago a resolver cada pago al instante como aprobado o rechazado
   * — nunca un `pending`/`in_process` de un medio lento (efectivo en
   * ticket, transferencia) que se acredite horas después de que el pedido
   * ya expiró. Lo que queda (un pago que arrancó dentro de la ventana y se
   * aprobó justo después del corte) es el caso residual raro que el
   * autocurado + log de `PaymentsService.attemptTransition` ya cubre.
   */
  async createPreference(
    input: CreatePreferenceInput,
  ): Promise<MercadoPagoPreference> {
    const backUrl = `${this.env.APP_DEEP_LINK_BASE}/${input.orderId}`;
    const response = await this.request('/checkout/preferences', {
      method: 'POST',
      body: JSON.stringify({
        binary_mode: true,
        expires: true,
        expiration_date_from: toMercadoPagoDate(new Date()),
        expiration_date_to: toMercadoPagoDate(input.expiresAt),
        items: [
          {
            title: input.description,
            quantity: 1,
            unit_price: input.totalCents / 100,
          },
        ],
        external_reference: input.orderId,
        notification_url: `${this.env.PUBLIC_BASE_URL}/payments/mercadopago/webhook`,
        back_urls: {
          success: backUrl,
          pending: backUrl,
          failure: backUrl,
        },
      }),
    });
    const data = (await response.json()) as MercadoPagoPreferenceResponse;
    return { id: data.id, initPoint: data.init_point };
  }

  async getPayment(mpPaymentId: string): Promise<MercadoPagoPayment> {
    const response = await this.request(`/v1/payments/${mpPaymentId}`, {
      method: 'GET',
    });
    const data = (await response.json()) as MercadoPagoPaymentResponse;
    return this.toMercadoPagoPayment(data);
  }

  async findPaymentByExternalReference(
    orderId: string,
  ): Promise<MercadoPagoPayment | null> {
    const response = await this.request(
      `/v1/payments/search?external_reference=${encodeURIComponent(orderId)}`,
      { method: 'GET' },
    );
    const data = (await response.json()) as MercadoPagoPaymentSearchResponse;
    const [first] = data.results;
    return first ? this.toMercadoPagoPayment(first) : null;
  }

  async refund(input: {
    mpPaymentId: string;
    amountCents: number;
    idempotencyKey: string;
  }): Promise<MercadoPagoRefund> {
    const response = await this.request(
      `/v1/payments/${input.mpPaymentId}/refunds`,
      {
        method: 'POST',
        headers: { 'X-Idempotency-Key': input.idempotencyKey },
        body: JSON.stringify({ amount: input.amountCents / 100 }),
      },
    );
    const data = (await response.json()) as MercadoPagoRefundResponse;
    // Una respuesta 2xx sin `status` string (no debería pasar) se registra
    // como `unknown` en vez de propagar `undefined`: Mercado Pago ya aceptó
    // el pedido de reembolso, y un `null` haría fallar el `update refunds`
    // (columna no nula) justo cuando la plata ya está en camino.
    return {
      id: String(data.id),
      status: typeof data.status === 'string' ? data.status : 'unknown',
    };
  }

  private toMercadoPagoPayment(
    data: MercadoPagoPaymentResponse,
  ): MercadoPagoPayment {
    /**
     * `fee_details` ausente o vacío da `feeCents: null`, nunca `0`, y lo
     * mismo para `netReceivedCents` cuando falta
     * `transaction_details.net_received_amount`: Mercado Pago a veces
     * todavía no cargó esa información cuando responde (por ejemplo justo
     * al aprobarse el pago), y `PaymentsService.reconcile` escribe
     * `payments.status`/estas columnas una sola vez, en la transición real
     * a `approved` — nunca vuelve a reescribir una fila ya `approved`. Si
     * acá se devolviera `0` para "todavía no sé", esa fila quedaría con una
     * comisión de `0` para siempre, de forma silenciosa, y el reporte
     * financiero la contaría como "sabemos que no hay comisión" en vez de
     * "no sabemos". `0` sólo es correcto cuando es un hecho conocido (el
     * camino del efectivo, en `OrdersService.markCashCollected`).
     */
    const feeDetails = data.fee_details;
    const feeCents =
      feeDetails && feeDetails.length > 0
        ? Math.round(
            feeDetails.reduce((total, detail) => total + detail.amount, 0) * 100,
          )
        : null;

    const netReceivedAmount = data.transaction_details?.net_received_amount;
    const netReceivedCents =
      typeof netReceivedAmount === 'number'
        ? Math.round(netReceivedAmount * 100)
        : null;

    return {
      id: String(data.id),
      status: data.status,
      externalReference: data.external_reference,
      amountCents: Math.round(data.transaction_amount * 100),
      feeCents,
      netReceivedCents,
    };
  }

  private async request(
    path: string,
    init: { method: string; body?: string; headers?: Record<string, string> },
  ): Promise<Response> {
    const response = await fetch(`${MERCADO_PAGO_API_BASE}${path}`, {
      method: init.method,
      body: init.body,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.env.MP_ACCESS_TOKEN}`,
        ...init.headers,
      },
    });
    if (!response.ok) {
      if (response.status === 404) {
        throw new MercadoPagoNotFoundError(path);
      }
      throw new Error(
        `Mercado Pago respondió ${response.status} en ${path}`,
      );
    }
    return response;
  }
}
