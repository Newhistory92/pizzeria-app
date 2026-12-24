'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api/errors';
import { useCouponMutations } from '../../lib/marketing/use-marketing';
import type { AdminCouponDto, CreateCouponInput, DiscountType, UpdateCouponInput } from '../../lib/marketing/types';
import { formatCentsForInput, parsePriceToCents } from '../../lib/products/price';
import { parseCostToCents } from '../../lib/stock/cost';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

export interface CouponEditorProps {
  token: string;
  /** `null` = alta. */
  coupon: AdminCouponDto | null;
  /**
   * Nunca se llama con un argumento desde este componente — ver el mismo
   * comentario en `PromotionEditorProps`.
   */
  onClose(partialFailureMessage?: string): void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;

interface FormState {
  code: string;
  discountType: DiscountType;
  /** Texto crudo tal como lo tipeó el usuario — nunca el entero ya parseado. */
  discountPercentText: string;
  /** Texto crudo del monto fijo, en pesos (ver `lib/products/price.ts`). */
  discountAmountText: string;
  /** Texto crudo, opcional: vacío = sin tope. */
  maxDiscountText: string;
  /** Texto crudo, siempre requerido (puede ser "0": sin mínimo). */
  minOrderText: string;
  /** Texto crudo, opcional: vacío = sin límite. */
  usageLimitPerUserText: string;
  /** Texto crudo, opcional: vacío = sin límite. */
  usageLimitTotalText: string;
  /** `YYYY-MM-DD` (de un `<input type="date">`) o `''` = sin definir. */
  validFrom: string;
  validTo: string;
  active: boolean;
}

/** Clave estable para un alta, análoga al `NEW_KEY` de `IngredientEditor`/`ProductEditor`. */
const NEW_KEY = '__new__';

function emptyForm(): FormState {
  return {
    code: '',
    discountType: 'percent',
    discountPercentText: '',
    discountAmountText: '',
    maxDiscountText: '',
    minOrderText: '0',
    usageLimitPerUserText: '',
    usageLimitTotalText: '',
    validFrom: '',
    validTo: '',
    active: true,
  };
}

function formFromCoupon(coupon: AdminCouponDto): FormState {
  return {
    code: coupon.code,
    discountType: coupon.discountType,
    discountPercentText: coupon.discountPercent !== null ? String(coupon.discountPercent) : '',
    discountAmountText: coupon.discountAmountCents !== null ? formatCentsForInput(coupon.discountAmountCents) : '',
    maxDiscountText:
      coupon.maxDiscountAmountCents !== null ? formatCentsForInput(coupon.maxDiscountAmountCents) : '',
    minOrderText: formatCentsForInput(coupon.minOrderAmountCents),
    usageLimitPerUserText: coupon.usageLimitPerUser !== null ? String(coupon.usageLimitPerUser) : '',
    usageLimitTotalText: coupon.usageLimitTotal !== null ? String(coupon.usageLimitTotal) : '',
    // El backend devuelve un datetime ISO completo (`new Date(...).toISOString()`,
    // `promotions-admin.controller.ts`) — el input de fecha sólo necesita los
    // primeros 10 caracteres (`YYYY-MM-DD`).
    validFrom: coupon.validFrom ? coupon.validFrom.slice(0, 10) : '',
    validTo: coupon.validTo ? coupon.validTo.slice(0, 10) : '',
    active: coupon.active,
  };
}

/**
 * `validFrom`/`validTo` viajan como datetime ISO completo, no como la fecha
 * pelada (`"YYYY-MM-DD"`) que entrega el `<input type="date">` — revisión
 * (Important 2): el backend hace `new Date(raw)`, que para una fecha pelada
 * da medianoche UTC. Si las dos puntas usaran esa misma medianoche, un
 * cupón de un solo día (mismo "desde" que "hasta") sería imposible de crear
 * — `validTo` tiene que ser ESTRICTAMENTE posterior a `validFrom`, y las dos
 * fechas iguales dan el mismo instante. Ancla acá "desde" al principio del
 * día elegido y "hasta" al final de ESE MISMO día, siempre en UTC, para que
 * un cupón de un día sea representable y la comparación de arriba sea
 * consistente con lo que de verdad se manda.
 *
 * Ojo: esto NO es una resolución completa de huso horario — el backend
 * resuelve el huso horario real de la tienda sólo para el día comercial
 * (`store-hours.service.ts`, `readTimezone`/`store_settings.timezone`), no
 * para la vigencia de un cupón (`discount-evaluator.service.ts` compara
 * `valid_from`/`valid_to` tal cual contra el momento del pedido, sin ningún
 * ajuste de huso horario). Este editor no tiene forma de conocer ese huso
 * horario configurado (no hay ningún fetch de `store_settings` en el
 * dashboard todavía) — anclar en UTC en vez de en el huso horario real de
 * la tienda dejaba en una tienda en UTC-3 un cupón "hasta el 31/12" vencido
 * desde las 21:00 (hora local) del 30/12 en la versión vieja (`"YYYY-MM-DD"`
 * pelada, interpretada como medianoche UTC del 31). Con el fin de día acá
 * el corte real pasa a las 20:59 (hora local) del 31 en vez de las 21:00
 * del 30 — bastante mejor, pero sigue siendo unas horas antes de la
 * medianoche local real. Arreglar eso del todo requiere que el backend
 * exponga el huso horario de la tienda a este formulario, que es
 * infraestructura nueva fuera del alcance de esta tarea.
 */
function startOfDayIso(dateText: string): string {
  return `${dateText}T00:00:00.000Z`;
}

function endOfDayIso(dateText: string): string {
  return `${dateText}T23:59:59.999Z`;
}

/**
 * Misma regla tipo/valor que `PromotionEditor` (ver su comentario) — se
 * reimplementa acá en vez de importarse porque el brief de esta tarea sólo
 * autoriza crear estos dos archivos de componente, no un módulo compartido
 * nuevo bajo `lib/marketing`.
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

/** Entero positivo opcional (límites de uso): vacío = sin límite (`null`), nunca un error. */
function parseOptionalPositiveInt(text: string): { value: number | null; invalid: boolean } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { value: null, invalid: false };
  }
  if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1) {
    return { value: null, invalid: true };
  }
  return { value: Number(trimmed), invalid: false };
}

/**
 * Modal de alta/edición de un cupón: código, tipo/valor de descuento, tope
 * de descuento, mínimo de pedido, límites de uso, vigencia y activo.
 *
 * Mismo patrón que `PromotionEditor` (mismo comentario sobre
 * `wasPendingRef` para detectar éxito sin un callback de la mutación) — ver
 * ahí para el porqué de cada decisión que comparten los dos editores.
 *
 * El único error que NO se muestra como mensaje general es el 409 de código
 * duplicado: ese error, detectado con `error instanceof ApiError &&
 * error.status === 409` (nunca por el texto del mensaje), se muestra sobre
 * el campo "Código" — es el único error de negocio para el que el diseño
 * pide location específica.
 */
export function CouponEditor({ token, coupon, onClose }: CouponEditorProps) {
  const mutations = useCouponMutations(token);

  const loadKey = coupon?.id ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => (coupon ? formFromCoupon(coupon) : emptyForm()));

  const [codeError, setCodeError] = useState<string | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [maxDiscountError, setMaxDiscountError] = useState<string | null>(null);
  const [minOrderError, setMinOrderError] = useState<string | null>(null);
  const [usageLimitPerUserError, setUsageLimitPerUserError] = useState<string | null>(null);
  const [usageLimitTotalError, setUsageLimitTotalError] = useState<string | null>(null);
  const [validityError, setValidityError] = useState<string | null>(null);

  // Revisión (Important 2): el `PATCH` de cupones del backend trata cada
  // clave de vigencia como "tocada" únicamente si la clave está PRESENTE en
  // el body (`validFromTouched = body?.validFrom !== undefined`,
  // `promotions-admin.controller.ts`) — nunca por si el valor cambió o no.
  // Sin rastrear esto acá, `handleSave` reenviaba siempre las dos fechas en
  // cada edición (aunque el usuario sólo hubiera tocado, por decir,
  // "Activo"), y cada reenvío las reinterpreta como inicio/fin de día en
  // UTC — corriendo en silencio la vigencia real aunque nadie haya tocado
  // una fecha. Arranca en `false` en cada carga (alta o edición de OTRO
  // cupón) y se prende sólo al editar el campo correspondiente.
  const [validFromTouched, setValidFromTouched] = useState(false);
  const [validToTouched, setValidToTouched] = useState(false);

  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setForm(coupon ? formFromCoupon(coupon) : emptyForm());
    setCodeError(null);
    setDiscountError(null);
    setMaxDiscountError(null);
    setMinOrderError(null);
    setUsageLimitPerUserError(null);
    setUsageLimitTotalError(null);
    setValidityError(null);
    setValidFromTouched(false);
    setValidToTouched(false);
  }

  // Ver el comentario de `wasPendingRef` en `PromotionEditor`: mismo patrón,
  // acá también cubre el caso del 409 de código duplicado — ese error queda
  // seteado en `mutations.error`, así que este efecto nunca cierra el modal
  // cuando ocurre.
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !mutations.isPending && !mutations.error) {
      onClose();
    }
    wasPendingRef.current = mutations.isPending;
  }, [mutations.isPending, mutations.error, onClose]);

  const isEdit = coupon !== null;
  const isBusy = mutations.isPending;

  const codeConflictMessage =
    mutations.error instanceof ApiError && mutations.error.status === 409 ? mutations.error.message : null;
  const codeFieldError = codeError ?? codeConflictMessage;
  const saveError =
    codeConflictMessage === null && mutations.error instanceof Error ? mutations.error.message : null;

  function handleSave() {
    const trimmedCode = form.code.trim();
    const codeInvalid = trimmedCode.length < 3 || trimmedCode.length > 32;
    setCodeError(codeInvalid ? 'El código tiene que tener entre 3 y 32 caracteres.' : null);

    const discountResult = validateDiscount(form.discountType, form.discountPercentText, form.discountAmountText);
    setDiscountError(discountResult.error);

    const maxDiscountTrimmed = form.maxDiscountText.trim();
    const maxDiscountCents = maxDiscountTrimmed === '' ? null : parseCostToCents(form.maxDiscountText);
    const maxDiscountInvalid = maxDiscountTrimmed !== '' && maxDiscountCents === null;
    setMaxDiscountError(maxDiscountInvalid ? 'Monto máximo inválido.' : null);

    const minOrderCents = parseCostToCents(form.minOrderText);
    const minOrderInvalid = minOrderCents === null;
    setMinOrderError(minOrderInvalid ? 'Monto mínimo inválido.' : null);

    const usageLimitPerUser = parseOptionalPositiveInt(form.usageLimitPerUserText);
    setUsageLimitPerUserError(usageLimitPerUser.invalid ? 'Tiene que ser un entero mayor a cero.' : null);

    const usageLimitTotal = parseOptionalPositiveInt(form.usageLimitTotalText);
    setUsageLimitTotalError(usageLimitTotal.invalid ? 'Tiene que ser un entero mayor a cero.' : null);

    const validFromTrimmed = form.validFrom.trim();
    const validToTrimmed = form.validTo.trim();
    // Comparación sobre los mismos límites inicio/fin de día que
    // `validFromPayload`/`validToPayload` van a mandar (ver su comentario)
    // — nunca sobre las dos fechas peladas, que haría rechazar un cupón de
    // un solo día (mismo "desde" que "hasta") por iguales.
    let validityInvalid = false;
    if (validFromTrimmed !== '' && validToTrimmed !== '') {
      const fromDate = new Date(startOfDayIso(validFromTrimmed));
      const toDate = new Date(endOfDayIso(validToTrimmed));
      if (
        !Number.isNaN(fromDate.getTime()) &&
        !Number.isNaN(toDate.getTime()) &&
        toDate.getTime() <= fromDate.getTime()
      ) {
        validityInvalid = true;
      }
    }
    setValidityError(validityInvalid ? 'La fecha "hasta" no puede ser anterior a la fecha "desde".' : null);

    if (
      codeInvalid ||
      discountResult.error !== null ||
      maxDiscountInvalid ||
      minOrderInvalid ||
      usageLimitPerUser.invalid ||
      usageLimitTotal.invalid ||
      validityInvalid
    ) {
      return;
    }

    // Inicio del día elegido para "desde", fin de ESE MISMO día para
    // "hasta" (ver el comentario de `startOfDayIso`/`endOfDayIso`) — nunca
    // la fecha pelada tal cual.
    const validFromPayload = validFromTrimmed === '' ? null : startOfDayIso(validFromTrimmed);
    const validToPayload = validToTrimmed === '' ? null : endOfDayIso(validToTrimmed);

    if (coupon === null) {
      const input: CreateCouponInput = {
        code: trimmedCode,
        discountType: form.discountType,
        // Igual que en `PromotionEditor`: `CreateCouponInput` exige las dos
        // claves, así que acá siempre viajan — la que no aplica, en `null`.
        discountPercent: form.discountType === 'percent' ? discountResult.percent : null,
        discountAmountCents: form.discountType === 'fixed' ? discountResult.amountCents : null,
        maxDiscountAmountCents: maxDiscountCents,
        minOrderAmountCents: minOrderCents as number,
        usageLimitPerUser: usageLimitPerUser.value,
        usageLimitTotal: usageLimitTotal.value,
        validFrom: validFromPayload,
        validTo: validToPayload,
        active: form.active,
      };
      mutations.create(input);
    } else {
      const input: UpdateCouponInput = {
        code: trimmedCode,
        discountType: form.discountType,
        maxDiscountAmountCents: maxDiscountCents,
        minOrderAmountCents: minOrderCents as number,
        usageLimitPerUser: usageLimitPerUser.value,
        usageLimitTotal: usageLimitTotal.value,
        active: form.active,
        // Edición: se manda sólo el tipo nuevo y su propio valor — el campo
        // del tipo viejo se omite (no se manda en `null`), el backend ya lo
        // limpia solo al ver el `discountType` nuevo.
        ...(form.discountType === 'percent' ? { discountPercent: discountResult.percent } : {}),
        ...(form.discountType === 'fixed' ? { discountAmountCents: discountResult.amountCents } : {}),
        // Revisión (Important 2): el backend trata `validFrom`/`validTo`
        // como "tocado" sólo si la clave está presente en el body — si el
        // usuario no editó la fecha, la clave se omite por completo, nunca
        // se reenvía el valor actual (eso correría en silencio la vigencia
        // real a medianoche/fin de día UTC en cada edición de cualquier
        // otro campo).
        ...(validFromTouched ? { validFrom: validFromPayload } : {}),
        ...(validToTouched ? { validTo: validToPayload } : {}),
      };
      mutations.update(coupon.id, input);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Editar cupón' : 'Nuevo cupón'}
        className={`flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {isEdit ? 'Editar cupón' : 'Nuevo cupón'}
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
                Código
              </span>
              <input
                type="text"
                aria-label="Código"
                value={form.code}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value }))}
                className={TEXT_INPUT}
              />
              {codeFieldError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {codeFieldError}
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
                Monto máximo de descuento (opcional)
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Monto máximo de descuento"
                value={form.maxDiscountText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, maxDiscountText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {maxDiscountError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {maxDiscountError}
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Monto mínimo de pedido
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Monto mínimo de pedido"
                value={form.minOrderText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, minOrderText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {minOrderError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {minOrderError}
                </span>
              )}
            </label>

            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Límite de usos por usuario (opcional)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Límite de usos por usuario"
                  value={form.usageLimitPerUserText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, usageLimitPerUserText: event.target.value }))}
                  className={TEXT_INPUT}
                />
                {usageLimitPerUserError && (
                  <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {usageLimitPerUserError}
                  </span>
                )}
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Límite de usos total (opcional)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Límite de usos total"
                  value={form.usageLimitTotalText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, usageLimitTotalText: event.target.value }))}
                  className={TEXT_INPUT}
                />
                {usageLimitTotalError && (
                  <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {usageLimitTotalError}
                  </span>
                )}
              </label>
            </div>

            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Válido desde (opcional)
                </span>
                <input
                  type="date"
                  aria-label="Válido desde"
                  value={form.validFrom}
                  disabled={isBusy}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, validFrom: event.target.value }));
                    setValidFromTouched(true);
                  }}
                  className={TEXT_INPUT}
                />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Válido hasta (opcional)
                </span>
                <input
                  type="date"
                  aria-label="Válido hasta"
                  value={form.validTo}
                  disabled={isBusy}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, validTo: event.target.value }));
                    setValidToTouched(true);
                  }}
                  className={TEXT_INPUT}
                />
              </label>
            </div>
            {validityError && (
              <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                {validityError}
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
