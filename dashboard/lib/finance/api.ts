import { apiFetch } from '../api/client';
import type {
  Expense,
  FinanceReport,
  FinanceSeries,
  ReportPeriod,
} from './types';

/** `POST`/`PATCH` con cuerpo JSON — mismo wrapper que `lib/stock/api.ts`/`lib/products/api.ts`/`lib/orders/api.ts`. */
function sendJson<T>(
  method: 'POST' | 'PATCH',
  path: string,
  token: string,
  body: unknown,
): Promise<T> {
  return apiFetch<T>(path, {
    method,
    token,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * `GET /admin/finance/report` (Task 6 del plan de reportes financieros,
 * `FinanceAdminController.report`) — `period` siempre viaja, `date` sólo
 * cuando se pasa: el backend interpreta su ausencia como "día comercial en
 * curso", así que mandar `date=undefined` literal rompería esa semántica.
 */
export function fetchFinanceReport(
  token: string,
  period: ReportPeriod,
  date?: string,
): Promise<FinanceReport> {
  const query = new URLSearchParams();
  query.set('period', period);
  if (date !== undefined) {
    query.set('date', date);
  }
  return apiFetch<FinanceReport>(`/admin/finance/report?${query.toString()}`, {
    token,
  });
}

/**
 * `GET /admin/finance/series` (`FinanceAdminController.series`) — `from`/`to`
 * son obligatorios del lado del backend, a diferencia de `report`.
 */
export function fetchFinanceSeries(
  token: string,
  from: string,
  to: string,
): Promise<FinanceSeries> {
  const query = new URLSearchParams({ from, to });
  return apiFetch<FinanceSeries>(`/admin/finance/series?${query.toString()}`, {
    token,
  });
}

/**
 * `GET /admin/finance/expenses` (`FinanceAdminController.list`) — `from`,
 * `to` y `category` son todos opcionales del lado del backend.
 */
export function fetchExpenses(
  token: string,
  params: { from?: string; to?: string; category?: string } = {},
): Promise<Expense[]> {
  const query = new URLSearchParams();
  if (params.from !== undefined) {
    query.set('from', params.from);
  }
  if (params.to !== undefined) {
    query.set('to', params.to);
  }
  if (params.category !== undefined) {
    query.set('category', params.category);
  }
  const queryString = query.toString();
  const path = queryString
    ? `/admin/finance/expenses?${queryString}`
    : '/admin/finance/expenses';
  return apiFetch<Expense[]>(path, { token });
}

/** `POST /admin/finance/expenses` (`FinanceAdminController.create`). */
export function createExpense(
  token: string,
  input: Omit<Expense, 'id'>,
): Promise<Expense> {
  return sendJson<Expense>('POST', '/admin/finance/expenses', token, input);
}

/** `PATCH /admin/finance/expenses/:id` (`FinanceAdminController.update`). */
export function updateExpense(
  token: string,
  id: string,
  input: Partial<Omit<Expense, 'id'>>,
): Promise<Expense> {
  return sendJson<Expense>(
    'PATCH',
    `/admin/finance/expenses/${id}`,
    token,
    input,
  );
}

/**
 * `DELETE /admin/finance/expenses/:id` (`FinanceAdminController.remove`) —
 * el backend devuelve `{ ok: true }`, pero a quien llama sólo le importa que
 * la promesa resuelva, igual que `archiveIngredient`/`restoreIngredient` en
 * `lib/stock/api.ts`.
 */
export async function deleteExpense(token: string, id: string): Promise<void> {
  await apiFetch<{ ok: true }>(`/admin/finance/expenses/${id}`, {
    method: 'DELETE',
    token,
  });
}
