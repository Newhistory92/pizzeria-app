'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SessionGate, useGateSession } from '../../../components/session/session-gate';
import { SummaryTab } from '../../../components/finance/summary-tab';
import { DetailTab } from '../../../components/finance/detail-tab';
import { TrendChart } from '../../../components/finance/trend-chart';
import { ExpenseForm, BUTTON_PRIMARY } from '../../../components/finance/expense-form';
import { ExpenseList } from '../../../components/finance/expense-list';
import { fetchExpenses, fetchFinanceReport } from '../../../lib/finance/api';
import {
  EXPENSES_KEY,
  FINANCE_REPORT_KEY,
  useExpenseMutations,
  useFinanceSeries,
} from '../../../lib/finance/use-finance';
import { periodKindFor, reportDateFor } from '../../../lib/finance/period';
import type { PeriodChoice } from '../../../lib/finance/period';
import type { Expense } from '../../../lib/finance/types';

type FinanceTab = 'resumen' | 'detalle';

/** `null` = editor cerrado (reposo); `{ expenseId: null }` = alta; `{ expenseId: string }` = edición de ESE gasto. */
type EditorTarget = { expenseId: string | null } | null;

/**
 * Cuántos días de serie pedir para alimentar `TrendChart`, por elección de
 * período — "la ventana del gráfico acompaña al selector de período" (spec),
 * decisión del builder: más días cuando se mira el mes. Todos comfortablemente
 * por debajo de `MAX_SERIES_DAYS = 92` del backend.
 */
const DAY_COUNT: Record<PeriodChoice, number> = {
  ayer: 14,
  semana: 28,
  mes: 90,
};

/**
 * Misma aritmética UTC que `reportDateFor` (`lib/finance/period.ts`): evita
 * corrimientos de huso horario al cruzar un fin de mes o de año. Se mantiene
 * acá, privada a esta pantalla, en vez de subirla a `lib/finance/period.ts`
 * (no hace falta compartirla).
 */
function shiftIsoDate(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day) + days * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * `/finanzas`: admin-only de punta a punta, mismo patrón que `/stock`
 * (`app/(shell)/stock/page.tsx`) — un segundo `SessionGate` anidado adentro
 * del que ya pone `app/(shell)/layout.tsx`, para que un `staff` vea el
 * cartel de "No tenés permiso" en vez de la pantalla (y mucho menos el
 * margen) llegando siquiera a montarse.
 *
 * A diferencia de `/stock`, `/productos` y `/pedidos`, esta pantalla NO se
 * envuelve en `theme-ops-light`: `SummaryTab`/`DetailTab`/`TrendChart`
 * (Tasks 10-12) se construyeron contra el set de tokens de vidrio oscuro en
 * sus valores POR DEFECTO (`--color-success`, `--color-danger`,
 * `--color-data-accent`, etc.), no contra sus overrides de
 * `.theme-ops-light` — envolver acá en ese tema reskinearía en silencio cada
 * color financiero a la paleta equivocada.
 */
export default function FinanzasPage() {
  return (
    <SessionGate requiredRoles={['admin']}>
      <FinanzasScreen />
    </SessionGate>
  );
}

const TAB_BUTTON_CLASS = (active: boolean) =>
  `rounded-t-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
    active ? 'text-[color:var(--color-text-primary)]' : 'text-[color:var(--color-text-muted)]'
  }`;

const PERIOD_BUTTON_CLASS = (active: boolean) =>
  `rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
    active
      ? 'border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] text-[color:var(--color-accent-text-solid)]'
      : 'border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]'
  }`;

const PERIOD_OPTIONS: { choice: PeriodChoice; label: string }[] = [
  { choice: 'ayer', label: 'Ayer' },
  { choice: 'semana', label: 'Semana' },
  { choice: 'mes', label: 'Mes' },
];

/**
 * Contenido real de la pantalla — sólo llega a montarse (y a disparar
 * cualquiera de sus queries) cuando el `SessionGate` de arriba ya confirmó
 * rol `admin`.
 *
 * **La secuencia serie -> reporte (chicken-and-egg del `currentBusinessDate`):**
 * `/admin/finance/report` acepta un `date` opcional (default: "día comercial
 * en curso" del lado del backend), pero `/admin/finance/series` EXIGE
 * `from`/`to` explícitos — así que hace falta una ventana para pedir la
 * serie antes de saber, con autoridad, qué día es "hoy". `seriesRange`
 * arranca con una ventana calculada a partir del reloj del navegador
 * (`new Date()`) — SOLO como parámetro de red para ese primer pedido, nunca
 * mostrado al usuario ni usado para calcular "ayer" o la fecha del reporte.
 * En cuanto la serie resuelve, `series.currentBusinessDate` (el día
 * comercial real, autoritativo, del servidor) recalcula la ventana correcta
 * para la elección de período actual; si difiere de la que ya se pidió, un
 * `useEffect` la corrige con `setSeriesRange`, lo que dispara un refetch con
 * la clave de query ya corregida. En el caso común (sin desfasaje de reloj
 * cerca del corte horario) la ventana recalculada coincide con la ya
 * pedida y no hay refetch extra.
 *
 * El reporte en sí NUNCA se pide con una fecha derivada de `new Date()`:
 * `periodKindFor`/`reportDateFor` sólo se calculan una vez que `series` ya
 * resolvió (`enabled: series !== undefined` en el `useQuery` de abajo) —
 * mientras tanto se renderiza un estado de carga, nunca un margen en cero.
 */
function FinanzasScreen() {
  const session = useGateSession();
  const token = session?.accessToken ?? '';

  const [tab, setTab] = useState<FinanceTab>('resumen');
  const [choice, setChoice] = useState<PeriodChoice>('ayer');
  const [editorTarget, setEditorTarget] = useState<EditorTarget>(null);

  const [seriesRange, setSeriesRange] = useState(() => {
    const to = new Date().toISOString().slice(0, 10);
    return { from: shiftIsoDate(to, -(DAY_COUNT.ayer - 1)), to };
  });

  const { series, error: seriesError } = useFinanceSeries(token, seriesRange.from, seriesRange.to);

  // Corrige la ventana de la serie una vez que `series.currentBusinessDate`
  // (el día comercial real, del servidor) está disponible — ver el
  // comentario grande de arriba.
  useEffect(() => {
    if (series === undefined) {
      return;
    }
    const to = series.currentBusinessDate;
    const from = shiftIsoDate(to, -(DAY_COUNT[choice] - 1));
    setSeriesRange((prev) => (prev.from === from && prev.to === to ? prev : { from, to }));
  }, [series?.currentBusinessDate, choice]);

  // `period`/`date` sólo son calculables una vez que `series` resolvió — con
  // `series === undefined` se usan valores de relleno que nunca llegan a
  // usarse de verdad porque `enabled: series !== undefined` deja el query
  // deshabilitado.
  const reportPeriod = series ? periodKindFor(choice) : 'daily';
  const reportDate = series ? reportDateFor(choice, series.currentBusinessDate) : '';

  const reportQuery = useQuery({
    queryKey: FINANCE_REPORT_KEY(reportPeriod, reportDate),
    queryFn: () => fetchFinanceReport(token, reportPeriod, reportDate),
    enabled: series !== undefined,
  });
  const report = reportQuery.data;
  const reportError = reportQuery.error;

  // `remove` comparte la misma mutación (y por lo tanto `error`/`isPending`)
  // que `create`/`update` — ver `useExpenseMutations`. Sin esto, un DELETE
  // fallido no se enteraba a nadie (nada cambiaba en pantalla) y el botón
  // "Confirmar eliminación" de `ExpenseRow` seguía habilitado mientras el
  // borrado seguía en vuelo, permitiendo un doble click (Important finding
  // 3 del revisor).
  const { remove, error: removeError, isPending: removePending } = useExpenseMutations(token);

  // La lista itemizada de gastos de Detalle: sólo se pide con esa pestaña
  // activa y con el reporte ya resuelto (de ahí sale la ventana `from`/`to`).
  const expensesFrom = report?.period.from ?? '';
  const expensesTo = report?.period.to ?? '';
  const expensesQuery = useQuery({
    queryKey: EXPENSES_KEY(expensesFrom, expensesTo),
    queryFn: () => fetchExpenses(token, { from: expensesFrom, to: expensesTo }),
    enabled: report !== undefined && tab === 'detalle',
  });
  const expenses = expensesQuery.data ?? [];
  // Mientras `expensesQuery` está cargando o falló, `data` también es
  // `undefined` (acá, `[]` vía `??`) — sin esto, la pantalla mostraba "no
  // hay gastos cargados" tanto para un período genuinamente vacío como para
  // una carga en curso o un error (Important finding 3 del revisor).
  const expensesLoading = expensesQuery.isLoading;
  const expensesError = expensesQuery.error;

  if (!session) {
    return null;
  }

  function handleNewExpense() {
    setEditorTarget({ expenseId: null });
  }

  const editingExpense: Expense | undefined = editorTarget?.expenseId
    ? expenses.find((expense) => expense.id === editorTarget.expenseId)
    : undefined;

  const loading = series === undefined || report === undefined;
  const error = seriesError ?? reportError;

  return (
    <div className="flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
          Finanzas
        </h1>
        <button type="button" className={BUTTON_PRIMARY} onClick={handleNewExpense}>
          Cargar gasto
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Secciones de Finanzas"
          className="flex gap-2 border-b border-[color:var(--color-line)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'resumen'}
            onClick={() => setTab('resumen')}
            className={TAB_BUTTON_CLASS(tab === 'resumen')}
          >
            Resumen
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'detalle'}
            onClick={() => setTab('detalle')}
            className={TAB_BUTTON_CLASS(tab === 'detalle')}
          >
            Detalle
          </button>
        </div>

        <div role="radiogroup" aria-label="Período" className="flex gap-2">
          {PERIOD_OPTIONS.map((option) => (
            <button
              key={option.choice}
              type="button"
              role="radio"
              aria-checked={choice === option.choice}
              onClick={() => setChoice(option.choice)}
              className={PERIOD_BUTTON_CLASS(choice === option.choice)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudo cargar el reporte de Finanzas.
        </p>
      )}

      {!error && loading && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando reporte…
        </p>
      )}

      {!error && !loading && report && series && (
        <>
          {tab === 'resumen' && (
            <div className="flex flex-col gap-4">
              <SummaryTab report={report} series={series} choice={choice} onLoadExpense={handleNewExpense} />
              <TrendChart days={series.days} />
            </div>
          )}

          {tab === 'detalle' && (
            <div className="flex flex-col gap-4">
              <DetailTab report={report} />

              {removeError && (
                <p
                  role="alert"
                  className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]"
                >
                  No se pudo eliminar el gasto.
                </p>
              )}

              {expensesError && (
                <p
                  role="alert"
                  className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]"
                >
                  No se pudo cargar la lista de gastos.
                </p>
              )}

              {!expensesError && expensesLoading && (
                <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
                  Cargando gastos…
                </p>
              )}

              {!expensesError && !expensesLoading && (
                <ExpenseList
                  expenses={expenses}
                  onEdit={(expense) => setEditorTarget({ expenseId: expense.id })}
                  onDelete={(id) => remove(id)}
                  disabled={removePending}
                />
              )}
            </div>
          )}
        </>
      )}

      {editorTarget && (
        <ExpenseForm
          key={editorTarget.expenseId ?? 'new'}
          token={token}
          defaultDate={reportDate}
          expense={editingExpense}
          onClose={() => setEditorTarget(null)}
        />
      )}
    </div>
  );
}
