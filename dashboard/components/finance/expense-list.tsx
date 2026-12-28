'use client';

import { useState } from 'react';
import type { Expense } from '../../lib/finance/types';
import { formatMoneyFromCents } from '../../lib/format/money';
import { SURFACE_GLASS_CARD } from '../../lib/ui/surface';
import { BUTTON_DANGER, BUTTON_SECONDARY } from './expense-form';

export interface ExpenseListProps {
  expenses: Expense[];
  onEdit: (expense: Expense) => void;
  /**
   * Se llama recién DESPUÉS de que el usuario confirmó el borrado en el
   * panel inline de dos pasos — nunca antes. Esta lista es puramente de
   * presentación: no llama a ningún endpoint ni a `useExpenseMutations` por
   * su cuenta, sólo avisa hacia arriba (ver diseño en `expense-form.tsx` —
   * el llamador decide cómo ejecutar la baja real, p. ej. con
   * `useExpenseMutations(token).remove`).
   */
  onDelete: (id: string) => void;
  /**
   * `true` mientras hay un borrado en vuelo (`useExpenseMutations(token).
   * isPending` en quien monta esta lista, `app/(shell)/finanzas/page.tsx`)
   * — deshabilita "Confirmar eliminación" en TODAS las filas, para que un
   * doble click no dispare un segundo DELETE mientras el primero todavía
   * no resolvió. Por defecto `false`: los tests que no mandan esta prop (ni
   * les importa) siguen viendo el botón habilitado, igual que antes.
   */
  disabled?: boolean;
}

/** Primera letra en mayúscula — mismo criterio que `expense-form.tsx`/`detail-tab.tsx`. */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * `dateStr` es un `YYYY-MM-DD` — se arma el `Date` con `Date.UTC` y se
 * formatea pidiendo `timeZone: 'UTC'`, mismo cuidado que `summary-tab.tsx`
 * (`formatBusinessDate`): el huso horario de quien mira la pantalla nunca
 * corre la fecha un día.
 */
function formatDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(date)
    .replace(/\.$/, '');
}

interface ExpenseRowProps {
  expense: Expense;
  onEdit: (expense: Expense) => void;
  onDelete: (id: string) => void;
  disabled?: boolean;
}

/**
 * Cada fila es dueña de su propio `confirmingDelete` — nunca un único
 * estado compartido por toda la lista. Así, confirmar (o cancelar) el
 * borrado de un gasto no toca el estado de confirmación de ningún otro, y
 * el usuario puede tener varias filas mostrando el panel de aviso a la vez
 * sin que se pisen entre sí.
 */
function ExpenseRow({ expense, onEdit, onDelete, disabled }: ExpenseRowProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  return (
    <li className={`flex flex-col gap-2 rounded-[var(--radius-md)] p-3 ${SURFACE_GLASS_CARD}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            {capitalize(expense.category)}
            {expense.description ? ` · ${expense.description}` : ''}
          </span>
          <span className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-muted)]">
            {formatDate(expense.date)}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[length:var(--font-size-sm)] font-bold text-[color:var(--color-text-primary)]">
            {formatMoneyFromCents(expense.amountCents)}
          </span>
          {!confirmingDelete && (
            <div className="flex gap-2">
              <button type="button" className={BUTTON_SECONDARY} onClick={() => onEdit(expense)}>
                Editar
              </button>
              <button type="button" className={BUTTON_DANGER} onClick={() => setConfirmingDelete(true)}>
                Eliminar
              </button>
            </div>
          )}
        </div>
      </div>

      {confirmingDelete && (
        <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
            ¿Eliminar este gasto? No se puede deshacer.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className={BUTTON_DANGER}
              disabled={disabled}
              onClick={() => onDelete(expense.id)}
            >
              Confirmar eliminación
            </button>
            <button type="button" className={BUTTON_SECONDARY} onClick={() => setConfirmingDelete(false)}>
              Volver
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Lista de gastos de solo lectura (Task 13): cada fila ofrece Editar
 * (burbujea `onEdit(expense)` hacia arriba, quien monta `ExpenseForm` en
 * modo edición es responsabilidad de la pantalla, Task 14) y Eliminar, con
 * el mismo patrón de confirmación inline en dos pasos que
 * `ProductEditor`/`IngredientEditor` (nunca `window.confirm`, nunca un modal
 * separado) — ver `ExpenseRow`.
 */
export function ExpenseList({ expenses, onEdit, onDelete, disabled }: ExpenseListProps) {
  if (expenses.length === 0) {
    return (
      <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
        No hay gastos cargados en este período.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {expenses.map((expense) => (
        <ExpenseRow key={expense.id} expense={expense} onEdit={onEdit} onDelete={onDelete} disabled={disabled} />
      ))}
    </ul>
  );
}
