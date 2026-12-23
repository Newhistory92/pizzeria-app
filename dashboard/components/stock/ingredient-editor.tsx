'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  archiveIngredient,
  createIngredient,
  registerMovement,
  restoreIngredient,
  updateIngredient,
} from '../../lib/stock/api';
import { formatStockQuantity } from '../../lib/stock/quantity';
import type { IngredientFormInput, StockIngredient } from '../../lib/stock/types';
import { formatCentsForInput } from '../../lib/products/price';
import { parseCostToCents } from '../../lib/stock/cost';
import { STOCK_QUERY_KEY } from '../../lib/stock/use-stock';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from './movement-form';

/**
 * Las únicas cinco unidades que un insumo puede tener (brief Task 10) — el
 * alta las ofrece como `<select>`, nunca como texto libre, así nadie puede
 * crear un insumo con una unidad que no exista en ningún otro lado del
 * sistema.
 */
export const INGREDIENT_UNITS = ['kg', 'g', 'l', 'ml', 'unidad'] as const;

export interface IngredientEditorProps {
  token: string;
  /** `null` = alta. */
  ingredient: StockIngredient | null;
  /**
   * `partialFailureMessage` viene seteado SOLO cuando el alta creó el insumo
   * (`createIngredient` ya resolvió) pero el segundo llamado —
   * `registerMovement` con la existencia inicial — falló DESPUÉS. Nunca
   * viene seteado ante un cierre normal (Cancelar/Cerrar/guardado sin
   * existencia inicial) ni ante un fallo del propio alta/edición de
   * identidad (ese mantiene el modal abierto y nunca llama a `onClose`, ver
   * `saveError`). Mismo contrato que `ProductEditor.onClose`/
   * `photoUploadError` (Task 9) para el mismo tipo de fallo parcial en dos
   * llamados — revisión del reviewer de Task 10: sin esto, un usuario que ve
   * el error crudo de `registerMovement` no tiene forma de saber que el
   * insumo YA existe, y tocar "Guardar" de nuevo arriesgaba un
   * `createIngredient` duplicado.
   */
  onClose(partialFailureMessage?: string): void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

interface FormState {
  name: string;
  unit: string;
  /** Texto crudo tal como lo tipeó el usuario — nunca el decimal ya parseado. */
  minStockText: string;
  /** Texto crudo del costo por unidad, en pesos (ver `price.ts`). */
  costText: string;
  /**
   * Sólo se lee en alta (`ingredient === null`): existencia inicial, cargada
   * como un segundo llamado (`registerMovement`) después de que
   * `createIngredient` resuelva — ver comentario de `handleSave`. En edición
   * ni siquiera se renderiza el campo correspondiente (brief: "la edición no
   * ofrece cambiar la existencia").
   */
  initialStockText: string;
}

/** Clave estable para un alta, análoga al `NEW_KEY` de `ProductEditor`. */
const NEW_KEY = '__new__';

function emptyForm(): FormState {
  return { name: '', unit: INGREDIENT_UNITS[0], minStockText: '', costText: '', initialStockText: '' };
}

function formFromIngredient(ingredient: StockIngredient): FormState {
  return {
    name: ingredient.name,
    unit: ingredient.unit,
    minStockText: formatStockQuantity(ingredient.minStock),
    costText: formatCentsForInput(ingredient.costPerUnitCents),
    initialStockText: '',
  };
}

/**
 * Mismo patrón de miles/decimales que `parseQuantityToThousandths`
 * (`lib/products/quantity.ts`): la parte entera y los decimales se separan
 * como strings y las milésimas se componen con enteros, nunca `parseFloat`.
 *
 * A diferencia de esa función (pensada para cantidades de receta, siempre
 * > 0), acá CERO es un valor válido: "sin mínimo" y "sin existencia inicial"
 * son casos normales de este formulario, nunca un error de tipeo. Por eso
 * esta función vive acá y no se reusa la de productos.
 */
const STOCK_INTEGER_PATTERN = /^(\d+|[1-9]\d{0,2}(\.\d{3})+)$/;

function parseStockQuantity(input: string): { thousandths: number; decimal: string } | null {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.includes('-')) {
    return null;
  }

  const [integerPart, decimalPart, ...rest] = trimmed.split(',');
  if (rest.length > 0) {
    return null;
  }
  if (!STOCK_INTEGER_PATTERN.test(integerPart)) {
    return null;
  }
  const integerDigits = integerPart.replace(/\./g, '');

  let thousandthDigits = '000';
  if (decimalPart !== undefined) {
    if (!/^\d{1,3}$/.test(decimalPart)) {
      return null;
    }
    thousandthDigits = decimalPart.padEnd(3, '0');
  }

  const unidades = parseInt(integerDigits, 10);
  const milesimas = parseInt(thousandthDigits, 10);
  const totalThousandths = unidades * 1000 + milesimas;

  const decimalDigitsSinCeros = thousandthDigits.replace(/0+$/, '');
  const decimal = decimalDigitsSinCeros === '' ? String(unidades) : `${unidades}.${decimalDigitsSinCeros}`;

  return { thousandths: totalThousandths, decimal };
}

/**
 * Modal de alta/edición de un insumo: identidad (nombre, unidad), mínimo,
 * costo de referencia y, sólo en alta, existencia inicial. Archivar/
 * reactivar vive ÚNICAMENTE acá (brief Task 10) — mismo principio que
 * `ProductEditor` es el único dueño de eliminar un producto: ni
 * `IngredientTable` ni `IngredientPanel` tienen un botón propio para esto.
 *
 * Mismo patrón visual y de errores que `ProductEditor` (telón
 * `--surface-scrim` + panel `SURFACE_RAISED`, errores `role="alert"` con los
 * tokens del sistema de diseño, nunca `window.alert`).
 */
export function IngredientEditor({ token, ingredient, onClose }: IngredientEditorProps) {
  const queryClient = useQueryClient();

  const loadKey = ingredient?.ingredientId ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => (ingredient ? formFromIngredient(ingredient) : emptyForm()));

  const [nameError, setNameError] = useState<string | null>(null);
  const [minStockError, setMinStockError] = useState<string | null>(null);
  const [costError, setCostError] = useState<string | null>(null);
  const [initialStockError, setInitialStockError] = useState<string | null>(null);
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  /**
   * Id del insumo ya creado en un intento anterior de ESTE mismo alta, si
   * `createIngredient` resolvió pero el `registerMovement` de la existencia
   * inicial falló después (ver `saveMutation` más abajo). Vive en un ref, no
   * en estado: no hace falta re-renderizar al setearlo, sólo que
   * `mutationFn` lo lea de forma síncrona en el momento exacto de un
   * segundo intento — mismo patrón que `selectedIngredientIdRef` en
   * `IngredientPanel`. Mientras esté seteado, un segundo "Guardar" NUNCA
   * vuelve a llamar a `createIngredient`: la revisión del reviewer de Task
   * 10 marcó ese doble llamado como el riesgo real (insumo duplicado, o un
   * 409 confuso si el backend valida nombres únicos).
   */
  const createdIngredientIdRef = useRef<string | null>(null);

  // Patrón "ajustar estado durante el render" (mismo que `ProductEditor`): al
  // pasar de alta a edición (u otro insumo) el form se reinicia una sola vez.
  // Un refetch posterior del MISMO insumo (p. ej. por invalidación de la
  // lista mientras el modal sigue abierto) no lo vuelve a pisar, porque
  // `loadedKey` ya quedó en ese valor — nunca se pierde lo que el usuario
  // esté tipeando.
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setForm(ingredient ? formFromIngredient(ingredient) : emptyForm());
    setNameError(null);
    setMinStockError(null);
    setCostError(null);
    setInitialStockError(null);
    setConfirmingArchive(false);
    createdIngredientIdRef.current = null;
  }

  const isEdit = ingredient !== null;
  const isArchived = ingredient?.archived === true;
  const unitLocked = ingredient?.unitLocked === true;

  function invalidateStock() {
    void queryClient.invalidateQueries({ queryKey: STOCK_QUERY_KEY });
  }

  /**
   * La existencia inicial del alta NUNCA viaja en el `POST` de
   * `createIngredient` (`IngredientFormInput` no tiene ese campo) — es un
   * SEGUNDO llamado, `registerMovement` con `type: 'adjustment'` y
   * `reason: 'stock inicial'`, que sólo se dispara si el usuario tipeó algo
   * distinto de vacío/cero (ver `parseStockQuantity`/`buildPayload` más
   * abajo). Si lo dejó vacío o en `0`, no se carga ningún movimiento.
   *
   * Revisión (Important, reviewer de Task 10): `registerMovement` corre
   * DENTRO de `onSuccess`, nunca dentro de `mutationFn` — igual separación
   * que `ProductEditor.saveMutation` con `uploadProductImage`. Así, si el
   * alta en sí (`createIngredient`/`updateIngredient`) falla, el error cae
   * en `saveMutation.error` de siempre (`saveError`, modal sigue abierto,
   * reintentar es seguro: todavía no se creó nada). Pero si
   * `createIngredient` YA resolvió y sólo falla el segundo llamado, ese
   * error se atrapa ACÁ, nunca se re-lanza a la mutación — así
   * `saveMutation.error` queda limpio y el mensaje que ve el usuario es uno
   * propio, distinto del error crudo, que deja clarísimo que el insumo YA
   * existe (nunca "la operación falló, puede que no se haya creado nada").
   * `createdIngredientIdRef` (ver su comentario) es la guarda que impide que
   * un segundo "Guardar" dispare un `createIngredient` duplicado — si el
   * host no desmonta el modal al instante tras este `onClose`, el próximo
   * intento sólo reintenta `registerMovement` con el mismo id.
   */
  const saveMutation = useMutation({
    mutationFn: async ({
      input,
    }: {
      input: IngredientFormInput | Partial<IngredientFormInput>;
      /** Sólo viaja acá para que `onSuccess` lo lea por `variables`. */
      initialStockQuantity: number | null;
    }): Promise<{ id: string } | null> => {
      if (ingredient !== null) {
        await updateIngredient(token, ingredient.ingredientId, input);
        return null;
      }
      if (createdIngredientIdRef.current !== null) {
        // Ya se creó en un intento anterior de este mismo alta: nunca de
        // nuevo. `onSuccess` reintenta sólo el `registerMovement` pendiente.
        return { id: createdIngredientIdRef.current };
      }
      const created = await createIngredient(token, input as IngredientFormInput);
      createdIngredientIdRef.current = created.id;
      return created;
    },
    onSuccess: async (created, { initialStockQuantity }) => {
      if (created !== null && initialStockQuantity !== null) {
        try {
          await registerMovement(token, {
            ingredientId: created.id,
            type: 'adjustment',
            quantity: initialStockQuantity,
            reason: 'stock inicial',
          });
        } catch (error) {
          // El insumo ya existe (de este intento o de uno anterior) — sólo
          // falló cargarle la existencia inicial. Se invalida igual (el
          // insumo sin esa existencia YA es real y tiene que verse en la
          // lista) y se cierra con un mensaje propio, nunca con el `saveError`
          // genérico de un alta fallida de punta a punta.
          invalidateStock();
          const detail = error instanceof Error ? error.message : 'error desconocido';
          onClose(`El insumo se creó, pero no se pudo cargar la existencia inicial: ${detail}`);
          return;
        }
      }
      invalidateStock();
      onClose();
    },
  });

  const archiveMutation = useMutation({
    mutationFn: () => archiveIngredient(token, ingredient!.ingredientId),
    onSuccess: () => {
      invalidateStock();
      onClose();
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () => restoreIngredient(token, ingredient!.ingredientId),
    onSuccess: () => {
      invalidateStock();
      onClose();
    },
  });

  const isBusy = saveMutation.isPending || archiveMutation.isPending || restoreMutation.isPending;
  const saveError = saveMutation.error instanceof Error ? saveMutation.error.message : null;
  const archiveError = archiveMutation.error instanceof Error ? archiveMutation.error.message : null;

  /**
   * Arma el cuerpo del `POST`/`PATCH` desde cero, con ÚNICAMENTE los cuatro
   * campos de `IngredientFormInput` — nunca por spread de `ingredient`
   * (que trae `stockQuantity` entre otros campos que no son de este
   * formulario). Esta es la guarda anti-objetivo que el brief pide verificar
   * inspeccionando el cuerpo real, no sólo el tipo: acá no hay ningún spread
   * que pudiera colar `stockQuantity` por error.
   */
  function handleSave() {
    const trimmedName = form.name.trim();
    const nameInvalid = trimmedName === '';
    setNameError(nameInvalid ? 'El nombre es obligatorio.' : null);

    const minStockTrimmed = form.minStockText.trim();
    let minStockDecimal = '0';
    let minStockInvalid = false;
    if (minStockTrimmed !== '') {
      const parsed = parseStockQuantity(minStockTrimmed);
      if (parsed === null) {
        minStockInvalid = true;
      } else {
        minStockDecimal = parsed.decimal;
      }
    }
    setMinStockError(minStockInvalid ? 'Mínimo inválido: tiene hasta 3 decimales, nunca negativo.' : null);

    // `parseCostToCents` (Finding 2 de la ronda final), no
    // `parsePriceToCents`: el costo de referencia de un insumo puede ser
    // legítimamente 0 — y como viaja siempre en el payload, con
    // `parsePriceToCents` ningún insumo cuyo costo ya es 0 se podía volver
    // a guardar, ni para cambiar sólo el nombre.
    const costCents = parseCostToCents(form.costText);
    const costInvalid = costCents === null;
    setCostError(costInvalid ? 'Costo inválido.' : null);

    // Existencia inicial: sólo se valida/usa en alta. `initialStockQuantity`
    // queda en `null` tanto si quedó vacía como si el valor tipeado es cero
    // — en los dos casos no se carga ningún movimiento (ver `mutationFn`).
    let initialStockQuantity: number | null = null;
    let initialStockInvalid = false;
    if (!isEdit) {
      const initialStockTrimmed = form.initialStockText.trim();
      if (initialStockTrimmed !== '') {
        const parsed = parseStockQuantity(initialStockTrimmed);
        if (parsed === null) {
          initialStockInvalid = true;
        } else if (parsed.thousandths !== 0) {
          initialStockQuantity = parsed.thousandths / 1000;
        }
      }
    }
    setInitialStockError(
      initialStockInvalid ? 'Existencia inicial inválida: tiene hasta 3 decimales, nunca negativa.' : null,
    );

    if (nameInvalid || minStockInvalid || costInvalid || initialStockInvalid) {
      return;
    }

    const unit = isEdit && unitLocked ? ingredient.unit : form.unit;

    const input: IngredientFormInput = {
      name: trimmedName,
      unit,
      minStock: minStockDecimal,
      costPerUnitCents: costCents,
    };

    saveMutation.mutate({ input, initialStockQuantity });
  }

  function handleArchive() {
    archiveMutation.mutate();
  }

  function handleRestore() {
    restoreMutation.mutate();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Editar insumo' : 'Nuevo insumo'}
        className={`flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {isEdit ? 'Editar insumo' : 'Nuevo insumo'}
          </span>
          <button
            type="button"
            onClick={() => onClose()}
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
                Nombre
              </span>
              <input
                type="text"
                aria-label="Nombre"
                value={form.name}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                className={TEXT_INPUT}
              />
              {nameError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {nameError}
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Unidad
              </span>
              <select
                aria-label="Unidad"
                value={form.unit}
                disabled={isBusy || unitLocked}
                onChange={(event) => setForm((prev) => ({ ...prev, unit: event.target.value }))}
                className={TEXT_INPUT}
              >
                {INGREDIENT_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
              {unitLocked && (
                <span className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-secondary)]">
                  La unidad no se puede cambiar: este insumo ya tiene movimientos o está en una receta, y
                  cambiarla corrompería los datos históricos.
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Mínimo
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Mínimo"
                value={form.minStockText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, minStockText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {minStockError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {minStockError}
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Costo por unidad
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Costo por unidad"
                value={form.costText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, costText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {costError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {costError}
                </span>
              )}
            </label>

            {!isEdit && (
              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Existencia inicial (opcional)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Existencia inicial"
                  value={form.initialStockText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, initialStockText: event.target.value }))}
                  className={TEXT_INPUT}
                />
                {initialStockError && (
                  <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {initialStockError}
                  </span>
                )}
              </label>
            )}

            {saveError && (
              <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                {saveError}
              </p>
            )}

            {isEdit && confirmingArchive && (
              <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
                <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                  ¿Archivar este insumo?
                </p>
                {archiveError && (
                  <p role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {archiveError}
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={BUTTON_DANGER}
                    disabled={isBusy}
                    onClick={handleArchive}
                  >
                    Confirmar archivado
                  </button>
                  <button
                    type="button"
                    className={BUTTON_SECONDARY}
                    disabled={isBusy}
                    onClick={() => setConfirmingArchive(false)}
                  >
                    Volver
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[color:var(--color-line)] px-4 py-3">
          <div>
            {isEdit && !isArchived && !confirmingArchive && (
              <button
                type="button"
                className={BUTTON_DANGER}
                disabled={isBusy}
                onClick={() => setConfirmingArchive(true)}
              >
                Archivar
              </button>
            )}
            {isEdit && isArchived && (
              <button type="button" className={BUTTON_DANGER} disabled={isBusy} onClick={handleRestore}>
                Reactivar
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className={BUTTON_SECONDARY} disabled={isBusy} onClick={() => onClose()}>
              Cancelar
            </button>
            <button type="button" className={BUTTON_PRIMARY} disabled={isBusy} onClick={handleSave}>
              Guardar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
