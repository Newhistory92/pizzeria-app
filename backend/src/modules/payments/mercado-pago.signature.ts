import { createHmac, timingSafeEqual } from 'crypto';

export interface VerifyWebhookSignatureInput {
  dataId: string;
  requestId: string | undefined;
  signatureHeader: string | undefined;
  secret: string;
}

/**
 * Verifica la firma de un webhook de Mercado Pago.
 *
 * Mercado Pago manda el header `x-signature` con el formato
 * `ts=<unix ts>,v1=<hmac hex>`, y el manifest que ese `v1` firma (HMAC-SHA256
 * con el secreto de la cuenta, `MP_WEBHOOK_SECRET`) es:
 *
 *   `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 *
 * donde `<ts>` es el mismo valor que viene en el propio header
 * `x-signature` (no un timestamp generado acá) y `<x-request-id>` es el
 * header del mismo nombre.
 *
 * La comparación final usa `crypto.timingSafeEqual` en vez de `===`: una
 * comparación de string normal corta en el primer byte que no matchea, así
 * que cuánto tarda en responder revela cuántos bytes del HMAC adivinó un
 * atacante — exactamente el tipo de side-channel que `timingSafeEqual` evita
 * comparando siempre los mismos bytes en tiempo constante. El único chequeo
 * que se hace ANTES de esa comparación es el de longitud (si los buffers no
 * miden lo mismo, `timingSafeEqual` tira en vez de devolver `false`); ese
 * chequeo de longitud no es sensible a timing porque la longitud esperada
 * (el largo de un hex de SHA-256, 64 caracteres) es pública.
 *
 * CONFIANZA: este formato (manifest y nombres de headers) se implementó
 * según el conocimiento de este modelo sobre la documentación de
 * notificaciones de Mercado Pago, sin poder verificarlo contra la
 * documentación vigente desde este entorno (sin acceso a internet). Si
 * Mercado Pago cambió el formato del manifest o del header desde entonces,
 * la firma de cada webhook REAL se va a rechazar con 401 — ver el reporte
 * de este task para el nivel de confianza exacto.
 */
export function verifyWebhookSignature(input: VerifyWebhookSignatureInput): boolean {
  const { dataId, requestId, signatureHeader, secret } = input;

  if (!signatureHeader) {
    return false;
  }

  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed) {
    return false;
  }

  const manifest = `id:${dataId};request-id:${requestId ?? ''};ts:${parsed.ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest('hex');

  const expectedBuffer = Buffer.from(expected, 'utf8');
  const actualBuffer = Buffer.from(parsed.v1, 'utf8');

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, actualBuffer);
}

/** Parsea `ts=<...>,v1=<...>` (orden de campos no garantizado por MP). */
function parseSignatureHeader(header: string): { ts: string; v1: string } | null {
  const fields = new Map<string, string>();
  for (const part of header.split(',')) {
    const separatorIdx = part.indexOf('=');
    if (separatorIdx === -1) {
      continue;
    }
    const key = part.slice(0, separatorIdx).trim();
    const value = part.slice(separatorIdx + 1).trim();
    if (key) {
      fields.set(key, value);
    }
  }

  const ts = fields.get('ts');
  const v1 = fields.get('v1');
  if (!ts || !v1) {
    return null;
  }
  return { ts, v1 };
}
