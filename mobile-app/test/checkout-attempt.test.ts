// `expo-crypto` no tiene implementación nativa bajo Jest (`Crypto.randomUUID()`
// devuelve `undefined` acá — ver probe manual durante el desarrollo de esta
// tarea) — se mockea con claves incrementales, mismo patrón que
// `expo-secure-store` en `login-screen.test.tsx`.
let mockNextKey = 0;
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => `key-${++mockNextKey}`),
}));

import { renderHook } from '@testing-library/react-native';

import { attemptFingerprint, useCheckoutAttempt, type CheckoutAttemptInput } from '@/lib/checkout/attempt';
import type { Cart, CartItem } from '@/store/cart';

const SOME_ITEM: CartItem = {
  sizeId: 'size-1',
  crustId: 'crust-1',
  quantity: 1,
  halves: [{ productId: 'product-1', removedIngredientIds: [], addedOptionIds: [] }],
};

const OTHER_ITEM: CartItem = {
  sizeId: 'size-2',
  crustId: 'crust-1',
  quantity: 2,
  halves: [{ productId: 'product-2', removedIngredientIds: [], addedOptionIds: [] }],
};

const SOME_CART: Cart = {
  items: [SOME_ITEM, OTHER_ITEM],
  comboIds: ['combo-a', 'combo-b'],
  zoneId: 'zone-1',
};

const base: CheckoutAttemptInput = {
  cart: SOME_CART,
  addressId: 'address-1',
  couponCode: 'PROMO10',
  loyaltyRewardId: 'reward-1',
  paymentMethod: 'cash',
};

function key(input: CheckoutAttemptInput): string {
  return attemptFingerprint(input);
}

beforeEach(() => {
  mockNextKey = 0;
  jest.clearAllMocks();
});

test('la clave no cambia entre reintentos del mismo intento', () => {
  expect(key(base)).toBe(key({ ...base }));
});

test('cambiar el método de pago abre un intento nuevo', () => {
  const cash = key({ ...base, paymentMethod: 'cash' });
  const mp = key({ ...base, paymentMethod: 'mercadopago' });
  expect(mp).not.toBe(cash);
});

test.each(['couponCode', 'loyaltyRewardId', 'addressId'] as const)('cambiar %s abre un intento nuevo', (field) => {
  const changed: CheckoutAttemptInput = { ...base, [field]: `${base[field]}-distinto` };
  expect(key(changed)).not.toBe(key(base));
});

test('cambiar el carrito abre un intento nuevo', () => {
  // Review Focus 2 del brief de Task 10: la reconciliación saca una línea
  // mientras el cliente está en el checkout — eso SÍ es un cambio de
  // contenido real, así que tiene que abrir un intento nuevo.
  const cartConUnaLineaMenos: Cart = { ...SOME_CART, items: [SOME_ITEM] };
  expect(key({ ...base, cart: cartConUnaLineaMenos })).not.toBe(key(base));
});

test('reordenar comboIds (un multiset, sin orden semántico) no abre un intento nuevo', () => {
  const reordered: Cart = { ...SOME_CART, comboIds: ['combo-b', 'combo-a'] };
  expect(key({ ...base, cart: reordered })).toBe(key(base));
});

test('la huella no depende del orden de las claves del objeto input', () => {
  // Nunca puede ser un JSON.stringify(input) directo sobre el objeto crudo:
  // dos formas de construir un input equivalente, con las claves en otro
  // orden, tienen que dar la misma huella.
  const sameButReordered: CheckoutAttemptInput = {
    paymentMethod: base.paymentMethod,
    loyaltyRewardId: base.loyaltyRewardId,
    couponCode: base.couponCode,
    addressId: base.addressId,
    cart: base.cart,
  };
  expect(key(sameButReordered)).toBe(key(base));
});

describe('useCheckoutAttempt', () => {
  test('misma huella entre renders → misma clave', async () => {
    const { result, rerender } = await renderHook((input: CheckoutAttemptInput) => useCheckoutAttempt(input), {
      initialProps: base,
    });
    const firstKey = result.current.idempotencyKey;
    expect(firstKey).toBeTruthy();

    await rerender({ ...base });
    expect(result.current.idempotencyKey).toBe(firstKey);
  });

  test('huella distinta → clave distinta', async () => {
    const { result, rerender } = await renderHook((input: CheckoutAttemptInput) => useCheckoutAttempt(input), {
      initialProps: base,
    });
    const firstKey = result.current.idempotencyKey;

    await rerender({ ...base, paymentMethod: 'mercadopago' });
    expect(result.current.idempotencyKey).not.toBe(firstKey);
  });
});
