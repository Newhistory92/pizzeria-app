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

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const load = useCallback(async () => {
    if (!isHydrated || !user) {
      if (mountedRef.current) {
        setIsLoading(false);
      }
      return;
    }

    if (mountedRef.current) {
      setIsLoading(true);
      setError(null);
    }
    try {
      const result = await api.myOrders();
      if (mountedRef.current) {
        setOrders(result);
      }
    } catch {
      if (mountedRef.current) {
        setError('No pudimos cargar tus pedidos.');
      }
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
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
