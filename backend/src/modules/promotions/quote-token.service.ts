import { Injectable } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { loadEnv } from '../../config/env';
import { PriceHalfInput, PriceItemInput } from '../pricing/pricing.service';

export interface QuotePayload {
  userId: string;
  fingerprint: string;
  /** Sólo promo/cupón vigente al cotizar; el premio de fidelidad NUNCA viaja acá (ver comentario de la clase). */
  competitiveDiscountCents: number;
  /** Epoch segundos. */
  exp: number;
  /**
   * Identificador único de este token (final review, Important — replay de
   * quote-token): generado acá, nunca por el caller, igual que `exp`. Lo que
   * hace single-use a un honrado es que `orders.quote_jti` tenga un índice
   * único parcial sobre este valor — ver `OrdersService.resolveCompetitiveDiscount`.
   */
  jti: string;
}

export interface QuoteFingerprintInput {
  addressId: string;
  items: PriceItemInput[];
  comboIds: string[];
  couponCode: string | null;
  loyaltyRewardId: string | null;
}

/** Forma canónica (ordenada, determinista) de una mitad, para el fingerprint. */
interface CanonicalHalf {
  productId: string;
  addedOptionIds: string[];
  removedIngredientIds: string[];
}

interface CanonicalItem {
  sizeId: string;
  crustId: string;
  quantity: number;
  halves: CanonicalHalf[];
}

/**
 * Token HMAC que hace confiable la regla "nunca peor que lo cotizado"
 * (decisión 7 del design doc de marketing): `POST /orders/quote` firma el
 * descuento competitivo (promo/cupón) vigente en el momento de cotizar junto
 * con la huella del carrito, y `createOrder` (Tasks 5/6) va a poder
 * verificar ese token para honrar ese descuento si todavía no venció, aunque
 * la promoción haya cambiado entretanto. El premio de fidelidad NUNCA viaja
 * en el token: esa regla "nunca peor" sólo protege la carrera contra
 * promo/cupón (algo fuera del control del cliente); el canje de un premio es
 * una elección explícita del cliente en el momento de crear el pedido, no
 * algo que haya que "honrar" desde una cotización anterior.
 *
 * Sin acceso a base de datos a propósito (ver el comentario de Task 4 en el
 * plan de implementación): sólo criptografía y comparación de carritos en
 * memoria, para poder testearlo sin levantar la app ni la base.
 *
 * Formato del token: `base64url(JSON.stringify(payload))` + `.` +
 * `base64url(hmacSha256(secret, body))`, donde `body` es el string
 * base64url de ANTES del punto (se firma ESE string, no el JSON crudo, para
 * no tener que volver a serializar el payload de forma idéntica al
 * verificar). La verificación recalcula la firma esperada sobre el mismo
 * `body` y compara con `crypto.timingSafeEqual`, siempre sobre dos buffers
 * de igual longitud: si difieren en longitud el token ya es inválido sin
 * más (nunca se le pasa ese caso a `timingSafeEqual`, que tira una excepción
 * en vez de devolver `false` si los buffers no miden lo mismo).
 */
@Injectable()
export class QuoteTokenService {
  static readonly TTL_SECONDS = 300;

  private readonly secret = loadEnv().QUOTE_TOKEN_SECRET;

  /** sha256 hex de la forma canónica del carrito. */
  fingerprint(input: QuoteFingerprintInput): string {
    const canonical = {
      addressId: input.addressId,
      comboIds: [...input.comboIds].sort(),
      couponCode: input.couponCode ? input.couponCode.toLowerCase() : null,
      loyaltyRewardId: input.loyaltyRewardId,
      items: this.canonicalItems(input.items),
    };
    return createHash('sha256')
      .update(JSON.stringify(canonical))
      .digest('hex');
  }

  sign(
    payload: Omit<QuotePayload, 'exp' | 'jti'>,
  ): { token: string; expiresAt: Date } {
    const exp = Math.floor(Date.now() / 1000) + QuoteTokenService.TTL_SECONDS;
    const full: QuotePayload = { ...payload, exp, jti: randomUUID() };
    const body = Buffer.from(JSON.stringify(full), 'utf8').toString(
      'base64url',
    );
    const signature = this.computeSignature(body);
    return {
      token: `${body}.${signature}`,
      expiresAt: new Date(exp * 1000),
    };
  }

  /** null si el formato es inválido, la firma no verifica, o está vencido. */
  verify(token: string): QuotePayload | null {
    const separatorIdx = token.indexOf('.');
    if (separatorIdx === -1) {
      return null;
    }
    const body = token.slice(0, separatorIdx);
    const signature = token.slice(separatorIdx + 1);
    if (!body || !signature) {
      return null;
    }

    const expectedSignature = this.computeSignature(body);
    const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
    const actualBuffer = Buffer.from(signature, 'utf8');
    if (expectedBuffer.length !== actualBuffer.length) {
      return null;
    }
    if (!timingSafeEqual(expectedBuffer, actualBuffer)) {
      return null;
    }

    let payload: QuotePayload;
    try {
      const json = Buffer.from(body, 'base64url').toString('utf8');
      payload = JSON.parse(json) as QuotePayload;
    } catch {
      return null;
    }

    if (
      typeof payload?.userId !== 'string' ||
      typeof payload?.fingerprint !== 'string' ||
      typeof payload?.competitiveDiscountCents !== 'number' ||
      typeof payload?.exp !== 'number' ||
      typeof payload?.jti !== 'string'
    ) {
      return null;
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    if (payload.exp < nowSeconds) {
      return null;
    }

    return payload;
  }

  private computeSignature(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }

  private canonicalItems(items: PriceItemInput[]): CanonicalItem[] {
    return items
      .map((item) => this.canonicalItem(item))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }

  private canonicalItem(item: PriceItemInput): CanonicalItem {
    return {
      sizeId: item.sizeId,
      crustId: item.crustId,
      quantity: item.quantity,
      halves: this.canonicalHalves(item.halves),
    };
  }

  private canonicalHalves(halves: PriceHalfInput[]): CanonicalHalf[] {
    return halves
      .map((half) => ({
        productId: half.productId,
        addedOptionIds: [...(half.addedOptionIds ?? [])].sort(),
        removedIngredientIds: [...(half.removedIngredientIds ?? [])].sort(),
      }))
      .sort((a, b) => a.productId.localeCompare(b.productId));
  }
}
