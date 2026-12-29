import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/api/endpoints';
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
 * Mismo patrón que `useStoreStatus`/`usePromotions`: carga, error con
 * reintento manual (`reload`), sin filtrar por sesión — igual que
 * `useOrder` (Task 6), que tampoco gatea su pedido contra `useSession`; si
 * no hay sesión, `apiFetch` ya dispara el `signOut` global ante el 401.
 */
export interface UseMyOrdersResult {
  orders: OrderDto[];
  isLoading: boolean;
  error: string | null;
  reload: () => void;
}

export function useMyOrders(): UseMyOrdersResult {
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .myOrders()
      .then((result) => {
        if (!cancelled) {
          setOrders(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No pudimos cargar tus pedidos.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  return { orders, isLoading, error, reload };
}
