'use client';

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import {
  createCombo,
  createCoupon,
  createPromotion,
  createReward,
  fetchMarketingSummary,
  updateCombo,
  updateCoupon,
  updatePromotion,
  updateReward,
} from './api';
import type {
  AdminComboDto,
  AdminCouponDto,
  AdminLoyaltyRewardDto,
  AdminPromotionDto,
  CreateComboInput,
  CreateCouponInput,
  CreatePromotionInput,
  CreateRewardInput,
  MarketingSummary,
  ReportPeriod,
  UpdateComboInput,
  UpdateCouponInput,
  UpdatePromotionInput,
  UpdateRewardInput,
} from './types';

/**
 * Claves de React Query del dominio de marketing. `MARKETING_SUMMARY_KEY` es
 * también el prefijo que invalidan las cuatro mutaciones de ABM de más abajo
 * — la query real de `useMarketingSummary` cuelga de ella con `period`/`date`
 * agregados, así que invalidar por este prefijo (comportamiento por defecto
 * de `invalidateQueries`, igual que `STOCK_QUERY_KEY` en `use-stock.ts`)
 * alcanza a cualquier combinación de período cacheada.
 */
export const MARKETING_SUMMARY_KEY = ['marketing-summary'] as const;
export const PROMOTIONS_KEY = ['promotions'] as const;
export const COUPONS_KEY = ['coupons'] as const;
export const REWARDS_KEY = ['rewards'] as const;
export const COMBOS_KEY = ['combos'] as const;
/** Sin mutación propia (las masas se administran en Catálogo) — sólo la usan
 *  los editores de combos/premios (Tasks 12-13) para cachear `fetchCrusts`. */
export const CRUSTS_KEY = ['crusts'] as const;

/**
 * Resumen "Cómo van" del dashboard de marketing. Wrapper liso de `useQuery`
 * — sin mutaciones, igual que pide la Task 8 — así que devuelve el resultado
 * de React Query tal cual (`data`/`isLoading`/`error`/...) para que quien lo
 * use (Task 15) decida qué leer.
 *
 * `enabled: token !== ''` (no dispara el resumen sin token): mismo gate que
 * usan las otras pantallas admin-only antes de que `SessionGate` resuelva la
 * sesión.
 *
 * `date` es un string no-opcional a propósito: la Task 15 pide la cadena del
 * día comercial pasando `''` en la primera consulta (el backend resuelve
 * `currentBusinessDate` por su cuenta cuando `date` viene ausente) y recién
 * después arma el `date` real con `reportDateFor`. Acá esa cadena vacía se
 * traduce a "sin `date`" al llamar a `fetchMarketingSummary`, cuyo parámetro
 * sí es opcional.
 */
export function useMarketingSummary(
  token: string,
  period: ReportPeriod,
  date: string,
): UseQueryResult<MarketingSummary, Error> {
  return useQuery({
    queryKey: [...MARKETING_SUMMARY_KEY, period, date],
    queryFn: () => fetchMarketingSummary(token, period, date === '' ? undefined : date),
    enabled: token !== '',
  });
}

export interface AbmMutationsResult<CreateInput, UpdateInput> {
  create(input: CreateInput): void;
  update(id: string, input: UpdateInput): void;
  isPending: boolean;
  error: Error | null;
}

/**
 * Arma el par create/update de un ABM de marketing sobre `api.ts`. Mismo
 * patrón que `useStock`: `onSettled` (no `onSuccess`) en las dos mutaciones,
 * porque una mutación fallida igual tiene que refrescar desde el servidor en
 * vez de dejar al cliente con lo que creía antes de mandarla. La diferencia
 * con `useStock` es el segundo invalidate: acá SIEMPRE se invalida también
 * `MARKETING_SUMMARY_KEY`, porque dar de alta/editar una promo, cupón,
 * premio o combo cambia lo que la pestaña "Cómo van" tiene que mostrar.
 *
 * Nota a propósito sobre lo que esto NO hace: un 409 (código de cupón
 * duplicado) u otro error de negocio cae en `error` de la mutación como
 * cualquier otro — no hay acá ningún manejo especial de status. El único
 * canal que fuerza un logout global es `reportApiAuthError` dentro de
 * `apiFetch` ante un 401, y éste código nunca lo toca.
 */
function useAbmMutations<Dto, CreateInput, UpdateInput>(
  listKey: readonly string[],
  token: string,
  create: (token: string, input: CreateInput) => Promise<Dto>,
  update: (token: string, id: string, input: UpdateInput) => Promise<Dto>,
): AbmMutationsResult<CreateInput, UpdateInput> {
  const queryClient = useQueryClient();

  const invalidateListAndSummary = () => {
    void queryClient.invalidateQueries({ queryKey: listKey });
    void queryClient.invalidateQueries({ queryKey: MARKETING_SUMMARY_KEY });
  };

  const createMutation = useMutation({
    mutationFn: (input: CreateInput) => create(token, input),
    onSettled: invalidateListAndSummary,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateInput }) => update(token, id, input),
    onSettled: invalidateListAndSummary,
  });

  return {
    create: (input: CreateInput) => createMutation.mutate(input),
    update: (id: string, input: UpdateInput) => updateMutation.mutate({ id, input }),
    isPending: createMutation.isPending || updateMutation.isPending,
    error: (createMutation.error ?? updateMutation.error) as Error | null,
  };
}

export function usePromotionMutations(
  token: string,
): AbmMutationsResult<CreatePromotionInput, UpdatePromotionInput> {
  return useAbmMutations<AdminPromotionDto, CreatePromotionInput, UpdatePromotionInput>(
    PROMOTIONS_KEY,
    token,
    createPromotion,
    updatePromotion,
  );
}

export function useCouponMutations(
  token: string,
): AbmMutationsResult<CreateCouponInput, UpdateCouponInput> {
  return useAbmMutations<AdminCouponDto, CreateCouponInput, UpdateCouponInput>(
    COUPONS_KEY,
    token,
    createCoupon,
    updateCoupon,
  );
}

export function useRewardMutations(
  token: string,
): AbmMutationsResult<CreateRewardInput, UpdateRewardInput> {
  return useAbmMutations<AdminLoyaltyRewardDto, CreateRewardInput, UpdateRewardInput>(
    REWARDS_KEY,
    token,
    createReward,
    updateReward,
  );
}

export function useComboMutations(
  token: string,
): AbmMutationsResult<CreateComboInput, UpdateComboInput> {
  return useAbmMutations<AdminComboDto, CreateComboInput, UpdateComboInput>(
    COMBOS_KEY,
    token,
    createCombo,
    updateCombo,
  );
}
