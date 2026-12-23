/**
 * Entorno `node`, mismo motivo que `lib/stock/api.test.ts`: este archivo no
 * toca el DOM.
 * @vitest-environment node
 */
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import {
  createExpense,
  deleteExpense,
  fetchExpenses,
  fetchFinanceReport,
  fetchFinanceSeries,
  updateExpense,
} from './api';
import type { Expense, FinanceReport, FinanceSeries } from './types';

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
    period: { kind: 'daily', from: '2026-12-22', to: '2026-12-22' },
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
    descuentosPorCausa: [
      { origin: 'promotion', labelSnapshot: '2x1', amountCents: 1000 },
    ],
    comprasCents: 5000,
    margenCents: 62000,
    ...overrides,
  };
}

function buildReport(): FinanceReport {
  return {
    ...buildReportPeriod(),
    previous: buildReportPeriod({
      period: { kind: 'daily', from: '2026-12-21', to: '2026-12-21' },
    }),
  };
}

function buildExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'expense-1',
    category: 'alquiler',
    amountCents: 50000,
    description: 'Alquiler de diciembre',
    date: '2026-12-01',
    ...overrides,
  };
}

describe('fetchFinanceReport', () => {
  it('pega a /admin/finance/report con period y date', async () => {
    const report = buildReport();
    let authHeader: string | null = null;
    let url = '';
    server.use(
      http.get('*/admin/finance/report', ({ request }) => {
        authHeader = request.headers.get('authorization');
        url = request.url;
        return HttpResponse.json(report);
      }),
    );

    await expect(fetchFinanceReport(TOKEN, 'daily', '2026-12-22')).resolves.toEqual(
      report,
    );
    expect(authHeader).toBe(`Bearer ${TOKEN}`);
    const params = new URL(url).searchParams;
    expect(params.get('period')).toBe('daily');
    expect(params.get('date')).toBe('2026-12-22');
  });

  it('sin date no manda el parámetro', async () => {
    let url = '';
    server.use(
      http.get('*/admin/finance/report', ({ request }) => {
        url = request.url;
        return HttpResponse.json(buildReport());
      }),
    );

    await fetchFinanceReport(TOKEN, 'weekly');

    const params = new URL(url).searchParams;
    expect(params.get('period')).toBe('weekly');
    expect(params.has('date')).toBe(false);
  });
});

describe('fetchFinanceSeries', () => {
  it('pega a /admin/finance/series con from y to', async () => {
    const series: FinanceSeries = {
      days: [
        {
          date: '2026-12-22',
          ventasCents: 100000,
          costosCents: 40000,
          margenCents: 60000,
          tieneGastos: true,
        },
      ],
      currentBusinessDate: '2026-12-22',
    };
    let authHeader: string | null = null;
    let url = '';
    server.use(
      http.get('*/admin/finance/series', ({ request }) => {
        authHeader = request.headers.get('authorization');
        url = request.url;
        return HttpResponse.json(series);
      }),
    );

    await expect(
      fetchFinanceSeries(TOKEN, '2026-12-01', '2026-12-22'),
    ).resolves.toEqual(series);
    expect(authHeader).toBe(`Bearer ${TOKEN}`);
    const params = new URL(url).searchParams;
    expect(params.get('from')).toBe('2026-12-01');
    expect(params.get('to')).toBe('2026-12-22');
  });
});

describe('fetchExpenses', () => {
  it('manda from/to/category sólo cuando vienen', async () => {
    const expense = buildExpense();
    let url = '';
    server.use(
      http.get('*/admin/finance/expenses', ({ request }) => {
        url = request.url;
        return HttpResponse.json([expense]);
      }),
    );

    await expect(
      fetchExpenses(TOKEN, { from: '2026-12-01', to: '2026-12-22' }),
    ).resolves.toEqual([expense]);
    const params = new URL(url).searchParams;
    expect(params.get('from')).toBe('2026-12-01');
    expect(params.get('to')).toBe('2026-12-22');
    expect(params.has('category')).toBe(false);
  });

  it('sin parámetros no manda query string', async () => {
    let url = '';
    server.use(
      http.get('*/admin/finance/expenses', ({ request }) => {
        url = request.url;
        return HttpResponse.json([]);
      }),
    );

    await fetchExpenses(TOKEN, {});
    expect(url).toBe('http://localhost/admin/finance/expenses');
  });
});

describe('createExpense', () => {
  it('manda el monto en centavos enteros', async () => {
    const expense = buildExpense();
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/finance/expenses', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(expense);
      }),
    );

    const { id, ...input } = expense;
    await expect(createExpense(TOKEN, input)).resolves.toEqual(expense);
    expect(capturedBody).toEqual(input);
    expect(Number.isInteger((capturedBody as Expense).amountCents)).toBe(true);
  });
});

describe('updateExpense', () => {
  it('manda sólo los campos presentes', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/finance/expenses/:id', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(buildExpense({ amountCents: 60000 }));
      }),
    );

    await expect(
      updateExpense(TOKEN, 'expense-1', { amountCents: 60000 }),
    ).resolves.toEqual(buildExpense({ amountCents: 60000 }));
    expect(capturedBody).toEqual({ amountCents: 60000 });
  });
});

describe('deleteExpense', () => {
  it('resuelve sin cuerpo', async () => {
    server.use(
      http.delete('*/admin/finance/expenses/:id', () =>
        HttpResponse.json({ ok: true }),
      ),
    );

    await expect(deleteExpense(TOKEN, 'expense-1')).resolves.toBeUndefined();
  });
});
