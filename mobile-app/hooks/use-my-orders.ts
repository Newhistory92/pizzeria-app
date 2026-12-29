import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { api } from '@/lib/api/endpoints';
import { useSession } from '@/store/session';
import type { OrderDto } from '@/types/api';

/**
 * Task 10 de la rebanada 3 (seguimiento), §7.7 del spec: el historial
 * completo de pedidos del cliente logueado, para la pantalla "Mis pedidos"
 * (`app/(customer)/orders/index.tsx`). A diferencia de `useActiveOrder`
 * (Task 9), este hook no filtra ni elige uno solo — expone todos los que
 * devuelve `api.myOrders()`, en el orden que ya da el backend (`GET
 * /orders/mine`, más nuevo primero — ver el comentario de `myOrders` en
 * `lib/api/endpoints.ts`), sin reordenarlos acá.
 *
 * Hallazgo Important 1 de la revisión final: el efecto original sólo
 * dependía de `reloadToken` (sólo cambiaba con el botón "Reintentar"), así
 * que "Mis pedidos" pedía una sola vez al montar y nunca más — el `Stack` de
 * expo-router no desmonta pantallas (`unmountOnBlur: false`), así que un
 * pedido que cambió de estado mientras el cliente estaba en otra pantalla no
 * se reflejaba acá hasta reabrir la app. Ahora se recarga también al volver
 * el foco (`useFocusEffect`) y al volver la app al frente (`AppState`, mismo
 * patrón que `hooks/use-order.ts`).
 *
 * Hallazgo Important 4 de la revisión final: antes este hook pedía
 * `api.myOrders()` sin mirar la sesión — a diferencia de `useOrder` (Task 6),
 * que sí la necesita para el canal en vivo. Como `apiFetch` dispara el
 * `signOut` global ante CUALQUIER 401, un cliente sin sesión que entrara acá
 * (p. ej. tocando "Mis pedidos" después de que la sesión venciera) disparaba
 * esa llamada igual, sin ninguna salida — la pantalla sólo mostraba
 * "Reintentar", que iba a fallar siempre de la misma manera. Ahora se gatea
 * igual que `useActiveOrder` (Task 9): sin `isHydrated && user`, no se pide
 * nada — `useRedirectOnSignOut()`, ya enganchado en la pantalla, es quien se
 * encarga de mandar al login.
 *
 * Minors 4, 5 y 6 de la re-revisión del fix wave (todos en el mismo `load`,
 * ver sus comentarios puntuales más abajo): el refetch de foco/`AppState`
 * agregado arriba no distinguía la carga inicial de un refetch de fondo
 * (tapaba una lista ya buena con el spinner, o con un error, en cada
 * refoco), podía resolver a "cargado y vacío" durante la ventana en la que
 * la sesión todavía no se resolvió, y no descartaba una respuesta vieja que
 * resuelve después que una más nueva cuando dos llamadas quedan encimadas.
 */
export interface UseMyOrdersResult {
  orders: OrderDto[];
  isLoading: boolean;
  error: string | null;
  reload: () => void;
}

export function useMyOrders(): UseMyOrdersResult {
  const { user, isHydrated } = useSession();
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  // Espejo de `orders` legible sin disparar un re-render — `load` (abajo) lo
  // necesita para decidir si una corrida es la carga inicial o un refetch de
  // fondo (Minor 4 de la re-revisión), pero no puede depender de `orders` en
  // su propio arreglo de dependencias: eso recrearía `load` (y con él, el
  // listener de `AppState`) en cada actualización de la lista.
  const ordersRef = useRef<OrderDto[]>([]);
  // Mismo propósito que en `hooks/use-active-order.ts` (Minor 6 de la
  // re-revisión): token creciente para descartar una respuesta vieja que
  // resuelve después que una más nueva (foco y `AppState` pueden disparar
  // `load()` dos veces encimadas).
  const latestRequestIdRef = useRef(0);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const load = useCallback(async () => {
    const requestId = ++latestRequestIdRef.current;

    if (!isHydrated || !user) {
      // Minor 5 de la re-revisión: antes esta rama resolvía a "cargado y
      // vacío" (`setIsLoading(false)` sin tocar `orders`) — con la sesión
      // todavía sin hidratar, o ya hidratada pero sin usuario, eso hacía que
      // la pantalla mostrara el estado vacío ("Todavía no hiciste ningún
      // pedido.") un instante antes de que `useRedirectOnSignOut` alcanzara
      // a mandar al cliente al login. Ahora esta rama no toca ningún estado:
      // se queda "cargando" (el valor inicial) hasta que la sesión esté
      // resuelta, sin pasar nunca por un "vacío" que no es real.
      return;
    }

    // Minor 4 de la re-revisión: sólo la carga inicial (todavía sin datos)
    // tapa la lista con el spinner, y sólo ella deja que un error reemplace
    // la lista — un refetch de fondo (foco/`AppState`, con la lista ya
    // buena) actualiza en silencio si sale bien, y si sale mal se queda con
    // los datos viejos-pero-válidos en vez de taparlos con un spinner o un
    // error.
    const isBackgroundRefresh = ordersRef.current.length > 0;

    if (mountedRef.current && !isBackgroundRefresh) {
      setIsLoading(true);
      setError(null);
    }

    try {
      const result = await api.myOrders();
      if (!mountedRef.current || requestId !== latestRequestIdRef.current) {
        return;
      }
      setOrders(result);
      setError(null);
      setIsLoading(false);
    } catch {
      if (!mountedRef.current || requestId !== latestRequestIdRef.current) {
        return;
      }
      if (isBackgroundRefresh) {
        return;
      }
      setError('No pudimos cargar tus pedidos.');
      setIsLoading(false);
    }
  }, [user, isHydrated]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void load();
      }
    });
    return () => subscription.remove();
  }, [load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { orders, isLoading, error, reload };
}
