import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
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

/** Almacenamiento del intento en curso — mismo mecanismo que `store/cart.tsx` (`AsyncStorage`, nunca `expo-secure-store`: no es un secreto). */
const STORAGE_KEY = 'pizzeria-app/checkout-attempt';

interface PersistedAttempt {
  fingerprint: string;
  idempotencyKey: string;
}

export interface UseCheckoutAttemptResult {
  idempotencyKey: string;
  /**
   * Borra el intento persistido — Task 14 la llama recién cuando
   * `createOrder` responde con éxito (§7.4 del spec, hallazgo I7 de la
   * revisión final): hasta ese momento, la clave tiene que sobrevivir a
   * salir e re-entrar al checkout con el mismo carrito.
   */
  clear: () => void;
}

/**
 * Clave de idempotencia estable mientras la huella del intento no cambie —
 * y, desde el hallazgo I7 de la revisión final, persistida en
 * `AsyncStorage` para que también sobreviva a DESMONTAR la pantalla (volver
 * atrás y re-entrar al checkout con el mismo carrito/dirección/cupón/premio/
 * método). Antes de este fix vivía sólo en un `useRef`: si el pedido se
 * creó pero la respuesta de red se perdió, volver atrás y reintentar
 * generaba una clave NUEVA — en efectivo, un segundo pedido real en la
 * cocina.
 *
 * El valor síncrono que devuelve cada render (derivado del `useRef`, igual
 * que antes) sigue siendo inmediato: nunca hace falta esperar a que termine
 * de leer `AsyncStorage` para tener una clave utilizable. La lectura
 * persistida sólo puede REEMPLAZAR esa clave recién generada por una vieja
 * que ya existía para la misma huella — nunca al revés, y nunca después de
 * que la huella haya cambiado desde que se leyó.
 */
export function useCheckoutAttempt(input: CheckoutAttemptInput): UseCheckoutAttemptResult {
  const fingerprint = attemptFingerprint(input);
  const ref = useRef<PersistedAttempt | null>(null);
  const fingerprintRef = useRef(fingerprint);
  fingerprintRef.current = fingerprint;
  // Gatea la escritura de seguimiento (abajo) hasta que la lectura única de
  // montaje decida si hay algo que reusar — si no gateara, un cambio de
  // huella que ocurre (o un segundo `useEffect` que corre) ANTES de que esa
  // lectura resuelva podría persistir la clave recién derivada y pisar la
  // vieja que la lectura todavía no aplicó, dejando `AsyncStorage` con una
  // clave que nadie usó mientras `ref.current` sigue con otra — exactamente
  // la inconsistencia que este fix existe para evitar.
  const isHydratedRef = useRef(false);
  const [, forceRender] = useState(0);

  if (!ref.current || ref.current.fingerprint !== fingerprint) {
    ref.current = { fingerprint, idempotencyKey: Crypto.randomUUID() };
  }

  // Lectura única, al montar: si hay un intento persistido que coincide con
  // la huella vigente EN ESE MOMENTO, se reusa su clave en vez de la recién
  // generada arriba (que de otro modo abriría un pedido nuevo para el mismo
  // intento). Si no coincide (huella distinta, o nada persistido), no hay
  // nada que reusar — lo que ya se derivó arriba queda, y se persiste acá
  // mismo (una sola vez) para que un desmontaje posterior sí lo encuentre.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      let stored: PersistedAttempt | null = null;
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          stored = JSON.parse(raw) as PersistedAttempt;
        }
      } catch {
        stored = null;
      }

      if (cancelled) {
        return;
      }

      if (stored && stored.fingerprint === fingerprintRef.current) {
        ref.current = stored;
        forceRender((n) => n + 1);
      } else {
        AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(ref.current)).catch(() => {});
      }
      isHydratedRef.current = true;
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sólo al montar: la escritura de seguimiento (abajo) ya cubre cualquier cambio de huella posterior.
  }, []);

  // Escritura de seguimiento: cada vez que la huella cambia (cupón, premio,
  // método, dirección, carrito) DESPUÉS de que la lectura de arriba ya
  // decidió, `ref.current` ya se actualizó (derivado durante el render) — se
  // persiste ese valor nuevo, pisando el intento anterior (que ya no
  // corresponde a nada, §7.4: cambiar cualquiera de esos campos abre un
  // intento nuevo). Antes de que la lectura decida, no persiste nada (ver el
  // comentario de `isHydratedRef`).
  useEffect(() => {
    if (!isHydratedRef.current) {
      return;
    }
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(ref.current)).catch(() => {});
  }, [fingerprint]);

  const clear = useCallback(() => {
    AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
  }, []);

  return { idempotencyKey: ref.current.idempotencyKey, clear };
}
