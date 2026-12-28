import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { ExpenseForm } from './expense-form';
import { EXPENSE_CATEGORIES } from '../../lib/finance/types';
import type { Expense } from '../../lib/finance/types';
import { EXPENSES_KEY, FINANCE_REPORT_KEY } from '../../lib/finance/use-finance';

// Mismo motivo que el resto de los tests de este dominio: `apiFetch`
// necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';
const DEFAULT_DATE = '2026-01-15';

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

function renderForm(
  opts: { expense?: Expense; defaultDate?: string; onClose?: () => void; queryClient?: QueryClient } = {},
) {
  const onClose = opts.onClose ?? vi.fn();
  const queryClient = opts.queryClient ?? makeClient();
  render(
    <QueryClientProvider client={queryClient}>
      <ExpenseForm
        token={TOKEN}
        defaultDate={opts.defaultDate ?? DEFAULT_DATE}
        expense={opts.expense}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return { onClose, queryClient };
}

describe('ExpenseForm', () => {
  it('ofrece las ocho categorías del catálogo', () => {
    renderForm();
    const select = screen.getByLabelText('Categoría') as HTMLSelectElement;
    const values = Array.from(select.options).map((option) => option.value);
    expect(values).toEqual([...EXPENSE_CATEGORIES]);
    expect(values).toHaveLength(8);
  });

  it('no ofrece "insumos" ni "mercadería" como categoría', () => {
    renderForm();
    const select = screen.getByLabelText('Categoría') as HTMLSelectElement;
    const values = Array.from(select.options).map((option) => option.value.toLowerCase());
    const texts = Array.from(select.options).map((option) => option.textContent?.toLowerCase() ?? '');
    expect(values).not.toContain('insumos');
    expect(values).not.toContain('mercadería');
    expect(texts.some((text) => text.includes('insumos'))).toBe(false);
    expect(texts.some((text) => text.includes('mercadería'))).toBe(false);
  });

  it('explica que la compra de insumos va en Stock, no acá', () => {
    renderForm();
    expect(screen.getByText(/se registra en stock/i)).toBeInTheDocument();
  });

  it('la fecha arranca en el día que se está mirando, no en hoy, para un gasto nuevo', () => {
    renderForm({ defaultDate: '2026-03-20' });
    const dateInput = screen.getByLabelText('Fecha') as HTMLInputElement;
    expect(dateInput.value).toBe('2026-03-20');
    // Nunca la fecha real del sistema (salvo coincidencia improbable con el
    // `defaultDate` elegido arriba, que no es la de hoy).
    const today = new Date().toISOString().slice(0, 10);
    expect(dateInput.value).not.toBe(today);
  });

  it('la fecha de una edición arranca en la fecha propia del gasto, ignorando defaultDate', () => {
    renderForm({ expense: buildExpense({ date: '2025-11-02' }), defaultDate: '2026-03-20' });
    const dateInput = screen.getByLabelText('Fecha') as HTMLInputElement;
    expect(dateInput.value).toBe('2025-11-02');
  });

  it('manda el monto en centavos enteros (1.234,56 -> 123456)', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/finance/expenses', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json({ id: 'new-id', ...( capturedBody as object) });
      }),
    );

    const onClose = vi.fn();
    renderForm({ onClose });

    fireEvent.change(screen.getByLabelText('Monto'), { target: { value: '1.234,56' } });
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Factura de luz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(capturedBody).toMatchObject({
      category: 'alquiler',
      amountCents: 123456,
      description: 'Factura de luz',
      date: DEFAULT_DATE,
    });
  });

  it('rechaza un monto vacío o no numérico sin llamar al backend', async () => {
    let calls = 0;
    server.use(
      http.post('*/admin/finance/expenses', () => {
        calls += 1;
        return HttpResponse.json({ id: 'new-id' });
      }),
    );

    const onClose = vi.fn();
    renderForm({ onClose });

    // Vacío.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/monto inválido/i);
    expect(calls).toBe(0);
    expect(onClose).not.toHaveBeenCalled();

    // No numérico.
    fireEvent.change(screen.getByLabelText('Monto'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/monto inválido/i);
    expect(calls).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  // Review Focus 5: la invalidación por prefijo ya la prueba `use-finance.test.tsx`
  // (Task 9) — acá sólo se confirma que el formulario, al cargar un gasto con
  // fecha de OTRO período, no hace nada período-consciente de su lado: deja
  // pasar la llamada tal cual a `create`, y la invalidación por prefijo de
  // `useExpenseMutations` (`['finance-report']`/`['finance-expenses']`, sin
  // período/fecha) hace el resto, marcando como inválida inclusive una
  // consulta cacheada de un período DISTINTO al que se está mirando.
  it('cargar un gasto con fecha de otro período también refresca ese período (invalidación por prefijo)', async () => {
    server.use(
      http.post('*/admin/finance/expenses', async ({ request }) => {
        const body = (await request.json()) as object;
        return HttpResponse.json({ id: 'new-id', ...body });
      }),
    );

    const queryClient = makeClient();
    // Período DISTINTO al que señala `defaultDate` (enero) — ej. el reporte
    // de febrero, ya cacheado de una pestaña abierta previamente.
    const otherPeriodKey = FINANCE_REPORT_KEY('monthly', '2026-02-01');
    queryClient.setQueryData(otherPeriodKey, { fake: 'february-report' });
    const expensesKey = EXPENSES_KEY('2026-01-01', '2026-01-31');
    queryClient.setQueryData(expensesKey, []);

    const onClose = vi.fn();
    renderForm({ onClose, queryClient, defaultDate: '2026-01-15' });

    fireEvent.change(screen.getByLabelText('Monto'), { target: { value: '500' } });
    // Fecha del gasto cae en febrero, un período distinto del que se mira (enero).
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '2026-02-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(queryClient.getQueryState(otherPeriodKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(expensesKey)?.isInvalidated).toBe(true);
  });
});
