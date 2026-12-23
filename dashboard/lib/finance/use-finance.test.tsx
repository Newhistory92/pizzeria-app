import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { fetchExpenses } from './api';
import {
  EXPENSES_KEY,
  FINANCE_REPORT_KEY,
  useExpenseMutations,
  useFinanceReport,
  useFinanceSeries,
} from './use-finance';
import type { Expense, FinanceReport, FinanceSeries } from './types';

// Mismo motivo que `api.test.ts`: `apiFetch` necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function buildSalesLine(overrides: Partial<FinanceReport['ventas']> = {}) {
  return {
    subtotalCents: 100000,
    deliveryFeeCents: 5000,
    discountTotalCents: 1000,
    totalCents: 104000,
    pedidos: 10,
    ...overrides,
  };
}

function buildReportPeriod(
  overrides: Partial<FinanceReport> = {},
): FinanceReport['previous'] {
  return {
    period: { kind: 'monthly', from: '2026-01-01', to: '2026-01-31' },
    ventas: buildSalesLine(),
    comisionCents: 2000,
    comisionSinDato: 0,
    reembolsosCents: 0,
    costoInsumosCents: 30000,
    costoInsumosSinDato: 0,
    pedidosSinConsumo: 0,
    mermaCents: 0,
    gastosCents: 10000,
    gastosPorCategoria: [{ category: 'alquiler', amountCents: 10000 }],
    descuentosPorCausa: [],
    comprasCents: 5000,
    margenCents: 62000,
    ...overrides,
  };
}

function buildReport(): FinanceReport {
  return {
    ...buildReportPeriod(),
    previous: buildReportPeriod({
      period: { kind: 'monthly', from: '2025-12-01', to: '2025-12-31' },
    }),
  };
}

function buildSeries(): FinanceSeries {
  return {
    days: [
      {
        date: '2026-01-15',
        ventasCents: 100000,
        costosCents: 40000,
        margenCents: 60000,
        tieneGastos: true,
      },
    ],
    currentBusinessDate: '2026-01-15',
  };
}

function buildExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'expense-1',
    category: 'alquiler',
    amountCents: 50000,
    description: 'Alquiler de enero',
    date: '2026-01-05',
    ...overrides,
  };
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
}

function wrapperFor(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('useFinanceReport', () => {
  it('cachea por período y fecha: cambiar de pestaña no vuelve a pedir', async () => {
    let getCalls = 0;
    server.use(
      http.get('*/admin/finance/report', () => {
        getCalls += 1;
        return HttpResponse.json(buildReport());
      }),
    );

    const queryClient = makeClient();
    const wrapper = wrapperFor(queryClient);

    // Dos "pestañas" (Resumen/Detalle) pidiendo el mismo período y fecha,
    // montadas al mismo tiempo bajo el mismo QueryClient.
    const tab1 = renderHook(() => useFinanceReport(TOKEN, 'monthly', '2026-01-15'), {
      wrapper,
    });
    const tab2 = renderHook(() => useFinanceReport(TOKEN, 'monthly', '2026-01-15'), {
      wrapper,
    });

    await waitFor(() => expect(tab1.result.current.isLoading).toBe(false));
    await waitFor(() => expect(tab2.result.current.isLoading).toBe(false));

    expect(tab1.result.current.report).toEqual(buildReport());
    expect(tab2.result.current.report).toEqual(buildReport());
    expect(getCalls).toBe(1);
  });

  it('expone isLoading y error', async () => {
    server.use(
      http.get('*/admin/finance/report', () =>
        HttpResponse.json({ message: 'boom' }, { status: 500 }),
      ),
    );

    const queryClient = makeClient();
    const { result } = renderHook(() => useFinanceReport(TOKEN, 'daily', '2026-01-15'), {
      wrapper: wrapperFor(queryClient),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error?.message).toBe('boom');
    expect(result.current.report).toBeUndefined();
  });
});

describe('useExpenseMutations', () => {
  function seedObservedQueries(queryClient: QueryClient, token: string) {
    const wrapper = wrapperFor(queryClient);
    const report = renderHook(
      () => useFinanceReport(token, 'monthly', '2026-01-15'),
      { wrapper },
    );
    const series = renderHook(
      () => useFinanceSeries(token, '2026-01-01', '2026-01-31'),
      { wrapper },
    );
    const expenses = renderHook(
      () =>
        useQuery({
          queryKey: EXPENSES_KEY('2026-01-01', '2026-01-31'),
          queryFn: () => fetchExpenses(token, { from: '2026-01-01', to: '2026-01-31' }),
        }),
      { wrapper },
    );
    return { report, series, expenses };
  }

  it('crear un gasto invalida reporte, serie y lista de gastos', async () => {
    let reportCalls = 0;
    let seriesCalls = 0;
    let expensesCalls = 0;
    server.use(
      http.get('*/admin/finance/report', () => {
        reportCalls += 1;
        return HttpResponse.json(buildReport());
      }),
      http.get('*/admin/finance/series', () => {
        seriesCalls += 1;
        return HttpResponse.json(buildSeries());
      }),
      http.get('*/admin/finance/expenses', () => {
        expensesCalls += 1;
        return HttpResponse.json([buildExpense()]);
      }),
      http.post('*/admin/finance/expenses', () => HttpResponse.json(buildExpense())),
    );

    const queryClient = makeClient();
    const { report, series, expenses } = seedObservedQueries(queryClient, TOKEN);

    await waitFor(() => expect(report.result.current.isLoading).toBe(false));
    await waitFor(() => expect(series.result.current.isLoading).toBe(false));
    await waitFor(() => expect(expenses.result.current.isLoading).toBe(false));

    expect(reportCalls).toBe(1);
    expect(seriesCalls).toBe(1);
    expect(expensesCalls).toBe(1);

    const mutations = renderHook(() => useExpenseMutations(TOKEN), {
      wrapper: wrapperFor(queryClient),
    });

    act(() => {
      mutations.result.current.create({
        category: 'alquiler',
        amountCents: 10000,
        description: 'otro gasto',
        date: '2026-01-10',
      });
    });

    await waitFor(() => expect(mutations.result.current.isPending).toBe(false));

    // Las tres consultas, activas, se invalidaron y volvieron a pedirse.
    await waitFor(() => expect(reportCalls).toBeGreaterThan(1));
    await waitFor(() => expect(seriesCalls).toBeGreaterThan(1));
    await waitFor(() => expect(expensesCalls).toBeGreaterThan(1));
    expect(
      queryClient.getQueryState(FINANCE_REPORT_KEY('monthly', '2026-01-15'))?.isInvalidated,
    ).toBe(false); // ya se revalidó tras el refetch disparado por la invalidación.
    expect(mutations.result.current.error).toBeNull();
  });

  it('borrar un gasto invalida lo mismo que crearlo', async () => {
    let reportCalls = 0;
    let seriesCalls = 0;
    let expensesCalls = 0;
    server.use(
      http.get('*/admin/finance/report', () => {
        reportCalls += 1;
        return HttpResponse.json(buildReport());
      }),
      http.get('*/admin/finance/series', () => {
        seriesCalls += 1;
        return HttpResponse.json(buildSeries());
      }),
      http.get('*/admin/finance/expenses', () => {
        expensesCalls += 1;
        return HttpResponse.json([buildExpense()]);
      }),
      http.delete('*/admin/finance/expenses/:id', () => HttpResponse.json({ ok: true })),
    );

    const queryClient = makeClient();
    const { report, series, expenses } = seedObservedQueries(queryClient, TOKEN);

    await waitFor(() => expect(report.result.current.isLoading).toBe(false));
    await waitFor(() => expect(series.result.current.isLoading).toBe(false));
    await waitFor(() => expect(expenses.result.current.isLoading).toBe(false));

    const mutations = renderHook(() => useExpenseMutations(TOKEN), {
      wrapper: wrapperFor(queryClient),
    });

    act(() => {
      mutations.result.current.remove('expense-1');
    });

    await waitFor(() => expect(mutations.result.current.isPending).toBe(false));

    await waitFor(() => expect(reportCalls).toBeGreaterThan(1));
    await waitFor(() => expect(seriesCalls).toBeGreaterThan(1));
    await waitFor(() => expect(expensesCalls).toBeGreaterThan(1));
    expect(mutations.result.current.error).toBeNull();
  });

  it('una mutación fallida igual deja los datos frescos del servidor', async () => {
    let reportCalls = 0;
    const message = 'el gasto no existe';
    server.use(
      http.get('*/admin/finance/report', () => {
        reportCalls += 1;
        return HttpResponse.json(buildReport());
      }),
      http.get('*/admin/finance/series', () => HttpResponse.json(buildSeries())),
      http.get('*/admin/finance/expenses', () => HttpResponse.json([buildExpense()])),
      http.patch('*/admin/finance/expenses/:id', () =>
        HttpResponse.json({ message }, { status: 404 }),
      ),
    );

    const queryClient = makeClient();
    const { report, series, expenses } = seedObservedQueries(queryClient, TOKEN);

    await waitFor(() => expect(report.result.current.isLoading).toBe(false));
    await waitFor(() => expect(series.result.current.isLoading).toBe(false));
    await waitFor(() => expect(expenses.result.current.isLoading).toBe(false));

    expect(reportCalls).toBe(1);

    const mutations = renderHook(() => useExpenseMutations(TOKEN), {
      wrapper: wrapperFor(queryClient),
    });

    act(() => {
      mutations.result.current.update('expense-1', { amountCents: 99999 });
    });

    await waitFor(() => expect(mutations.result.current.isPending).toBe(false));

    expect(mutations.result.current.error?.message).toBe(message);
    // La mutación falló, pero `onSettled` igual invalidó y refrescó el
    // reporte — no quedó una lectura vieja en caché por haber usado
    // `onSuccess` en vez de `onSettled`.
    await waitFor(() => expect(reportCalls).toBeGreaterThan(1));
    expect(
      queryClient.getQueryState(FINANCE_REPORT_KEY('monthly', '2026-01-15'))?.isInvalidated,
    ).toBe(false);
  });
});
