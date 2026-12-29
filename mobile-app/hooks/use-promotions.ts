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
 * Carga las promociones vigentes (`api.activePromotions()`). Usado tanto por
 * la pantalla de inicio (aviso de texto con el nombre) como por
 * `PromoBannerCarousel` en la pantalla de elegir zona (banner con foto,
 * `imageUrl`/`imageThumbUrl` — `null` en una promoción sin foto cargada).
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
