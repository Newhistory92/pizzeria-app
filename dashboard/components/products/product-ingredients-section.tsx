'use client';

import { parseQuantityToThousandths } from '../../lib/products/quantity';
import type { IngredientOption } from '../../lib/products/types';

/**
 * Estado de una fila de la receta en el editor. El texto de cada celda es
 * crudo — nunca la milésima parseada — exactamente igual que `priceText` en
 * `SizeRowState` de `product-editor.tsx`: el usuario puede estar a mitad de
 * tipear ("0," sin terminar) y el valor tiene que seguir mostrándose tal
 * cual hasta que se valide.
 */
export interface IngredientRowState {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  visibleToCustomer: boolean;
  /** Texto crudo por tamaño activo, nunca la milésima parseada. */
  quantityTextBySizeId: Record<string, string>;
  errorBySizeId: Record<string, string>;
}

export interface ProductIngredientsSectionProps {
  rows: IngredientRowState[];
  activeSizes: Array<{ sizeId: string; sizeName: string }>;
  ingredientOptions: IngredientOption[];
  disabled: boolean;
  onChange(rows: IngredientRowState[]): void;
}

// Mismas constantes de clase que el fieldset "Precios por tamaño" de
// `product-editor.tsx` (no exportadas desde ahí) — misma apariencia, mismo
// uso de tokens Tailwind v4 vía valor arbitrario, nunca hex crudo.
const TEXT_INPUT =
  'w-full rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]';

const BUTTON_BASE =
  'rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--font-size-sm)] font-semibold shadow-[var(--shadow-button)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;

/**
 * Marca error en toda celda de un tamaño activo que esté vacía o no parsee
 * (spec, Decisión 6): un ingrediente cargado en la receta tiene que tener
 * cantidad para cada tamaño activo del producto — una celda vacía
 * descontaría cero stock en silencio y sin avisar. Pensado para correr al
 * guardar (Task 8), no en cada tecla — por eso vive aparte del
 * live-validate de `handleQuantityChange`, que sólo marca sintaxis inválida
 * y nunca "obligatorio" mientras el usuario todavía puede estar escribiendo.
 */
export function validateIngredientRows(
  rows: IngredientRowState[],
  activeSizes: Array<{ sizeId: string }>,
): { rows: IngredientRowState[]; hasInvalid: boolean } {
  let hasInvalid = false;
  const nextRows = rows.map((row) => {
    const errorBySizeId: Record<string, string> = { ...row.errorBySizeId };
    for (const size of activeSizes) {
      const text = (row.quantityTextBySizeId[size.sizeId] ?? '').trim();
      if (text === '') {
        errorBySizeId[size.sizeId] = 'Cantidad obligatoria.';
        hasInvalid = true;
      } else if (parseQuantityToThousandths(text) === null) {
        errorBySizeId[size.sizeId] = 'Cantidad inválida.';
        hasInvalid = true;
      } else {
        delete errorBySizeId[size.sizeId];
      }
    }
    return { ...row, errorBySizeId };
  });
  return { rows: nextRows, hasInvalid };
}

/**
 * Sección "Ingredientes" del editor de producto: la receta, una fila por
 * ingrediente agregado con una celda de cantidad por cada tamaño activo del
 * producto. Mismo patrón visual y de interacción que el fieldset "Precios
 * por tamaño" de `product-editor.tsx` (legend, filas, select de "+
 * agregar..." al final) — ver brief de Task 7.
 *
 * Es un componente controlado puro: no tiene estado propio, todo viaja por
 * `rows`/`onChange`, igual que `sizeRows` en el editor. Task 8 lo enchufa
 * ahí, guardando `ingredientRows` en el mismo `FormState`.
 *
 * El checkbox de visibilidad es uno por ingrediente, nunca por celda de
 * tamaño (spec, Decisión 5): `visibleToCustomer` es una propiedad de la
 * fila, no de cada `quantityTextBySizeId`.
 */
export function ProductIngredientsSection({
  rows,
  activeSizes,
  ingredientOptions,
  disabled,
  onChange,
}: ProductIngredientsSectionProps) {
  const ingredientsToAdd = ingredientOptions.filter(
    (option) => !rows.some((row) => row.ingredientId === option.id),
  );

  function handleAddIngredient(ingredientId: string) {
    const option = ingredientOptions.find((candidate) => candidate.id === ingredientId);
    if (!option) {
      return;
    }
    onChange([
      ...rows,
      {
        ingredientId: option.id,
        ingredientName: option.name,
        unit: option.unit,
        visibleToCustomer: true,
        quantityTextBySizeId: {},
        errorBySizeId: {},
      },
    ]);
  }

  function handleRemoveRow(ingredientId: string) {
    onChange(rows.filter((row) => row.ingredientId !== ingredientId));
  }

  function handleVisibleChange(ingredientId: string, visibleToCustomer: boolean) {
    onChange(rows.map((row) => (row.ingredientId === ingredientId ? { ...row, visibleToCustomer } : row)));
  }

  /**
   * Live-validate igual que `handlePriceChange` en `product-editor.tsx`:
   * vacío nunca es error acá (recién lo es al guardar, vía
   * `validateIngredientRows`), sintaxis inválida sí se marca al toque.
   */
  function handleQuantityChange(ingredientId: string, sizeId: string, value: string) {
    onChange(
      rows.map((row) => {
        if (row.ingredientId !== ingredientId) {
          return row;
        }
        const trimmed = value.trim();
        const nextErrorBySizeId = { ...row.errorBySizeId };
        if (trimmed === '' || parseQuantityToThousandths(value) !== null) {
          delete nextErrorBySizeId[sizeId];
        } else {
          nextErrorBySizeId[sizeId] = 'Cantidad inválida.';
        }
        return {
          ...row,
          quantityTextBySizeId: { ...row.quantityTextBySizeId, [sizeId]: value },
          errorBySizeId: nextErrorBySizeId,
        };
      }),
    );
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
        Ingredientes
      </legend>

      {rows.map((row) => (
        <div key={row.ingredientId} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-28 shrink-0 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
              {row.ingredientName}
            </span>

            {activeSizes.map((size) => (
              <div key={size.sizeId} className="flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`Cantidad ${row.ingredientName} ${size.sizeName}`}
                    disabled={disabled}
                    value={row.quantityTextBySizeId[size.sizeId] ?? ''}
                    onChange={(event) => handleQuantityChange(row.ingredientId, size.sizeId, event.target.value)}
                    className={`${TEXT_INPUT} w-24`}
                  />
                  <span className="shrink-0 text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]">
                    {row.unit}
                  </span>
                </div>
                {row.errorBySizeId[size.sizeId] && (
                  <span role="alert" className="text-[length:var(--font-size-xs)] text-[color:var(--color-danger)]">
                    {row.errorBySizeId[size.sizeId]}
                  </span>
                )}
              </div>
            ))}

            <label className="flex shrink-0 items-center gap-1 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
              <input
                type="checkbox"
                aria-label={`Visible para el cliente: ${row.ingredientName}`}
                disabled={disabled}
                checked={row.visibleToCustomer}
                onChange={(event) => handleVisibleChange(row.ingredientId, event.target.checked)}
              />
              visible para el cliente
            </label>

            <button
              type="button"
              aria-label={`Quitar ${row.ingredientName} de la receta`}
              disabled={disabled}
              onClick={() => handleRemoveRow(row.ingredientId)}
              className={BUTTON_SECONDARY}
            >
              Quitar
            </button>
          </div>
        </div>
      ))}

      {ingredientsToAdd.length > 0 && (
        <select
          aria-label="+ agregar ingrediente"
          value=""
          disabled={disabled}
          onChange={(event) => {
            if (event.target.value) {
              handleAddIngredient(event.target.value);
            }
          }}
          className={TEXT_INPUT}
        >
          <option value="">+ agregar ingrediente</option>
          {ingredientsToAdd.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      )}
    </fieldset>
  );
}
