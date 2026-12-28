'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { EXPENSE_CATEGORIES } from '../../lib/finance/types';
import type { Expense, ExpenseCategory } from '../../lib/finance/types';
import { useExpenseMutations } from '../../lib/finance/use-finance';
import { parseCostToCents } from '../../lib/stock/cost';
import { SURFACE_RAISED } from '../../lib/ui/surface';

/**
 * **Contrato con quien monta este componente (Task 14): `ExpenseForm` tiene
 * que montarse de nuevo en cada apertura — nunca quedar montado mientras
 * cambia QUÉ gasto está editando.** A diferencia de `ProductEditor`
 * (`product-editor.tsx:256-293`) e `IngredientEditor`
 * (`ingredient-editor.tsx:145-176`), que sí reconstruyen su `form` en cada
 * render cuando cambia la "clave de carga" (`loadedKey`/`loadKey`) — porque
 * esos dos esperan una respuesta asíncrona (`fetchProduct`) que puede
 * resolver tarde y pisar lo que el usuario ya tipeó —, acá `form` se
 * inicializa UNA sola vez, con el `useState(() => formFor(expense,
 * defaultDate))` de más abajo, y nunca se vuelve a derivar de `expense`/
 * `defaultDate` en renders posteriores.
 *
 * Esto es intencional (no hay ningún `fetch` propio del que protegerse acá:
 * `expense` ya llega completo por prop), pero significa que si el host
 * reusa la MISMA instancia para pasar de editar un gasto a otro (p. ej.
 * tocar "Editar" en una fila distinta sin que el modal se cierre primero),
 * el formulario seguiría mostrando los datos viejos y un "Guardar"
 * mandaría `update` con el `id` del gasto ANTERIOR. La forma segura de
 * usarlo es la misma que ya usan `ProductEditor`/`IngredientEditor` en sus
 * propios hosts: montarlo condicionalmente con una `key` que cambie por
 * gasto, p. ej. `key={expense?.id ?? 'new'}`, para que React lo desmonte y
 * vuelva a montar — nunca reutilizarlo in situ.
 */
export interface ExpenseFormProps {
  token: string;
  /**
   * Fecha del período que se está mirando — sólo se usa para precargar el
   * campo Fecha de un gasto NUEVO (`expense === undefined`). Una edición
   * arranca siempre con la fecha propia del gasto (`expense.date`),
   * ignorando por completo esta prop.
   */
  defaultDate: string;
  /** `undefined` = alta. */
  expense: Expense | undefined;
  onClose(): void;
}

export const BUTTON_BASE =
  'rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--font-size-sm)] font-semibold shadow-[var(--shadow-button)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';
export const BUTTON_PRIMARY = `${BUTTON_BASE} border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] text-[color:var(--color-accent-text-solid)]`;
export const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
export const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;
export const TEXT_INPUT =
  'w-full rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]';

/**
 * Primera letra en mayúscula — igual que `capitalize` en `detail-tab.tsx`:
 * no existe todavía un catálogo de etiquetas propio por categoría, y los
 * nombres de `EXPENSE_CATEGORIES` ya son palabras legibles en español.
 */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Inversa de `parseCostToCents`, sólo para precargar el input de monto al
 * editar un gasto existente. Mismo patrón que `formatCentsForInput`
 * (`lib/products/price.ts`), pero duplicada acá a propósito: ese dominio es
 * el de precios de producto, no el de gastos, y `lib/stock/cost.ts` (de
 * donde viene `parseCostToCents`) ya separa su propio parseo del de
 * `lib/products/price.ts` por el mismo motivo — un dominio no depende del
 * otro para algo tan chico como formatear centavos para un input.
 */
function formatCentsForEdit(cents: number): string {
  const pesos = Math.trunc(cents / 100);
  const centavos = cents % 100;
  const pesosFormateados = new Intl.NumberFormat('es-AR').format(pesos);
  if (centavos === 0) {
    return pesosFormateados;
  }
  return `${pesosFormateados},${String(centavos).padStart(2, '0')}`;
}

interface FormState {
  category: ExpenseCategory;
  /** Texto crudo tal como lo tipeó el usuario — nunca el centavo ya parseado. */
  amountText: string;
  description: string;
  date: string;
}

function formFor(expense: Expense | undefined, defaultDate: string): FormState {
  if (expense) {
    return {
      category: expense.category,
      amountText: formatCentsForEdit(expense.amountCents),
      description: expense.description,
      date: expense.date,
    };
  }
  return { category: EXPENSE_CATEGORIES[0], amountText: '', description: '', date: defaultDate };
}

/**
 * Modal de alta/edición de un gasto operativo. Deliberadamente SIN ninguna
 * noción de período: sólo arma `{ category, amountCents, description, date }`
 * y se lo pasa tal cual a `create`/`update` de `useExpenseMutations` — la
 * invalidación por prefijo de esa mutación (ya revisada en Task 9) es la
 * única responsable de que un gasto con fecha de otro período refresque ese
 * período también.
 *
 * `onClose` se llama después de que la mutación en vuelo termine SIN error
 * — mismo patrón que `AssignRiderDialog` (`components/orders/
 * assign-rider-dialog.tsx`): `useExpenseMutations` no expone un callback de
 * éxito por llamada (es una única mutación compartida entre alta/edición/
 * baja), así que un efecto mira la transición de `isPending` de `true` a
 * `false` y cierra sólo si en ESE momento no quedó ningún error.
 *
 * Mismo patrón visual que `ProductEditor`/`IngredientEditor`: telón
 * `--surface-scrim` + panel `SURFACE_RAISED`, errores `role="alert"` con los
 * tokens del sistema de diseño, nunca `window.alert`.
 *
 * **Montar de nuevo en cada apertura — ver el comentario de
 * `ExpenseFormProps` más arriba.** `form` se inicializa una sola vez
 * (`useState(() => formFor(expense, defaultDate))` abajo) y nunca se vuelve
 * a derivar de `expense`/`defaultDate`: quien lo monte tiene que usar una
 * `key` que cambie por gasto (p. ej. `key={expense?.id ?? 'new'}`) para que
 * React lo desmonte/remonte en vez de reutilizar la misma instancia al
 * pasar de un gasto a otro.
 */
export function ExpenseForm({ token, defaultDate, expense, onClose }: ExpenseFormProps) {
  const titleId = useId();
  const isEdit = expense !== undefined;

  const { create, update, isPending, error } = useExpenseMutations(token);
  const wasPendingRef = useRef(false);

  const [form, setForm] = useState<FormState>(() => formFor(expense, defaultDate));
  const [amountError, setAmountError] = useState<string | null>(null);

  useEffect(() => {
    if (wasPendingRef.current && !isPending && error === null) {
      onClose();
    }
    wasPendingRef.current = isPending;
  }, [isPending, error, onClose]);

  function handleSave() {
    const amountCents = parseCostToCents(form.amountText);
    if (amountCents === null) {
      setAmountError('Monto inválido.');
      return;
    }
    setAmountError(null);

    const payload = {
      category: form.category,
      amountCents,
      description: form.description.trim(),
      date: form.date,
    };

    if (isEdit) {
      update(expense.id, payload);
    } else {
      create(payload);
    }
  }

  const saveError = error instanceof Error ? error.message : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span
            id={titleId}
            className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]"
          >
            {isEdit ? 'Editar gasto' : 'Nuevo gasto'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
          >
            Cerrar
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Categoría
              </span>
              <select
                aria-label="Categoría"
                value={form.category}
                disabled={isPending}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, category: event.target.value as ExpenseCategory }))
                }
                className={TEXT_INPUT}
              >
                {EXPENSE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {capitalize(category)}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Monto
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Monto"
                value={form.amountText}
                disabled={isPending}
                onChange={(event) => setForm((prev) => ({ ...prev, amountText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {amountError && (
                <span
                  role="alert"
                  className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]"
                >
                  {amountError}
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Descripción
              </span>
              <input
                type="text"
                aria-label="Descripción"
                value={form.description}
                disabled={isPending}
                onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
                className={TEXT_INPUT}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Fecha
              </span>
              <input
                type="date"
                aria-label="Fecha"
                value={form.date}
                disabled={isPending}
                onChange={(event) => setForm((prev) => ({ ...prev, date: event.target.value }))}
                className={TEXT_INPUT}
              />
            </label>

            <p className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-secondary)]">
              La compra de insumos no se carga acá: se registra en Stock, para no contarla dos veces en el
              reporte.
            </p>

            {saveError && (
              <p
                role="alert"
                className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]"
              >
                {saveError}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[color:var(--color-line)] px-4 py-3">
          <button type="button" className={BUTTON_SECONDARY} disabled={isPending} onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className={BUTTON_PRIMARY} disabled={isPending} onClick={handleSave}>
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
