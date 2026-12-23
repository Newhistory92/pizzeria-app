'use client';

import { useState } from 'react';
import { parseCostToCents } from '../../lib/stock/cost';
import { parseQuantityToThousandths } from '../../lib/products/quantity';
import type { MovementType, StockIngredient } from '../../lib/stock/types';

export interface MovementFormInput {
  type: MovementType;
  quantity: number;
  reason?: string;
  unitCostCents?: number;
}

export interface MovementFormProps {
  ingredient: StockIngredient;
  onSubmit(input: MovementFormInput): void;
  isPending: boolean;
  error: string | null;
}

const MOVEMENT_TYPE_OPTIONS: Array<{ value: MovementType; label: string }> = [
  { value: 'purchase', label: 'Compra' },
  { value: 'waste', label: 'Merma' },
  { value: 'adjustment', label: 'Ajuste' },
];

/**
 * Una línea por tipo, mostrada debajo del selector (ver `aria-describedby`
 * más abajo) — sin esto, alguien que no vive en el vocabulario de inventario
 * no tiene forma de saber qué significa "Merma" o "Ajuste", ni por qué la
 * cantidad que carga en una merma sale como negativa aunque la tipee en
 * positivo (feedback de usuario real: la pantalla daba por sentado ese
 * vocabulario).
 */
const MOVEMENT_TYPE_HELP: Record<MovementType, string> = {
  purchase: 'Entrada de stock por una compra. La cantidad siempre suma.',
  waste: 'Se rompió, se venció o se tiró: la cantidad siempre resta sola, tipeala en positivo. Pedimos el motivo para poder auditar después.',
  adjustment:
    'Contaste el insumo y no coincide con lo que dice la pantalla: corregís al número real. Puede sumar o restar según el signo que tipees. Pedimos el motivo para poder auditar después.',
};

/**
 * Mismos dos tipos que exige el backend (`REASON_REQUIRED_TYPES`,
 * `inventory-admin.controller.ts`): un desperdicio o un ajuste sin motivo es
 * un agujero en la auditoría — `purchase` es el único con motivo opcional.
 */
const REASON_REQUIRED_TYPES: MovementType[] = ['waste', 'adjustment'];

export const BUTTON_BASE =
  'rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--font-size-sm)] font-semibold shadow-[var(--shadow-button)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';
export const BUTTON_PRIMARY = `${BUTTON_BASE} border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] text-[color:var(--color-accent-text)]`;
export const TEXT_INPUT =
  'w-full rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]';

interface FormFields {
  type: MovementType;
  /** Texto crudo tal como lo tipeó el usuario — nunca el número parseado. */
  quantityText: string;
  reason: string;
  priceText: string;
}

function emptyFields(): FormFields {
  return { type: 'purchase', quantityText: '', reason: '', priceText: '' };
}

/**
 * Separa un signo "-" tipeado a mano del resto del texto ANTES de pasarlo a
 * `parseQuantityToThousandths`: esa función rechaza cualquier texto que
 * contenga "-" (ver su comentario, pensada para cantidades de receta que
 * nunca son negativas). Acá sí puede ser negativo — un ajuste hacia abajo —
 * así que el signo se saca a mano y se reaplica después según el tipo de
 * movimiento (ver `signedQuantityFor`).
 */
function parseSignedQuantity(text: string): { thousandths: number; negative: boolean } | null {
  const trimmed = text.trim();
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const thousandths = parseQuantityToThousandths(unsigned);
  if (thousandths === null) {
    return null;
  }
  return { thousandths, negative };
}

/**
 * El signo final que viaja a `onSubmit`/al backend — el punto más importante
 * de este archivo (brief Task 8). Una merma SIEMPRE resta (negativo) y una
 * compra SIEMPRE suma (positivo), sin importar qué signo haya tipeado el
 * usuario: el backend re-normaliza igual esos dos tipos
 * (`Math.abs` + re-signado, `InventoryService.registerMovement`), pero acá
 * se fija directo para que la UI nunca dependa de esa red de seguridad. Un
 * ajuste, en cambio, respeta tal cual el signo que el usuario tipeó — es la
 * única vía para corregir hacia abajo, y el backend la pasa derecho SIN
 * ninguna corrección.
 */
function signedQuantityFor(type: MovementType, parsed: { thousandths: number; negative: boolean }): number {
  const magnitude = parsed.thousandths / 1000;
  if (type === 'waste') {
    return -magnitude;
  }
  if (type === 'purchase') {
    return magnitude;
  }
  return parsed.negative ? -magnitude : magnitude;
}

/**
 * Formulario de alta de un movimiento manual (compra/merma/ajuste) de UN
 * insumo. Puramente controlado: nunca llama a la API — sólo valida lo
 * tipeado y arma el `input` de `onSubmit`. El padre (`IngredientPanel`) es
 * dueño de la mutación y le pasa de vuelta `isPending`/`error`, igual que
 * `ProductEditor` separa su propio estado de formulario del estado de
 * `saveMutation`.
 *
 * Importante: este componente NUNCA se vacía solo al terminar un envío
 * exitoso — no hay forma confiable de detectarlo sólo mirando
 * `isPending`/`error` desde acá (React 18 puede batchear la transición
 * pending→true→false de una mutación resuelta rápido en un solo commit, sin
 * que este componente llegue a ver nunca un render intermedio con
 * `isPending === true`). Por eso `IngredientPanel` es quien limpia el
 * formulario tras un éxito, remontándolo con un `key` distinto (ver su
 * comentario) — nunca una lógica de "pending pasó de true a false" acá.
 */
export function MovementForm({ ingredient, onSubmit, isPending, error }: MovementFormProps) {
  const [fields, setFields] = useState<FormFields>(emptyFields);
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);

  // Patrón "ajustar estado durante el render" (mismo que `ProductEditor`): al
  // cambiar de insumo (otra fila seleccionada en la tabla) el form arranca de
  // cero una sola vez — nunca arrastra lo tipeado para el insumo anterior.
  const [loadedIngredientId, setLoadedIngredientId] = useState(ingredient.ingredientId);
  if (loadedIngredientId !== ingredient.ingredientId) {
    setLoadedIngredientId(ingredient.ingredientId);
    setFields(emptyFields());
    setQuantityError(null);
    setReasonError(null);
    setPriceError(null);
  }

  function handleTypeChange(type: MovementType) {
    setFields((prev) => ({
      ...prev,
      type,
      // Al salir de "compra" el precio tipeado se descarta — nunca viaja
      // agazapado en el `input` de un movimiento de otro tipo.
      priceText: type === 'purchase' ? prev.priceText : '',
    }));
    if (type !== 'purchase') {
      setPriceError(null);
    }
  }

  function handleSubmit() {
    const parsedQuantity = parseSignedQuantity(fields.quantityText);
    const quantityInvalid = parsedQuantity === null;
    setQuantityError(
      quantityInvalid ? 'Cantidad inválida: tiene que ser distinta de cero, con hasta 3 decimales.' : null,
    );

    const reasonTrimmed = fields.reason.trim();
    const reasonRequired = REASON_REQUIRED_TYPES.includes(fields.type);
    const reasonInvalid = reasonRequired && reasonTrimmed === '';
    setReasonError(reasonInvalid ? 'El motivo es obligatorio.' : null);

    let unitCostCents: number | undefined;
    let priceInvalid = false;
    if (fields.type === 'purchase' && fields.priceText.trim() !== '') {
      // `parseCostToCents` (a diferencia de `parsePriceToCents`, pensada
      // para precios de producto) acepta "0" como precio válido — Finding 2
      // de la ronda final: una compra a precio 0 (insumo donado/muestra) es
      // un escenario real en Stock.
      const cents = parseCostToCents(fields.priceText);
      if (cents === null) {
        priceInvalid = true;
      } else {
        unitCostCents = cents;
      }
    }
    setPriceError(priceInvalid ? 'Precio inválido.' : null);

    if (parsedQuantity === null || reasonInvalid || priceInvalid) {
      return;
    }

    onSubmit({
      type: fields.type,
      quantity: signedQuantityFor(fields.type, parsedQuantity),
      ...(reasonTrimmed !== '' ? { reason: reasonTrimmed } : {}),
      ...(unitCostCents !== undefined ? { unitCostCents } : {}),
    });
  }

  const reasonRequiredNow = REASON_REQUIRED_TYPES.includes(fields.type);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Tipo
        </span>
        <select
          aria-label="Tipo de movimiento"
          aria-describedby="movement-type-help"
          value={fields.type}
          disabled={isPending}
          onChange={(event) => handleTypeChange(event.target.value as MovementType)}
          className={TEXT_INPUT}
        >
          {MOVEMENT_TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span
          id="movement-type-help"
          className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-secondary)]"
        >
          {MOVEMENT_TYPE_HELP[fields.type]}
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Cantidad ({ingredient.unit})
        </span>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Cantidad"
          value={fields.quantityText}
          disabled={isPending}
          onChange={(event) => setFields((prev) => ({ ...prev, quantityText: event.target.value }))}
          className={TEXT_INPUT}
        />
        {quantityError && (
          <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
            {quantityError}
          </span>
        )}
      </label>

      {fields.type === 'purchase' && (
        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            Costo por unidad
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Costo por unidad"
            value={fields.priceText}
            disabled={isPending}
            onChange={(event) => setFields((prev) => ({ ...prev, priceText: event.target.value }))}
            className={TEXT_INPUT}
          />
          {priceError && (
            <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
              {priceError}
            </span>
          )}
        </label>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Motivo{reasonRequiredNow ? '' : ' (opcional)'}
        </span>
        <input
          type="text"
          aria-label="Motivo"
          value={fields.reason}
          disabled={isPending}
          onChange={(event) => setFields((prev) => ({ ...prev, reason: event.target.value }))}
          className={TEXT_INPUT}
        />
        {reasonError && (
          <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
            {reasonError}
          </span>
        )}
      </label>

      {error && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {error}
        </p>
      )}

      <button type="button" className={BUTTON_PRIMARY} disabled={isPending} onClick={handleSubmit}>
        Cargar movimiento
      </button>
    </div>
  );
}
