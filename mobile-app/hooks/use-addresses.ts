import { useCallback, useEffect, useState } from 'react';

import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { AddressDto } from '@/types/api';

/**
 * Resultado de guardar una dirección nueva (Task 8). Nunca lanza: mismo
 * criterio que `useZones().locateZone` — cada desenlace es un valor que la
 * pantalla puede mostrar sin envolver la llamada en `try/catch`.
 */
export type CreateAddressResult =
  | { status: 'created'; address: AddressDto }
  | { status: 'outOfArea' }
  | { status: 'error'; message: string };

export interface CreateAddressBody {
  label: string;
  lat: number;
  lng: number;
  formattedAddress: string;
  referenceNote?: string;
}

export interface UseAddressesResult {
  addresses: AddressDto[];
  isLoading: boolean;
  error: string | null;
  reload: () => void;
  create: (body: CreateAddressBody) => Promise<CreateAddressResult>;
}

/**
 * Carga las direcciones guardadas del cliente (`GET /addresses`, Task 1) y
 * expone `create` para guardar una nueva (`POST /addresses`). La ubicación
 * del GPS para posicionar el pin NO vive acá — es un solo consumidor
 * (`app/(customer)/address.tsx`), así que sigue el patrón de
 * `expo-location` directo en la pantalla, igual que hace `use-zones.ts`.
 */
export function useAddresses(): UseAddressesResult {
  const [addresses, setAddresses] = useState<AddressDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .addresses()
      .then((result) => {
        if (!cancelled) {
          setAddresses(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudieron cargar tus direcciones guardadas.');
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

  const create = useCallback(async (body: CreateAddressBody): Promise<CreateAddressResult> => {
    try {
      // Minor de la revisión final: `.trim()` antes de mandar — un apodo o
      // una referencia de "sólo espacios" no tiene que confundirse con una
      // referencia real, y acá es gratis evitarlo (el backend ya exige
      // string no vacío, pero espacios solos pasan esa validación).
      const trimmedReferenceNote = body.referenceNote?.trim();
      const address = await api.createAddress({
        ...body,
        label: body.label.trim(),
        referenceNote: trimmedReferenceNote ? trimmedReferenceNote : undefined,
      });
      return { status: 'created', address };
    } catch (cause) {
      // El backend resuelve la zona de entrega a partir de lat/lng y
      // responde 400 cuando el punto no cae en ninguna — igual que
      // `useZones` distingue el 404 de `resolveZone`.
      if (cause instanceof ApiError && cause.status === 400) {
        return { status: 'outOfArea' };
      }
      const message = cause instanceof Error ? cause.message : 'No se pudo guardar la dirección.';
      return { status: 'error', message };
    }
  }, []);

  return { addresses, isLoading, error, reload, create };
}
