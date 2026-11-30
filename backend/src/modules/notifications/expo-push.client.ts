import { Injectable } from '@nestjs/common';
import { loadEnv } from '../../config/env';

/**
 * Token de inyección del cliente de push de Expo. Mismo patrón que
 * `MERCADO_PAGO_CLIENT`/`GOOGLE_OAUTH_CLIENT`: se expone como provider
 * separado para que Task 6 (envío de notificaciones) y sus tests puedan
 * reemplazarlo con un stub vía `overrideProvider(EXPO_PUSH_CLIENT)` sin
 * llamadas reales a la API de Expo.
 */
export const EXPO_PUSH_CLIENT = 'EXPO_PUSH_CLIENT';

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
}

export interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  /** `DeviceNotRegistered`, `MessageTooBig`, `MessageRateExceeded`, … */
  error?: string;
}

/**
 * Puerto hacia la API de push de Expo. Task 6 usa `send` para notificar
 * cambios de estado de pedidos sin depender de una implementación HTTP
 * concreta.
 */
export interface ExpoPushClient {
  /** Devuelve un ticket por mensaje, en el mismo orden. */
  send(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]>;
}

const EXPO_PUSH_API_URL = 'https://exp.host/--/api/v2/push/send';

/** La API de Expo rechaza requests de más de 100 mensajes por llamada. */
const EXPO_PUSH_BATCH_SIZE = 100;

interface ExpoPushTicketResponse {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

interface ExpoPushSendResponse {
  data: ExpoPushTicketResponse[];
}

interface ExpoPushErrorResponse {
  errors: { code: string; message: string }[];
}

/**
 * Implementación real sobre `fetch` nativo, sin SDK (mismo criterio que
 * `MercadoPagoHttpClient`: la superficie usada es una sola llamada y
 * conviene verla entera acá). La API de Expo no exige autenticación por
 * defecto; `EXPO_ACCESS_TOKEN` es opcional y sólo se manda si está
 * configurado (seguridad reforzada activada en el dashboard de Expo).
 */
@Injectable()
export class ExpoPushHttpClient implements ExpoPushClient {
  private readonly env = loadEnv();

  async send(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]> {
    const tickets: ExpoPushTicket[] = [];
    for (let i = 0; i < messages.length; i += EXPO_PUSH_BATCH_SIZE) {
      const batch = messages.slice(i, i + EXPO_PUSH_BATCH_SIZE);
      tickets.push(...(await this.sendBatch(batch)));
    }
    return tickets;
  }

  private async sendBatch(
    batch: ExpoPushMessage[],
  ): Promise<ExpoPushTicket[]> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.env.EXPO_ACCESS_TOKEN) {
      headers.authorization = `Bearer ${this.env.EXPO_ACCESS_TOKEN}`;
    }

    const response = await fetch(EXPO_PUSH_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(batch),
      // Final review, Important 1: sin timeout, un Expo lento (no caído)
      // deja esta promesa colgada indefinidamente. `OrderEventsService`
      // ya no espera el resultado de `notifyStatusChanged` (es
      // fire-and-forget), así que esto no bloquea ninguna respuesta HTTP,
      // pero una llamada colgada para siempre sigue siendo un leak de la
      // conexión y del timer interno de Node — 5s es un valor arbitrario,
      // generoso para una API externa, elegido para este fix puntual.
      // Un timeout se manifiesta como el `AbortError` que `fetch` ya tira
      // solo — no hace falta capturarlo acá: sube tal cual, como cualquier
      // otro fallo de este método, hasta el try/catch que ya lo loguea y lo
      // traga en `OrderPushService.notifyStatusChanged`.
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      const errorBody = (await response.json()) as ExpoPushErrorResponse;
      const [firstError] = errorBody.errors ?? [];
      throw new Error(
        `Expo respondió ${response.status} en ${EXPO_PUSH_API_URL}: ${
          firstError?.code ?? 'error desconocido'
        }`,
      );
    }

    const body = (await response.json()) as ExpoPushSendResponse;
    return body.data.map((ticket) => ({
      status: ticket.status,
      id: ticket.id,
      message: ticket.message,
      error: ticket.details?.error,
    }));
  }
}
