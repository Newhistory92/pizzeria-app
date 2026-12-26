import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { EstimateHalf, EstimateItem } from '@/lib/pricing/item';
import type { ProductCustomizationDto, PublicCatalogDto } from '@/types/api';

/**
 * El carrito — Task 10 del plan de `mobile-app-vitrina`.
 *
 * `CartHalf`/`CartItem` son exactamente `EstimateHalf`/`EstimateItem` de
 * Task 8 (ver `lib/pricing/item.ts`): la misma forma que acepta
 * `POST /orders`. Reexportarlas en vez de declarar una forma propia es a
 * propósito — si tuviéramos un DTO de carrito separado, cualquier cambio al
 * uno sin el otro los desincroniza, y el carrito terminaría mandando algo
 * que el backend (o el motor de precio de Tasks 8-9) no entiende.
 *
 * El carrito NUNCA guarda un precio: sólo composición (producto, tamaño,
 * masa, mitades, ingredientes quitados/opciones agregadas por mitad, y los
 * combos). El precio se recalcula siempre desde el catálogo vigente, vía
 * `estimateOrder` (Task 9) — así un cambio de precio en el catálogo nunca
 * deja un precio viejo "pegado" en un carrito persistido.
 */
export type CartHalf = EstimateHalf;
export type CartItem = EstimateItem;

export interface Cart {
  items: CartItem[];
  /**
   * La cantidad de un combo se expresa repitiendo su id en este array, no
   * con un contador — agregar el mismo combo dos veces deja dos entradas acá.
   */
  comboIds: string[];
  zoneId: string | null;
}

export interface RemovedEntry {
  /**
   * El id de lo que ya no existe en el catálogo. El carrito no guarda
   * nombres (sólo ids), así que si el producto/tamaño/masa/extra/combo en
   * cuestión fue dado de baja ya no hay un nombre para mostrar — el id es
   * lo único que sigue siendo válido para identificarlo en el aviso.
   */
  label: string;
  reason: 'producto' | 'tamaño' | 'masa' | 'extra' | 'combo';
}

const STORAGE_KEY = 'pizzeria-app/cart';

export function emptyCart(): Cart {
  return { items: [], comboIds: [], zoneId: null };
}

function findProductById(
  products: ProductCustomizationDto[],
  productId: string,
): ProductCustomizationDto | undefined {
  return products.find((product) => product.id === productId);
}

/**
 * Igual que `hasCrustPriceForSize`: no alcanza con que la opción exista — si
 * el catálogo cambió y ya no tiene precio para el tamaño elegido en este
 * ítem, `getHalfAddedOptionsTotalCents` (Task 8) también tiraría al
 * recalcular el precio, así que cuenta como inválida acá también.
 */
function hasOptionWithPriceForSize(product: ProductCustomizationDto, optionId: string, sizeId: string): boolean {
  for (const group of product.modifierGroups) {
    const option = group.options.find((o) => o.id === optionId);
    if (option) {
      return option.prices.some((price) => price.sizeId === sizeId);
    }
  }
  return false;
}

function hasCrustPriceForSize(product: ProductCustomizationDto, crustId: string, sizeId: string): boolean {
  const crust = product.crusts.find((c) => c.id === crustId);
  return crust?.prices.some((price) => price.sizeId === sizeId) ?? false;
}

/**
 * Primer problema encontrado al validar un ítem contra el catálogo vigente,
 * o `null` si el ítem sigue siendo válido. El orden de los chequeos espeja
 * al de `estimateUnitPriceCents` (Task 8):
 *
 * - producto: cada mitad necesita su producto en `products`.
 * - tamaño: TODAS las mitades necesitan el tamaño elegido (igual que
 *   `getHalfBasePriceCents`, que se llama para cada mitad).
 * - masa: alcanza con que UNA mitad tenga precio para esa masa+tamaño,
 *   igual que `getCrustExtraCents`, que recorre las mitades y se queda con
 *   la primera que tiene precio.
 * - extra: cada opción agregada de cada mitad necesita existir en el
 *   producto de esa mitad, con precio para el tamaño del ítem.
 *
 * No valida `removedIngredientIds`: quitar un ingrediente que ya no existe
 * no tiene ningún efecto (ni de precio ni de otro tipo) — simplemente no hay
 * nada que sacar — así que no es un motivo para invalidar la línea. Por eso
 * tampoco hay un reason 'ingrediente' en `RemovedEntry`.
 */
function findInvalidReason(item: CartItem, products: ProductCustomizationDto[]): RemovedEntry | null {
  const halfProducts: ProductCustomizationDto[] = [];

  for (const half of item.halves) {
    const product = findProductById(products, half.productId);
    if (!product) {
      return { label: half.productId, reason: 'producto' };
    }
    halfProducts.push(product);
  }

  for (const product of halfProducts) {
    if (!product.sizes.some((size) => size.id === item.sizeId)) {
      return { label: item.sizeId, reason: 'tamaño' };
    }
  }

  const hasValidCrust = halfProducts.some((product) => hasCrustPriceForSize(product, item.crustId, item.sizeId));
  if (!hasValidCrust) {
    return { label: item.crustId, reason: 'masa' };
  }

  for (let i = 0; i < item.halves.length; i += 1) {
    const half = item.halves[i];
    const product = halfProducts[i];
    for (const optionId of half.addedOptionIds ?? []) {
      if (!hasOptionWithPriceForSize(product, optionId, item.sizeId)) {
        return { label: optionId, reason: 'extra' };
      }
    }
  }

  return null;
}

/**
 * Reconciliación (Review Focus 4 del plan): un carrito persistido puede
 * referenciar, por id, un producto, tamaño, masa, extra o combo que ya no
 * existe en el catálogo vigente (el dueño lo dio de baja o cambió el menú).
 * Esta función saca del carrito cualquier línea inválida y devuelve qué se
 * sacó, en vez de dejar que el motor de precio (Tasks 8-9) explote con un
 * `throw` al tratar de recalcular el carrito.
 *
 * Un carrito íntegro vuelve sin cambios y con `removed: []`.
 */
export function reconcileCart(
  cart: Cart,
  catalog: PublicCatalogDto,
  products: ProductCustomizationDto[],
): { cart: Cart; removed: RemovedEntry[] } {
  const removed: RemovedEntry[] = [];

  const validComboIds = new Set(catalog.combos.map((combo) => combo.id));
  const comboIds = cart.comboIds.filter((comboId) => {
    if (validComboIds.has(comboId)) {
      return true;
    }
    removed.push({ label: comboId, reason: 'combo' });
    return false;
  });

  const items = cart.items.filter((item) => {
    const invalid = findInvalidReason(item, products);
    if (invalid) {
      removed.push(invalid);
      return false;
    }
    return true;
  });

  return { cart: { items, comboIds, zoneId: cart.zoneId }, removed };
}

export interface UseCartResult {
  cart: Cart;
  /** `false` hasta que termina de leer el almacenamiento local al abrir. */
  isHydrated: boolean;
  addItem: (item: CartItem) => void;
  removeItem: (index: number) => void;
  setItemQuantity: (index: number, quantity: number) => void;
  addCombo: (comboId: string) => void;
  /** Saca una sola ocurrencia de ese id (una unidad del combo), no todas. */
  removeCombo: (comboId: string) => void;
  setZoneId: (zoneId: string | null) => void;
  clear: () => void;
  /** Aplica `reconcileCart` y reemplaza el carrito por el resultado. */
  reconcile: (catalog: PublicCatalogDto, products: ProductCustomizationDto[]) => RemovedEntry[];
}

/**
 * Junta lo guardado con lo que el cliente haya tocado antes de que terminara
 * de leerse el almacenamiento: un alta hecha en esa ventana se suma, no se
 * pierde, y una zona recién elegida gana sobre la guardada.
 */
function mergeHydratedCart(restored: Cart, current: Cart): Cart {
  return {
    items: [...restored.items, ...current.items],
    comboIds: [...restored.comboIds, ...current.comboIds],
    zoneId: current.zoneId ?? restored.zoneId,
  };
}

const CartContext = createContext<UseCartResult | null>(null);

/**
 * Estado del carrito, uno solo para toda la app. Se monta una única vez en
 * `app/_layout.tsx`: el `Stack` deja montadas las pantallas de abajo, así que
 * un estado por pantalla dejaba copias viejas que después pisaban lo guardado.
 *
 * Persiste en almacenamiento local (`AsyncStorage`) y se rehidrata al abrir:
 * el primer render siempre arranca con `emptyCart()` e `isHydrated: false`
 * mientras se lee el almacenamiento, para no pisar lo guardado con el carrito
 * vacío antes de terminar de leer.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Cart>(emptyCart());
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      let restored: Cart | null = null;
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          restored = JSON.parse(raw) as Cart;
        }
      } catch {
        // Almacenamiento corrupto o inaccesible: seguimos con el carrito vacío.
        restored = null;
      }

      if (!cancelled) {
        if (restored) {
          const restoredCart = restored;
          setCart((current) => mergeHydratedCart(restoredCart, current));
        }
        setIsHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isHydrated) {
      // No persistir el carrito vacío inicial antes de terminar de leer lo
      // guardado — lo pisaría si la lectura todavía no resolvió.
      return;
    }
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(cart)).catch(() => {
      // Si falla el guardado, el carrito sigue andando en memoria para esta
      // sesión; simplemente no sobrevive a cerrar la app.
    });
  }, [cart, isHydrated]);

  const addItem = useCallback((item: CartItem) => {
    setCart((prev) => ({ ...prev, items: [...prev.items, item] }));
  }, []);

  const removeItem = useCallback((index: number) => {
    setCart((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  }, []);

  const setItemQuantity = useCallback((index: number, quantity: number) => {
    setCart((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, quantity } : item)),
    }));
  }, []);

  const addCombo = useCallback((comboId: string) => {
    setCart((prev) => ({ ...prev, comboIds: [...prev.comboIds, comboId] }));
  }, []);

  const removeCombo = useCallback((comboId: string) => {
    setCart((prev) => {
      const index = prev.comboIds.indexOf(comboId);
      if (index === -1) {
        return prev;
      }
      const comboIds = [...prev.comboIds];
      comboIds.splice(index, 1);
      return { ...prev, comboIds };
    });
  }, []);

  const setZoneId = useCallback((zoneId: string | null) => {
    setCart((prev) => ({ ...prev, zoneId }));
  }, []);

  const clear = useCallback(() => {
    setCart(emptyCart());
  }, []);

  const reconcile = useCallback(
    (catalog: PublicCatalogDto, products: ProductCustomizationDto[]) => {
      const result = reconcileCart(cart, catalog, products);
      setCart(result.cart);
      return result.removed;
    },
    [cart],
  );

  const value = useMemo(
    () => ({
      cart,
      isHydrated,
      addItem,
      removeItem,
      setItemQuantity,
      addCombo,
      removeCombo,
      setZoneId,
      clear,
      reconcile,
    }),
    [cart, isHydrated, addItem, removeItem, setItemQuantity, addCombo, removeCombo, setZoneId, clear, reconcile],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

/** El carrito compartido de la app. Falla fuera de `CartProvider` en vez de inventar uno propio. */
export function useCart(): UseCartResult {
  const value = useContext(CartContext);
  if (!value) {
    throw new Error('useCart() necesita un <CartProvider> por encima');
  }
  return value;
}
