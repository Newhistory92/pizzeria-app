import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { findItemProblem, type ItemProblemReason } from '@/lib/cart/validate';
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
  reason: ItemProblemReason | 'combo';
}

const STORAGE_KEY = 'pizzeria-app/cart';
const LAST_ORDER_STORAGE_KEY = 'pizzeria-app/last-order';

export function emptyCart(): Cart {
  return { items: [], comboIds: [], zoneId: null };
}

/**
 * Reconciliación (Review Focus 4 del plan): un carrito persistido puede
 * referenciar, por id, un producto, tamaño, masa, extra o combo que ya no
 * existe en el catálogo vigente (el dueño lo dio de baja o cambió el menú).
 * Esta función saca del carrito cualquier línea inválida y devuelve qué se
 * sacó, en vez de dejar que el motor de precio (Tasks 8-9) explote con un
 * `throw` al tratar de recalcular el carrito.
 *
 * Un producto tiene que figurar además en `catalog.categories`: que su
 * detalle haya respondido no prueba que siga a la venta.
 *
 * Un ingrediente quitado que ya no se puede quitar también saca la línea, en
 * vez de descartar en silencio el pedido de sacarlo: el servidor la
 * rechazaría, y el cliente pudo haberlo pedido por una alergia.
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

  const listedIds = new Set(catalog.categories.flatMap((category) => category.products.map((product) => product.id)));
  const listedProducts = products.filter((product) => listedIds.has(product.id));
  const items = cart.items.filter((item) => {
    const problem = findItemProblem(item, listedProducts);
    if (problem) {
      removed.push({ label: problem.id, reason: problem.reason });
      return false;
    }
    return true;
  });

  return { cart: { items, comboIds, zoneId: cart.zoneId }, removed };
}

/** Unidades en el carrito: la cantidad de cada línea más cada combo. */
export function countCartUnits(cart: Cart): number {
  return cart.items.reduce((sum, item) => sum + item.quantity, 0) + cart.comboIds.length;
}

/** Lo último que se agregó desde el menú, para confirmarlo en pantalla. No se persiste. */
export interface LastAdded {
  /** Crece con cada alta: distingue agregar dos veces lo mismo. */
  seq: number;
  name: string;
}

export interface UseCartResult {
  cart: Cart;
  lastAdded: LastAdded | null;
  clearLastAdded: () => void;
  /** `false` hasta que termina de leer el almacenamiento local al abrir. */
  isHydrated: boolean;
  /** Con `name` (el producto, como lo ve el cliente) además queda en `lastAdded`. */
  addItem: (item: CartItem, name?: string) => void;
  removeItem: (index: number) => void;
  setItemQuantity: (index: number, quantity: number) => void;
  addCombo: (comboId: string, name?: string) => void;
  /** Saca una sola ocurrencia de ese id (una unidad del combo), no todas. */
  removeCombo: (comboId: string) => void;
  setZoneId: (zoneId: string | null) => void;
  clear: () => void;
  /** Aplica `reconcileCart` y reemplaza el carrito por el resultado. */
  reconcile: (catalog: PublicCatalogDto, products: ProductCustomizationDto[]) => RemovedEntry[];
  /**
   * Guarda el carrito actual como "último pedido" (recuperable con
   * `restoreLastOrder`) y lo vacía — Task 14 la llama al crear el pedido.
   */
  checkout: () => void;
  /**
   * Devuelve al carrito el último pedido guardado por `checkout`. `false` si
   * no había nada guardado (y en ese caso no toca el carrito). Task 15 la usa
   * para recuperar el pedido si expiró o lo rechazaron.
   */
  restoreLastOrder: () => boolean;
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
  const [lastAdded, setLastAdded] = useState<LastAdded | null>(null);
  const [lastOrder, setLastOrder] = useState<Cart | null>(null);
  const lastSeq = useRef(0);

  const announce = useCallback((name: string | undefined) => {
    if (name !== undefined) {
      lastSeq.current += 1;
      setLastAdded({ seq: lastSeq.current, name });
    }
  }, []);
  const clearLastAdded = useCallback(() => setLastAdded(null), []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      let restored: Cart | null = null;
      let restoredLastOrder: Cart | null = null;
      try {
        const [raw, rawLastOrder] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(LAST_ORDER_STORAGE_KEY),
        ]);
        if (raw) {
          restored = JSON.parse(raw) as Cart;
        }
        if (rawLastOrder) {
          restoredLastOrder = JSON.parse(rawLastOrder) as Cart;
        }
      } catch {
        // Almacenamiento corrupto o inaccesible: seguimos con el carrito vacío.
        restored = null;
        restoredLastOrder = null;
      }

      if (!cancelled) {
        if (restored) {
          const restoredCart = restored;
          setCart((current) => mergeHydratedCart(restoredCart, current));
        }
        if (restoredLastOrder) {
          setLastOrder(restoredLastOrder);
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

  useEffect(() => {
    if (!isHydrated) {
      // Mismo motivo que el efecto de arriba: no pisar lo guardado antes de
      // terminar de leerlo.
      return;
    }
    if (lastOrder === null) {
      // `restoreLastOrder` lo consume (ver su comentario) — reflejamos eso
      // también en el almacenamiento, si no, reabrir la app lo volvería a
      // traer aunque ya se haya devuelto al carrito.
      AsyncStorage.removeItem(LAST_ORDER_STORAGE_KEY).catch(() => {});
      return;
    }
    AsyncStorage.setItem(LAST_ORDER_STORAGE_KEY, JSON.stringify(lastOrder)).catch(() => {});
  }, [lastOrder, isHydrated]);

  const addItem = useCallback(
    (item: CartItem, name?: string) => {
      setCart((prev) => ({ ...prev, items: [...prev.items, item] }));
      announce(name);
    },
    [announce],
  );

  const removeItem = useCallback((index: number) => {
    setCart((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  }, []);

  const setItemQuantity = useCallback((index: number, quantity: number) => {
    setCart((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, quantity } : item)),
    }));
  }, []);

  const addCombo = useCallback(
    (comboId: string, name?: string) => {
      setCart((prev) => ({ ...prev, comboIds: [...prev.comboIds, comboId] }));
      announce(name);
    },
    [announce],
  );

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

  const checkout = useCallback(() => {
    setLastOrder(cart);
    setCart(emptyCart());
  }, [cart]);

  /**
   * Síncrona a propósito (ver `UseCartResult`): `lastOrder` ya está en
   * estado de React, hidratado de antemano, así que no hace falta esperar
   * ninguna lectura async para devolver el resultado.
   *
   * Consume `lastOrder` al restaurarlo (lo deja en `null`, lo que también
   * borra `pizzeria-app/last-order` — ver el efecto de persistencia de
   * arriba): una vez que su contenido volvió al carrito, dejarlo además en
   * "último pedido" sería mostrar como recuperable algo que ya se está
   * editando de nuevo.
   */
  const restoreLastOrder = useCallback((): boolean => {
    if (lastOrder === null) {
      return false;
    }
    setCart(lastOrder);
    setLastOrder(null);
    return true;
  }, [lastOrder]);

  const value = useMemo(
    () => ({
      cart,
      lastAdded,
      clearLastAdded,
      isHydrated,
      addItem,
      removeItem,
      setItemQuantity,
      addCombo,
      removeCombo,
      setZoneId,
      clear,
      reconcile,
      checkout,
      restoreLastOrder,
    }),
    [
      cart,
      lastAdded,
      clearLastAdded,
      isHydrated,
      addItem,
      removeItem,
      setItemQuantity,
      addCombo,
      removeCombo,
      setZoneId,
      clear,
      reconcile,
      checkout,
      restoreLastOrder,
    ],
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
