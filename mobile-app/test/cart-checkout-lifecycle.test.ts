import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';

import { CartProvider, emptyCart, useCart, type CartItem } from '@/store/cart';

const SIZE_INDIVIDUAL = 'size-individual';
const CRUST_TRADICIONAL = 'crust-tradicional';
const PRODUCT_MUZZARELLA = 'product-muzzarella';
const COMBO_FAMILIAR = 'combo-familiar';

/**
 * Task 13 de la rebanada 2 (identidad y checkout): §7.4 — `checkout()` vacía
 * el carrito guardando su contenido como "último pedido", y
 * `restoreLastOrder()` lo devuelve. Mismo almacenamiento y patrón de
 * hidratación que el carrito (Task 10, `store/cart.tsx`), bajo la clave
 * `pizzeria-app/last-order`.
 */

function buildWholeItem(): CartItem {
  return {
    sizeId: SIZE_INDIVIDUAL,
    crustId: CRUST_TRADICIONAL,
    quantity: 1,
    halves: [{ productId: PRODUCT_MUZZARELLA, removedIngredientIds: [], addedOptionIds: [] }],
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('checkout / restoreLastOrder', () => {
  it('checkout vacía el carrito', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildWholeItem());
      result.current.addCombo(COMBO_FAMILIAR);
      result.current.setZoneId('zone-1');
    });
    await act(() => {
      result.current.checkout();
    });

    expect(result.current.cart.items).toEqual([]);
    expect(result.current.cart.comboIds).toEqual([]);
  });

  it('restoreLastOrder devuelve exactamente lo que había', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildWholeItem());
      result.current.addCombo(COMBO_FAMILIAR);
      result.current.setZoneId('zone-1');
    });
    await act(() => {
      result.current.checkout();
    });

    let restored = false;
    await act(() => {
      restored = result.current.restoreLastOrder();
    });

    expect(restored).toBe(true);
    expect(result.current.cart.items).toEqual([buildWholeItem()]);
    expect(result.current.cart.comboIds).toEqual([COMBO_FAMILIAR]);
    expect(result.current.cart.zoneId).toBe('zone-1');
  });

  it('restoreLastOrder sin nada guardado devuelve false y no toca el carrito', async () => {
    const { result } = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(result.current.isHydrated).toBe(true));

    await act(() => {
      result.current.addItem(buildWholeItem());
    });
    const cartBefore = result.current.cart;

    let restored = true;
    await act(() => {
      restored = result.current.restoreLastOrder();
    });

    expect(restored).toBe(false);
    expect(result.current.cart).toEqual(cartBefore);
  });

  it('el último pedido sobrevive a reabrir la app', async () => {
    const first = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(first.result.current.isHydrated).toBe(true));

    await act(() => {
      first.result.current.addItem(buildWholeItem());
      first.result.current.addCombo(COMBO_FAMILIAR);
      first.result.current.setZoneId('zone-1');
    });
    await act(() => {
      first.result.current.checkout();
    });

    // Esperar a que el efecto de persistencia escriba en el almacenamiento.
    await waitFor(async () => {
      const raw = await AsyncStorage.getItem('pizzeria-app/last-order');
      expect(raw).not.toBeNull();
    });

    await first.unmount();

    // Simula reabrir la app: un hook nuevo, desde cero.
    const second = await renderHook(() => useCart(), { wrapper: CartProvider });
    await waitFor(() => expect(second.result.current.isHydrated).toBe(true));

    expect(second.result.current.cart).toEqual(emptyCart());

    let restored = false;
    await act(() => {
      restored = second.result.current.restoreLastOrder();
    });

    expect(restored).toBe(true);
    expect(second.result.current.cart.items).toEqual([buildWholeItem()]);
    expect(second.result.current.cart.comboIds).toEqual([COMBO_FAMILIAR]);
    expect(second.result.current.cart.zoneId).toBe('zone-1');
  });
});
