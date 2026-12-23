'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchStockIngredients, registerMovement } from './api';
import type { MovementType, StockIngredient } from './types';

/** Clave de React Query para la lista de insumos de la pantalla de Stock. */
export const STOCK_QUERY_KEY = ['stock-ingredients'] as const;

/**
 * Clave de React Query del historial de movimientos de UN insumo puntual —
 * exportada para que la pantalla de detalle (Tasks 7+) la use al pedir
 * `fetchMovements(token, { ingredientId })`, y así quede garantizado que
 * invalida exactamente lo que esa pantalla lee.
 */
export function stockMovementsQueryKey(ingredientId: string) {
  return ['stock-movements', ingredientId] as const;
}

export interface RegisterMovementInput {
  ingredientId: string;
  type: MovementType;
  quantity: number;
  reason?: string;
  unitCostCents?: number;
}

export interface UseStockResult {
  ingredients: StockIngredient[];
  isLoading: boolean;
  error: Error | null;
  registerMovement(input: RegisterMovementInput): void;
  isRegisteringMovement: boolean;
  movementError: Error | null;
}

/**
 * Hook de la pantalla de Stock: la lista de insumos viene de React Query
 * (`STOCK_QUERY_KEY`) y cargar un movimiento manual (compra/desperdicio/
 * ajuste) es una mutación aparte.
 *
 * Sin estado optimista (a diferencia de `useProducts`): un movimiento cambia
 * `stockQuantity`/`belowMinimum` de la fila tocada de una forma que depende
 * del tipo de movimiento y del stock actual en el servidor — no hay un
 * cálculo local confiable que adelantar. Por eso `onSettled` (no
 * `onSuccess`) invalida tanto la lista de insumos como el historial del
 * insumo tocado: corre tanto si el movimiento tuvo éxito como si falló,
 * así una mutación fallida igual deja la lista (y ese historial) con una
 * lectura fresca del servidor en vez de con lo que este cliente creía antes
 * de mandarla.
 */
export function useStock(token: string, includeArchived: boolean): UseStockResult {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: STOCK_QUERY_KEY,
    queryFn: () => fetchStockIngredients(token, includeArchived),
  });

  const mutation = useMutation({
    mutationFn: (input: RegisterMovementInput) => registerMovement(token, input),
    onSettled: (_data, _error, variables) => {
      void queryClient.invalidateQueries({ queryKey: STOCK_QUERY_KEY });
      void queryClient.invalidateQueries({
        queryKey: stockMovementsQueryKey(variables.ingredientId),
      });
    },
  });

  return {
    ingredients: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error as Error | null,
    registerMovement: mutation.mutate,
    isRegisteringMovement: mutation.isPending,
    movementError: mutation.error as Error | null,
  };
}
