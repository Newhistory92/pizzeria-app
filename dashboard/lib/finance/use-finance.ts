'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createExpense,
  deleteExpense,
  fetchFinanceReport,
  fetchFinanceSeries,
  updateExpense,
} from './api';
import type { Expense, FinanceReport, FinanceSeries, ReportPeriod } from './types';

/**
 * Clave de React Query del reporte financiero de un período y fecha
 * puntuales — parametrizada: dos pestañas (Resumen/Detalle, Tasks 10+) que
 * pidan el MISMO `period`/`date` comparten una única consulta cacheada, así
 * que cambiar de pestaña no dispara un nuevo pedido de red.
 */
export const FINANCE_REPORT_KEY = (period: ReportPeriod, date: string) =>
  ['finance-report', period, date] as const;

/** Clave de React Query de la serie diaria entre `from` y `to`. */
export const FINANCE_SERIES_KEY = (from: string, to: string) =>
  ['finance-series', from, to] as const;

/** Clave de React Query de la lista de gastos entre `from` y `to`. */
export const EXPENSES_KEY = (from: string, to: string) =>
  ['finance-expenses', from, to] as const;

export interface UseFinanceReportResult {
  report: FinanceReport | undefined;
  isLoading: boolean;
  error: Error | null;
}

/**
 * Reporte financiero de un período/fecha puntuales
 * (`GET /admin/finance/report`), cacheado por `FINANCE_REPORT_KEY(period,
 * date)`.
 */
export function useFinanceReport(
  token: string,
  period: ReportPeriod,
  date: string,
): UseFinanceReportResult {
  const query = useQuery({
    queryKey: FINANCE_REPORT_KEY(period, date),
    queryFn: () => fetchFinanceReport(token, period, date),
  });

  return {
    report: query.data,
    isLoading: query.isLoading,
    error: query.error as Error | null,
  };
}

export interface UseFinanceSeriesResult {
  series: FinanceSeries | undefined;
  isLoading: boolean;
  error: Error | null;
}

/**
 * Serie diaria entre `from` y `to` (`GET /admin/finance/series`), cacheada
 * por `FINANCE_SERIES_KEY(from, to)`.
 */
export function useFinanceSeries(
  token: string,
  from: string,
  to: string,
): UseFinanceSeriesResult {
  const query = useQuery({
    queryKey: FINANCE_SERIES_KEY(from, to),
    queryFn: () => fetchFinanceSeries(token, from, to),
  });

  return {
    series: query.data,
    isLoading: query.isLoading,
    error: query.error as Error | null,
  };
}

/** Variables de la única mutación detrás de `create`/`update`/`remove`. */
type ExpenseMutationVariables =
  | { kind: 'create'; input: Omit<Expense, 'id'> }
  | { kind: 'update'; id: string; input: Partial<Omit<Expense, 'id'>> }
  | { kind: 'remove'; id: string };

export interface UseExpenseMutationsResult {
  create(input: Omit<Expense, 'id'>): void;
  update(id: string, input: Partial<Omit<Expense, 'id'>>): void;
  remove(id: string): void;
  isPending: boolean;
  error: Error | null;
}

/**
 * Altas/ediciones/bajas de gastos (`POST`/`PATCH`/`DELETE
 * /admin/finance/expenses`).
 *
 * Sin estado optimista, igual que `useStock`: un gasto puede mover
 * `gastosCents`/`gastosPorCategoria` del reporte de una forma que depende de
 * cómo el backend reparte el período, así que no hay un cálculo local
 * confiable que adelantar.
 *
 * La invalidación corre en `onSettled` (no `onSuccess`), así que una
 * mutación fallida igual deja reporte/serie/lista de gastos con una lectura
 * fresca del servidor en vez de con una copia vieja en caché. Y es **por
 * prefijo** (`['finance-report']`, `['finance-series']`,
 * `['finance-expenses']`, sin período/fecha/rango): un gasto creado,
 * editado o borrado puede tener una `date` que cae en un período DISTINTO al
 * que el usuario tiene abierto en este momento (por ejemplo, editar un gasto
 * de enero mientras se mira el reporte del mes en curso) — invalidar sólo la
 * clave exacta del período visible dejaría viejas las entradas de caché de
 * cualquier otro período que ese gasto haya tocado. `invalidateQueries` de
 * TanStack Query v5 matchea por prefijo por defecto, así que pasar sólo
 * `['finance-report']` invalida cualquier `FINANCE_REPORT_KEY(*, *)` que
 * haya en caché.
 */
export function useExpenseMutations(token: string): UseExpenseMutationsResult {
  const queryClient = useQueryClient();

  const mutation = useMutation<Expense | undefined, Error, ExpenseMutationVariables>({
    mutationFn: async (variables: ExpenseMutationVariables) => {
      if (variables.kind === 'create') {
        return createExpense(token, variables.input);
      }
      if (variables.kind === 'update') {
        return updateExpense(token, variables.id, variables.input);
      }
      await deleteExpense(token, variables.id);
      return undefined;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['finance-report'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-series'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-expenses'] });
    },
  });

  return {
    create: (input) => mutation.mutate({ kind: 'create', input }),
    update: (id, input) => mutation.mutate({ kind: 'update', id, input }),
    remove: (id) => mutation.mutate({ kind: 'remove', id }),
    isPending: mutation.isPending,
    error: mutation.error as Error | null,
  };
}
