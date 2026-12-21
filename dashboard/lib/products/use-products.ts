'use client';

import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchProducts, setProductAvailability } from './api';
import type { ProductListItem } from './types';

/** Clave de React Query para la lista de productos del dashboard. */
export const PRODUCTS_QUERY_KEY = ['products'] as const;

export interface UseProductsResult {
  products: ProductListItem[];
  isLoading: boolean;
  error: Error | null;
  /** ids con un cambio de disponibilidad en vuelo. */
  pendingIds: ReadonlySet<string>;
  /** id -> mensaje, del último fallo de ese producto. */
  toggleErrors: ReadonlyMap<string, string>;
  toggleAvailability(id: string, active: boolean): void;
}

/**
 * Hook de la pantalla de Productos: la lista viene de React Query
 * (`PRODUCTS_QUERY_KEY`) y el interruptor "disponible para la venta" de cada
 * tarjeta se maneja con una única mutación optimista compartida por toda la
 * lista.
 *
 * El estado "en vuelo" y el último error van **por id**, nunca como un
 * booleano/string único: mismo principio que `PendingMoveMap` en
 * `lib/orders/use-order-drag.ts`. Tocar el producto A y, antes de que esa
 * request resuelva, tocar el producto B distinto, tiene que dejar a los dos
 * con su propia entrada — que A falle (o termine) no puede pisar el
 * `pendingIds`/`toggleErrors` de B, ni viceversa. Por eso `onMutate` recibe
 * el `id` como parte de las variables de la mutación (en vez de depender de
 * una única mutación "actual") y cada callback sólo toca la entrada de ESE
 * id en los mapas/sets de React state.
 *
 * El optimismo queda acotado al campo `active`. Importante: ante un error,
 * NO se restaura un snapshot de toda la lista tomado en `onMutate` — con dos
 * mutaciones en vuelo a la vez, restaurar la lista entera de A podría pisar
 * un cambio (optimista o ya confirmado) que B hizo mientras tanto. En vez de
 * eso, cada mutación sólo recuerda el valor previo del PROPIO producto y, si
 * falla, revierte sólo ese campo de ese id — nunca toca la fila de ningún
 * otro producto, esté o no en vuelo.
 */
export function useProducts(token: string): UseProductsResult {
  const queryClient = useQueryClient();
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [toggleErrors, setToggleErrors] = useState<ReadonlyMap<string, string>>(() => new Map());

  const query = useQuery({
    queryKey: PRODUCTS_QUERY_KEY,
    queryFn: () => fetchProducts(token),
  });

  const mutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      setProductAvailability(token, id, active),
    onMutate: async ({ id, active }) => {
      await queryClient.cancelQueries({ queryKey: PRODUCTS_QUERY_KEY });

      // Sólo el valor previo DE ESTE producto — no un snapshot de toda la
      // lista, que un `onError` tardío podría usar para pisar lo que otra
      // mutación concurrente le haya hecho mientras tanto a otra fila.
      const current = queryClient.getQueryData<ProductListItem[]>(PRODUCTS_QUERY_KEY);
      const previousActive = current?.find((product) => product.id === id)?.active;

      queryClient.setQueryData<ProductListItem[]>(PRODUCTS_QUERY_KEY, (list) =>
        (list ?? []).map((product) => (product.id === id ? { ...product, active } : product)),
      );

      setPendingIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      // Un nuevo intento sobre el mismo producto reemplaza cualquier error
      // viejo que tuviera a la vista — todavía no sabemos si este va a
      // fallar también.
      setToggleErrors((prev) => {
        if (!prev.has(id)) {
          return prev;
        }
        const next = new Map(prev);
        next.delete(id);
        return next;
      });

      return { previousActive };
    },
    onError: (error, { id }, context) => {
      if (context && context.previousActive !== undefined) {
        const revertTo = context.previousActive;
        queryClient.setQueryData<ProductListItem[]>(PRODUCTS_QUERY_KEY, (list) =>
          (list ?? []).map((product) =>
            product.id === id ? { ...product, active: revertTo } : product,
          ),
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      setToggleErrors((prev) => {
        const next = new Map(prev);
        next.set(id, message);
        return next;
      });
    },
    // Revisión Task 5 (Important 2): `cancelQueries` en `onMutate` sólo
    // cancela los fetches que YA estaban en vuelo en ese instante — no
    // bloquea un refetch que arranque DESPUÉS (refocus de ventana,
    // reconexión, un `invalidateQueries` de otra parte de la app) mientras
    // este toggle sigue pendiente. Si ese refetch resuelve antes que el
    // PATCH, pisa la lista cacheada entera con el estado pre-mutación del
    // servidor — incluido el campo `active` que este toggle ya había
    // confirmado. Por eso, al confirmar éxito, se vuelve a aplicar acá el
    // `active` que el PATCH efectivamente confirmó sobre el estado de
    // caché que exista EN ESE MOMENTO (no sobre un snapshot viejo): si nada
    // pisó la lista mientras tanto esto es un no-op (ya estaba en ese
    // valor por el optimismo de `onMutate`), y si algo sí la pisó, la
    // vuelve a corregir.
    // Revisión Task 5 (Important 2): `cancelQueries` en `onMutate` sólo
    // cancela los fetches que YA estaban en vuelo en ese instante — no
    // bloquea un refetch que arranque DESPUÉS (refocus de ventana,
    // reconexión, un `invalidateQueries` de otra parte de la app) mientras
    // este toggle sigue pendiente. Si ese refetch resuelve antes que el
    // PATCH, pisa la lista cacheada entera con el estado pre-mutación del
    // servidor — incluido el campo `active` que este toggle ya había
    // confirmado. Por eso, al confirmar éxito, se vuelve a aplicar acá el
    // `active` que el PATCH efectivamente confirmó sobre el estado de
    // caché que exista EN ESE MOMENTO (no sobre un snapshot viejo): si nada
    // pisó la lista mientras tanto esto es un no-op (ya estaba en ese
    // valor por el optimismo de `onMutate`), y si algo sí la pisó, la
    // vuelve a corregir.
    onSuccess: (_data, { id, active }) => {
      queryClient.setQueryData<ProductListItem[]>(PRODUCTS_QUERY_KEY, (list) =>
        (list ?? []).map((product) => (product.id === id ? { ...product, active } : product)),
      );
    },
    onSettled: (_data, _error, { id }) => {
      setPendingIds((prev) => {
        if (!prev.has(id)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
  });

  const toggleAvailability = useCallback(
    (id: string, active: boolean) => {
      // Revisión Task 5 (Important 1): sin este guard, un segundo llamado
      // para el MISMO id mientras el primero sigue en vuelo (doble click,
      // llamado repetido) dispara una segunda mutación cuyo `onMutate` lee
      // `previousActive` del caché DESPUÉS de que el parche optimista del
      // primero ya aterrizó — captura el valor post-parche del primero, no
      // el original real. Si el primero falla después, su `onError`
      // revierte con el valor que capturó ANTES de su propio parche,
      // pisando el valor todavía en vuelo del segundo. Mismo principio que
      // `use-order-drag.ts` (`sharedAction.isPending(orderId)` antes de
      // disparar una acción nueva): mientras este id siga en `pendingIds`,
      // un nuevo toggle sobre ESE id se descarta sin más.
      if (pendingIds.has(id)) {
        return;
      }
      mutation.mutate({ id, active });
    },
    [mutation, pendingIds],
  );

  return {
    products: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error as Error | null,
    pendingIds,
    toggleErrors,
    toggleAvailability,
  };
}
