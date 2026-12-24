'use client';

import { useEffect, useRef, useState } from 'react';
import { usePromotionMutations } from '../../lib/marketing/use-marketing';
import type {
  AdminPromotionDto,
  CreatePromotionInput,
  DiscountType,
  UpdatePromotionInput,
} from '../../lib/marketing/types';
import { formatCentsForInput, parsePriceToCents } from '../../lib/products/price';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

export interface PromotionEditorProps {
  token: string;
  /** `null` = alta. */
  promotion: AdminPromotionDto | null;
  /**
   * Nunca se llama con un argumento desde este componente — no hay acá
   * ningún guardado en dos pasos (a diferencia de `ProductEditor`/
   * `IngredientEditor`). La firma se mantiene igual a la de esos editores
   * para que un futuro host pueda tratar a todos los editores de modal de
   * forma uniforme.
   */
  onClose(partialFailureMessage?: string): void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;

interface FormState {
  name: string;
  discountType: DiscountType;
  /** Texto crudo tal como lo tipeó el usuario — nunca el entero ya parseado. */
  discountPercentText: string;
  /** Texto crudo del monto fijo, en pesos (ver `lib/products/price.ts`). */
  discountAmountText: string;
  /** Días de la semana separados por coma, 0 (domingo) a 6 (sábado). */
  daysOfWeekText: string;
  startTime: string;
  endTime: string;
  active: boolean;
}

/** Clave estable para un alta, análoga al `NEW_KEY` de `IngredientEditor`/`ProductEditor`. */
const NEW_KEY = '__new__';

function emptyForm(): FormState {
  return {
    name: '',
    discountType: 'percent',
    discountPercentText: '',
    discountAmountText: '',
    daysOfWeekText: '',
    startTime: '',
    endTime: '',
    active: true,
  };
}

/**
 * El backend devuelve `startTime`/`endTime` como salen de una columna
 * Postgres `TIME` — casi siempre `"HH:MM:SS"` (ver `toAdminPromotionDto`) —
 * pero `<input type="time">` sólo entiende y sólo emite `"HH:MM"`. Sin esta
 * normalización, precargar el form con el valor crudo del backend y después
 * cambiar SÓLO uno de los dos campos (el otro queda intacto, con segundos)
 * deja la franja en dos formatos distintos; la comparación de igualdad de
 * `handleSave` (revisión Important 1) los ve como "distintos" aunque
 * representen la misma hora, así que una franja en verdad ambigua
 * (`"18:00:00"` contra `"18:00"`) se cuela hasta el backend y recién ahí
 * cae con un 400 — en vez de bloquearse acá, como pide el diseño.
 */
function normalizeTimeForInput(time: string): string {
  return time.slice(0, 5);
}

function formFromPromotion(promotion: AdminPromotionDto): FormState {
  return {
    name: promotion.name,
    discountType: promotion.discountType,
    discountPercentText: promotion.discountPercent !== null ? String(promotion.discountPercent) : '',
    discountAmountText:
      promotion.discountAmountCents !== null ? formatCentsForInput(promotion.discountAmountCents) : '',
    daysOfWeekText: promotion.daysOfWeek.join(','),
    startTime: normalizeTimeForInput(promotion.startTime),
    endTime: normalizeTimeForInput(promotion.endTime),
    active: promotion.active,
  };
}

/**
 * Valida y parsea la combinación tipo/valor del descuento — misma regla para
 * promociones y cupones (diseño, Task 12): `percent` exige un entero 1-100,
 * `fixed` un monto fijo entero mayor a cero (`parsePriceToCents`, que ya
 * rechaza 0 y negativos), `free_delivery` no usa ninguno de los dos.
 */
function validateDiscount(
  type: DiscountType,
  percentText: string,
  amountText: string,
): { percent: number | null; amountCents: number | null; error: string | null } {
  if (type === 'percent') {
    const trimmed = percentText.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { percent: null, amountCents: null, error: 'El porcentaje tiene que ser un entero entre 1 y 100.' };
    }
    const value = Number(trimmed);
    if (value < 1 || value > 100) {
      return { percent: null, amountCents: null, error: 'El porcentaje tiene que ser un entero entre 1 y 100.' };
    }
    return { percent: value, amountCents: null, error: null };
  }
  if (type === 'fixed') {
    const cents = parsePriceToCents(amountText);
    if (cents === null) {
      return { percent: null, amountCents: null, error: 'El monto fijo tiene que ser un número entero mayor a cero.' };
    }
    return { percent: null, amountCents: cents, error: null };
  }
  return { percent: null, amountCents: null, error: null };
}

/**
 * Parsea "Días de la semana" (texto separado por coma) a un array de enteros
 * 0 (domingo) a 6 (sábado), sin repetidos y no vacío — las tres reglas que
 * pide el diseño (Task 12). El texto, no un grupo de checkboxes, es a
 * propósito: mismo patrón que el resto de este codebase (`minStockText`,
 * `quantityText`, etc.) de guardar lo tipeado tal cual y parsear recién al
 * guardar — y es lo que hace observable "rechaza días repetidos" desde un
 * test, algo que un grupo de checkboxes no podría producir.
 */
function parseDaysOfWeek(text: string): { days: number[] | null; error: string | null } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { days: null, error: 'Elegí al menos un día de la semana.' };
  }
  const parts = trimmed.split(',').map((part) => part.trim());
  const days: number[] = [];
  for (const part of parts) {
    if (!/^[0-6]$/.test(part)) {
      return { days: null, error: 'Los días van del 0 (domingo) al 6 (sábado), separados por coma.' };
    }
    days.push(Number(part));
  }
  if (new Set(days).size !== days.length) {
    return { days: null, error: 'No repitas un mismo día.' };
  }
  return { days, error: null };
}

/**
 * Modal de alta/edición de una promoción: nombre, tipo/valor de descuento,
 * días de la semana, franja horaria y activo.
 *
 * Mismo patrón visual y de errores que `IngredientEditor`/`ProductEditor`
 * (telón `--surface-scrim` + panel `SURFACE_RAISED`, errores `role="alert"`
 * con los tokens del sistema de diseño). Usa `usePromotionMutations` (Task
 * 8) en vez de un `useMutation` propio — como ese hook no expone un callback
 * de éxito, el cierre del modal se detecta comparando `isPending` entre
 * renders (ver `wasPendingRef` más abajo): si dejó de estar pendiente y no
 * quedó ningún error, el guardado fue exitoso.
 */
export function PromotionEditor({ token, promotion, onClose }: PromotionEditorProps) {
  const mutations = usePromotionMutations(token);

  const loadKey = promotion?.id ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => (promotion ? formFromPromotion(promotion) : emptyForm()));

  const [nameError, setNameError] = useState<string | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [daysError, setDaysError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);

  // Patrón "ajustar estado durante el render" (mismo que `IngredientEditor`):
  // al pasar de alta a edición (u otra promoción) el form se reinicia una
  // sola vez. Un refetch posterior de la MISMA promoción mientras el modal
  // sigue abierto no lo vuelve a pisar, porque `loadedKey` ya quedó en ese
  // valor.
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setForm(promotion ? formFromPromotion(promotion) : emptyForm());
    setNameError(null);
    setDiscountError(null);
    setDaysError(null);
    setTimeError(null);
  }

  // `usePromotionMutations` no expone un callback de éxito (sólo
  // `isPending`/`error`) — este efecto detecta el éxito comparando el
  // `isPending` del render anterior: si ESTABA pendiente y ahora no lo está
  // y no quedó ningún error, el guardado resolvió bien. Un guardado fallido
  // deja `mutations.error` seteado, así que este efecto nunca llama a
  // `onClose` en ese caso — el modal queda abierto con `saveError` visible.
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !mutations.isPending && !mutations.error) {
      onClose();
    }
    wasPendingRef.current = mutations.isPending;
  }, [mutations.isPending, mutations.error, onClose]);

  const isEdit = promotion !== null;
  const isBusy = mutations.isPending;
  const saveError = mutations.error instanceof Error ? mutations.error.message : null;

  function handleSave() {
    const trimmedName = form.name.trim();
    const nameInvalid = trimmedName === '';
    setNameError(nameInvalid ? 'El nombre es obligatorio.' : null);

    const discountResult = validateDiscount(form.discountType, form.discountPercentText, form.discountAmountText);
    setDiscountError(discountResult.error);

    const daysResult = parseDaysOfWeek(form.daysOfWeekText);
    setDaysError(daysResult.error);

    const timeMissing = form.startTime.trim() === '' || form.endTime.trim() === '';
    // `normalizeTimeForInput` acá también, no sólo al precargar (revisión
    // Important 1): defensa en profundidad para que esta comparación nunca
    // dependa de que las dos claves del form hayan pasado por el mismo
    // camino de carga — compara siempre dos valores "HH:MM".
    const timeEqual =
      !timeMissing && normalizeTimeForInput(form.startTime) === normalizeTimeForInput(form.endTime);
    setTimeError(
      timeMissing
        ? 'Definí la hora de inicio y la hora de fin.'
        : timeEqual
          ? 'La hora de inicio tiene que ser distinta de la hora de fin.'
          : null,
    );

    if (nameInvalid || discountResult.error !== null || daysResult.error !== null || timeMissing || timeEqual) {
      return;
    }

    const days = daysResult.days as number[];

    if (promotion === null) {
      const input: CreatePromotionInput = {
        name: trimmedName,
        discountType: form.discountType,
        // `percent`/`fixed` son requeridos por `CreatePromotionInput` — acá
        // siempre viajan los dos, el que no aplica como `null` explícito
        // (nunca se puede omitir la clave: el tipo no la hace opcional).
        discountPercent: form.discountType === 'percent' ? discountResult.percent : null,
        discountAmountCents: form.discountType === 'fixed' ? discountResult.amountCents : null,
        daysOfWeek: days,
        startTime: form.startTime,
        endTime: form.endTime,
        active: form.active,
      };
      mutations.create(input);
    } else {
      const input: UpdatePromotionInput = {
        name: trimmedName,
        discountType: form.discountType,
        daysOfWeek: days,
        startTime: form.startTime,
        endTime: form.endTime,
        active: form.active,
        // Edición: `UpdatePromotionInput` es `Partial`, así que acá alcanza
        // con mandar el tipo nuevo y su propio valor — el campo del tipo
        // viejo directamente no viaja (se omite la clave, no se manda en
        // `null`), porque el backend ya lo deja en null al cambiar el tipo.
        ...(form.discountType === 'percent' ? { discountPercent: discountResult.percent } : {}),
        ...(form.discountType === 'fixed' ? { discountAmountCents: discountResult.amountCents } : {}),
      };
      mutations.update(promotion.id, input);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Editar promoción' : 'Nueva promoción'}
        className={`flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {isEdit ? 'Editar promoción' : 'Nueva promoción'}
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
                Tipo de descuento
              </span>
              <select
                aria-label="Tipo de descuento"
                value={form.discountType}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, discountType: event.target.value as DiscountType }))}
                className={TEXT_INPUT}
              >
                <option value="percent">Porcentaje</option>
                <option value="fixed">Monto fijo</option>
                <option value="free_delivery">Envío gratis</option>
              </select>
            </label>

            {form.discountType === 'percent' && (
              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Porcentaje de descuento
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Porcentaje de descuento"
                  value={form.discountPercentText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, discountPercentText: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>
            )}

            {form.discountType === 'fixed' && (
              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Monto fijo
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Monto fijo"
                  value={form.discountAmountText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, discountAmountText: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>
            )}

            {discountError && (
              <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                {discountError}
              </span>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Días de la semana
              </span>
              <input
                type="text"
                aria-label="Días de la semana"
                value={form.daysOfWeekText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, daysOfWeekText: event.target.value }))}
                className={TEXT_INPUT}
              />
              <span className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-secondary)]">
                0 = domingo, 6 = sábado, separados por coma. Ej: 1,2,3,4,5
              </span>
              {daysError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {daysError}
                </span>
              )}
            </label>

            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Hora de inicio
                </span>
                <input
                  type="time"
                  aria-label="Hora de inicio"
                  value={form.startTime}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, startTime: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Hora de fin
                </span>
                <input
                  type="time"
                  aria-label="Hora de fin"
                  value={form.endTime}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, endTime: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>
            </div>
            {timeError && (
              <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                {timeError}
              </span>
            )}

            <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
              <input
                type="checkbox"
                aria-label="Activo"
                checked={form.active}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, active: event.target.checked }))}
              />
              Activo
            </label>

            {saveError && (
              <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                {saveError}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[color:var(--color-line)] px-4 py-3">
          <button type="button" className={BUTTON_SECONDARY} disabled={isBusy} onClick={() => onClose()}>
            Cancelar
          </button>
          <button type="button" className={BUTTON_PRIMARY} disabled={isBusy} onClick={handleSave}>
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
