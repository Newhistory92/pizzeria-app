import { useRef } from 'react';
import * as Crypto from 'expo-crypto';

import type { Cart } from '@/store/cart';
import type { PaymentMethod } from '@/types/api';

/**
 * Lo que distingue un intento de checkout de otro — Task 10 del plan de
 * `mobile-app-checkout`. Son los cinco campos que, juntos, definen "qué
 * pedido se está por crear": si el cliente los manda dos veces sin que
 * ninguno cambie, es un reintento del mismo intento (mismo
 * `idempotencyKey`); si cualquiera cambia, es un intento nuevo.
 *
 * §7.4 del spec: el método de pago entra en la huella — si no entrara,
 * cambiar de efectivo a Mercado Pago reusaría la clave del intento en
 * efectivo, y el backend devolvería 201 con el pedido en efectivo ya creado
 * (sin `checkoutUrl`) en vez de abrir el pago de Mercado Pago.
 */
export interface CheckoutAttemptInput {
  cart: Cart;
  addressId: string;
  couponCode: string | null;
  loyaltyRewardId: string | null;
  paymentMethod: PaymentMethod | null;
}

/**
 * Representación canónica del carrito para la huella: `comboIds` se ordena
 * porque es un multiset sin orden semántico (ver el comentario de
 * `Cart.comboIds` en `store/cart.tsx` — agregar el mismo combo dos veces dos
 * veces deja dos entradas, no un contador, y el orden de clicks no importa).
 * Dos carritos con los mismos combos en distinto orden tienen que dar la
 * misma huella, o cambiar de orden de clicks sin cambiar nada real abriría
 * un intento de checkout nuevo.
 *
 * `items` se deja tal cual, en el orden dado: no hay ninguna operación de UI
 * que reordene los ítems del carrito, así que no hace falta (y sería
 * sobreingeniería) normalizar el orden de una lista de `EstimateItem`
 * complejos y anidados. Sus campos internos entran a la huella como valores
 * opacos.
 */
function canonicalCart(cart: Cart): { items: Cart['items']; comboIds: string[]; zoneId: string | null } {
  return {
    items: cart.items,
    comboIds: [...cart.comboIds].sort(),
    zoneId: cart.zoneId,
  };
}

/**
 * Huella del intento: estable ante reordenamientos irrelevantes (el orden de
 * `comboIds`), distinta ante cualquier cambio real de los cinco campos.
 *
 * Nunca es un `JSON.stringify(input)` directo sobre el objeto tal como
 * llegó — eso confiaría en el orden de claves con el que se construyó
 * `input`, que no está garantizado (p. ej. `{...base, paymentMethod: 'cash'}`
 * pone `paymentMethod` al final). En cambio arma una representación nueva,
 * con los cinco campos en un orden fijo elegido acá, y corre
 * `JSON.stringify` sobre esa representación. No hace falta ningún hash
 * criptográfico — la huella puede ser directamente ese string canónico, ya
 * que sólo se compara por igualdad/desigualdad, nunca se expone su formato.
 */
export function attemptFingerprint(input: CheckoutAttemptInput): string {
  return JSON.stringify({
    cart: canonicalCart(input.cart),
    addressId: input.addressId,
    couponCode: input.couponCode,
    loyaltyRewardId: input.loyaltyRewardId,
    paymentMethod: input.paymentMethod,
  });
}

export interface UseCheckoutAttemptResult {
  idempotencyKey: string;
}

/**
 * Clave de idempotencia estable mientras la huella del intento no cambie.
 * Vive acá (no en `hooks/`) porque el brief de Task 10 lo pide junto a
 * `attemptFingerprint`: ambos describen la misma noción de "intento".
 */
export function useCheckoutAttempt(input: CheckoutAttemptInput): UseCheckoutAttemptResult {
  const fingerprint = attemptFingerprint(input);
  const ref = useRef<{ fingerprint: string; idempotencyKey: string } | null>(null);

  if (!ref.current || ref.current.fingerprint !== fingerprint) {
    ref.current = { fingerprint, idempotencyKey: Crypto.randomUUID() };
  }

  return { idempotencyKey: ref.current.idempotencyKey };
}
