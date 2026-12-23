'use client';

import type { KeyboardEvent } from 'react';
import { formatMoneyFromCents } from '../../lib/format/money';
import type { StockIngredient } from '../../lib/stock/types';

interface IngredientTableProps {
  ingredients: StockIngredient[];
  selectedId: string | null;
  onSelect(id: string): void;
}

type RowState = 'normal' | 'warning' | 'danger';

/**
 * Estado visual de la fila. Revisión del brief (Task 7): una existencia
 * negativa es TAMBIÉN por debajo del mínimo (por definición), pero acá gana
 * siempre el estado negativo, el más grave — por eso se chequea primero y
 * en un `if` propio, nunca como parte de la misma condición que
 * `belowMinimum` (eso dejaría que el amarillo se cuele en una fila que
 * debería verse roja, según cómo esté armado el `else`).
 */
function rowStateOf(ingredient: StockIngredient): RowState {
  if (Number(ingredient.stockQuantity) < 0) {
    return 'danger';
  }
  if (ingredient.belowMinimum) {
    return 'warning';
  }
  return 'normal';
}

const ROW_STATE_CLASS: Record<RowState, string> = {
  normal: 'border-b border-b-[color:var(--color-line)]',
  warning:
    'border-b border-b-[color:var(--color-line)] border-l-4 border-l-[color:var(--color-warning)] bg-[color:var(--color-warning-soft)]',
  danger:
    'border-b border-b-[color:var(--color-line)] border-l-4 border-l-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)]',
};

/**
 * El precio de la última compra con precio propio difiere del costo de
 * referencia — ignorando `null` ("nunca hubo compra"), que el backend
 * congela al costo de referencia y por definición nunca cuenta como
 * diferencia. Revisión: `!== null` tiene que chequearse ANTES y por
 * separado de la comparación de valores — comparar directo (`a !== b`)
 * marcaría como "desactualizado" a todo insumo que nunca tuvo compra.
 */
function isStaleCost(ingredient: StockIngredient): boolean {
  return (
    ingredient.lastPurchaseCostCents !== null &&
    ingredient.lastPurchaseCostCents !== ingredient.costPerUnitCents
  );
}

/**
 * `stockQuantity`/`minStock` llegan como string `numeric(10,3)` de Postgres
 * (punto decimal, p. ej. "12.500"), nunca con el formato es-AR que se
 * muestra en pantalla. Igual que `formatThousandthsForInput`
 * (`lib/products/quantity.ts`), separa entero y milésimas como strings y
 * compone el resultado con enteros — nunca `parseFloat`. A diferencia de
 * esa función, acá la entrada YA es un string decimal (no milésimas
 * enteras) y puede venir negativa (existencia negativa).
 */
function formatStockQuantity(raw: string): string {
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [enteros, milesimas = ''] = unsigned.split('.');

  const enterosFormateados = new Intl.NumberFormat('es-AR').format(Number(enteros));
  const sign = negative ? '-' : '';

  const milesimasSinCerosFinales = milesimas.replace(/0+$/, '');
  if (milesimasSinCerosFinales === '') {
    return `${sign}${enterosFormateados}`;
  }
  return `${sign}${enterosFormateados},${milesimasSinCerosFinales}`;
}

const SELECTED_ROW_CLASS = 'ring-2 ring-inset ring-[color:var(--color-accent)]';

const BADGE_BASE =
  'self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold';

/**
 * Tabla de insumos de la pantalla de Stock. Presentacional pura: ni
 * búsqueda ni filtro ni toggle de archivados viven acá (Task 10) — esta
 * pieza solo pinta lo que recibe.
 */
export function IngredientTable({ ingredients, selectedId, onSelect }: IngredientTableProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>, id: string) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(id);
    }
  }

  return (
    <table aria-label="Insumos" className="w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-b-[color:var(--color-line-strong)]">
          <th
            scope="col"
            className="px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]"
          >
            Insumo
          </th>
          <th
            scope="col"
            className="px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]"
          >
            Unidad
          </th>
          <th
            scope="col"
            className="px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]"
          >
            Existencia
          </th>
          <th
            scope="col"
            className="px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]"
          >
            Mínimo
          </th>
          <th
            scope="col"
            className="px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]"
          >
            Costo por unidad
          </th>
        </tr>
      </thead>
      <tbody>
        {ingredients.length === 0 ? (
          <tr>
            <td
              colSpan={5}
              className="px-3 py-4 text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]"
            >
              No hay insumos para mostrar.
            </td>
          </tr>
        ) : (
          ingredients.map((ingredient) => {
            const estado = rowStateOf(ingredient);
            const negativa = estado === 'danger';
            const staleCost = isStaleCost(ingredient);
            const seleccionada = ingredient.ingredientId === selectedId;

            return (
              <tr
                key={ingredient.ingredientId}
                tabIndex={0}
                aria-selected={seleccionada}
                onClick={() => onSelect(ingredient.ingredientId)}
                onKeyDown={(event) => handleKeyDown(event, ingredient.ingredientId)}
                className={`cursor-pointer ${ROW_STATE_CLASS[estado]} ${seleccionada ? SELECTED_ROW_CLASS : ''}`}
              >
                <td className="px-3 py-2 text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
                  {ingredient.name}
                </td>
                <td className="px-3 py-2 text-[length:var(--font-size-base)] text-[color:var(--color-text-secondary)]">
                  {ingredient.unit}
                </td>
                <td className="px-3 py-2 text-[length:var(--font-size-base)] text-[color:var(--color-text-primary)]">
                  <div className="flex flex-col gap-1">
                    <span>{formatStockQuantity(ingredient.stockQuantity)}</span>
                    {negativa && (
                      <span
                        className={`${BADGE_BASE} bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`}
                      >
                        El dato está desactualizado
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-3 py-2 text-[length:var(--font-size-base)] text-[color:var(--color-text-secondary)]">
                  {formatStockQuantity(ingredient.minStock)}
                </td>
                <td className="px-3 py-2 text-[length:var(--font-size-base)] text-[color:var(--color-text-primary)]">
                  <div className="flex flex-col gap-1">
                    <span>{formatMoneyFromCents(ingredient.costPerUnitCents)}</span>
                    {staleCost && (
                      <span
                        className={`${BADGE_BASE} bg-[color:var(--color-warning-soft)] text-[color:var(--color-warning)]`}
                      >
                        Costo desactualizado
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );
}
