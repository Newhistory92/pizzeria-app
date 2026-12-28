import { useCallback, useEffect, useState } from 'react';
import * as Location from 'expo-location';

import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { PublicZoneDto, ResolveZoneResponse } from '@/types/api';

/**
 * Resultado de pedir la ubicación del usuario para preseleccionar su zona —
 * Task 11. Nunca lanza: cada desenlace (denegado, fuera de cobertura, error
 * de red) es un valor que la pantalla puede mostrar sin bloquear la
 * selección manual, que sigue disponible en todos los casos.
 */
export type LocateZoneResult =
  | { status: 'resolved'; zone: ResolveZoneResponse }
  | { status: 'denied' }
  | { status: 'outOfCoverage' }
  | { status: 'error' };

export interface UseZonesResult {
  zones: PublicZoneDto[];
  isLoading: boolean;
  error: string | null;
  reload: () => void;
  /** `true` mientras se pide permiso, se lee el GPS o se resuelve la zona. */
  isLocating: boolean;
  /**
   * Pide el permiso de ubicación foreground — recién acá, nunca antes — y,
   * si se concede, resuelve la zona por GPS nativo (`expo-location`, sin
   * Google Maps ni ningún SDK de Google).
   */
  locateZone: () => Promise<LocateZoneResult>;
}

/**
 * Carga las zonas de entrega públicas (Task 7: `api.zones()`) y expone
 * `locateZone` para resolver la zona del usuario por GPS bajo demanda.
 */
export function useZones(): UseZonesResult {
  const [zones, setZones] = useState<PublicZoneDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .zones()
      .then((result) => {
        if (!cancelled) {
          setZones(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudieron cargar las zonas de entrega.');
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

  const locateZone = useCallback(async (): Promise<LocateZoneResult> => {
    setIsLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        return { status: 'denied' };
      }

      const position = await Location.getCurrentPositionAsync();
      const zone = await api.resolveZone(position.coords.latitude, position.coords.longitude);
      return { status: 'resolved', zone };
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        return { status: 'outOfCoverage' };
      }
      return { status: 'error' };
    } finally {
      setIsLocating(false);
    }
  }, []);

  return { zones, isLoading, error, reload, isLocating, locateZone };
}
