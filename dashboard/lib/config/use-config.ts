'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { fetchBusinessHours, fetchStaffEmails, fetchStoreSettings, fetchZones } from './api';
import { fetchCategories, fetchSizes } from '../products/api';
import { CATEGORIES_KEY, SIZES_KEY } from '../products/keys';
import type { CategoryOption, SizeOption } from '../products/types';
import type { AdminZone, BusinessHoursEntry, StaffAllowedEmail, StoreSettings } from './types';

/**
 * `STORE_STATUS_KEY` no se redefine acá — vive en `lib/orders/keys.ts` y se
 * reexporta para que la pantalla de Configuración (Task 9, la tarjeta
 * "Estado ahora") y `kitchen-header.tsx` compartan EXACTAMENTE la misma
 * clave de React Query. Si cada pantalla tuviera la suya, pausar/reanudar
 * desde una no invalidaría la caché de la otra.
 */
export { STORE_STATUS_KEY } from '../orders/keys';

/**
 * Claves de React Query del dominio de Configuración del local. Cada una es
 * el prefijo que invalidan las mutaciones correspondientes (viven en los
 * componentes de las Tasks 9-13, con `useMutation` + `invalidateQueries`
 * sobre estas claves — mismo patrón que `lib/marketing/use-marketing.ts`).
 */
export const STORE_SETTINGS_KEY = ['store-settings'] as const;
export const BUSINESS_HOURS_KEY = ['business-hours'] as const;
export const ZONES_KEY = ['zones'] as const;
export const STAFF_EMAILS_KEY = ['staff-emails'] as const;

/**
 * Configuración general del local (acepta pedidos, monto mínimo, etc.).
 *
 * `refetchOnMount: 'always'` acá y en `useBusinessHours`: sus editores no
 * dejan guardar hasta que resuelva un fetch posterior al montaje, así que ese
 * fetch tiene que existir siempre — no puede depender del `staleTime` global.
 */
export function useStoreSettings(token: string): UseQueryResult<StoreSettings> {
  return useQuery({
    queryKey: STORE_SETTINGS_KEY,
    queryFn: () => fetchStoreSettings(token),
    refetchOnMount: 'always',
  });
}

/** Horarios de atención por día de la semana. */
export function useBusinessHours(token: string): UseQueryResult<BusinessHoursEntry[]> {
  return useQuery({
    queryKey: BUSINESS_HOURS_KEY,
    queryFn: () => fetchBusinessHours(token),
    refetchOnMount: 'always',
  });
}

/** Zonas de entrega (polígono, costo de envío, ETA). */
export function useZones(token: string): UseQueryResult<AdminZone[]> {
  return useQuery({
    queryKey: ZONES_KEY,
    queryFn: () => fetchZones(token),
  });
}

/** Lista blanca de emails de personal habilitados para loguearse. */
export function useStaffEmails(token: string): UseQueryResult<StaffAllowedEmail[]> {
  return useQuery({
    queryKey: STAFF_EMAILS_KEY,
    queryFn: () => fetchStaffEmails(token),
  });
}

/**
 * Categorías y tamaños del catálogo (Pestaña "Catálogo" de Configuración).
 * Mismas claves (`CATEGORIES_KEY`/`SIZES_KEY`, de `lib/products/keys.ts`)
 * que usa el editor de productos para sus selectores — crear/editar acá
 * invalida esa misma caché, así que el editor ve la categoría/tamaño nuevo
 * sin un reload manual.
 */
export function useCategories(token: string): UseQueryResult<CategoryOption[]> {
  return useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: () => fetchCategories(token),
  });
}

export function useSizes(token: string): UseQueryResult<SizeOption[]> {
  return useQuery({
    queryKey: SIZES_KEY,
    queryFn: () => fetchSizes(token),
  });
}
