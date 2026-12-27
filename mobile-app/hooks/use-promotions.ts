import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/api/endpoints';
import type { ActivePromotionDto } from '@/types/api';

export interface UsePromotionsResult {
  promotions: ActivePromotionDto[];
  isLoading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Carga las promociones vigentes (Task 7: `api.activePromotions()`) para la
 * pantalla de inicio — Task 12. Se muestran tal cual llegan, como avisos de
 * texto con su nombre: `ActivePromotionDto` no tiene campo de imagen, así
 * que no hay foto que mostrar.
 */
export function usePromotions(): UsePromotionsResult {
  const [promotions, setPromotions] = useState<ActivePromotionDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .activePromotions()
      .then((result) => {
        if (!cancelled) {
          setPromotions(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudieron cargar las promociones.');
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

  return { promotions, isLoading, error, reload };
}
