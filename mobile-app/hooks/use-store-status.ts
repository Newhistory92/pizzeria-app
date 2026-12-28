import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/api/endpoints';
import type { StoreStatusResponse } from '@/types/api';

export interface UseStoreStatusResult {
  status: StoreStatusResponse | null;
  isLoading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Carga el estado del local (Task 7: `api.storeStatus()`) para la pantalla
 * de inicio — Task 12. `open` (horario) y `acceptingOrders` (el dueño pausó
 * pedidos a mano) son independientes entre sí; esta pantalla los muestra
 * por separado, este hook sólo expone la respuesta tal cual.
 */
export function useStoreStatus(): UseStoreStatusResult {
  const [status, setStatus] = useState<StoreStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .storeStatus()
      .then((result) => {
        if (!cancelled) {
          setStatus(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudo cargar el estado del local.');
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

  return { status, isLoading, error, reload };
}
