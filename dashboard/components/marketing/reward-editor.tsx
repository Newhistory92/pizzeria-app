'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CRUSTS_KEY, useRewardMutations } from '../../lib/marketing/use-marketing';
import { fetchCrusts } from '../../lib/marketing/api';
import { fetchProducts, fetchSizes } from '../../lib/products/api';
import type { AdminLoyaltyRewardDto, CreateRewardInput, UpdateRewardInput } from '../../lib/marketing/types';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

export interface RewardEditorProps {
  token: string;
  /** `null` = alta. */
  reward: AdminLoyaltyRewardDto | null;
  /**
   * Nunca se llama con un argumento desde este componente — mismo comentario
   * que `PromotionEditorProps`/`CouponEditorProps`.
   */
  onClose(partialFailureMessage?: string): void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;

interface FormState {
  name: string;
  description: string;
  /** Texto crudo tal como lo tipeó el usuario — nunca el entero ya parseado. */
  stampsRequiredText: string;
  productId: string;
  sizeId: string;
  crustId: string;
  active: boolean;
}

/** Clave estable para un alta, análoga al `NEW_KEY` de `PromotionEditor`/`CouponEditor`. */
const NEW_KEY = '__new__';

function emptyForm(): FormState {
  return {
    name: '',
    description: '',
    stampsRequiredText: '',
    productId: '',
    sizeId: '',
    crustId: '',
    active: true,
  };
}

function formFromReward(reward: AdminLoyaltyRewardDto): FormState {
  return {
    name: reward.name,
    description: reward.description,
    stampsRequiredText: String(reward.stampsRequired),
    // El tipo del DTO admite `null` (datos legados) pero el backend exige
    // los tres campos para crear/mandar un valor nuevo — acá se traduce a
    // `''`, que el select ya trata como "sin elegir" (mismo placeholder
    // deshabilitado que `ProductEditor` usa para `categoryId`).
    productId: reward.productId ?? '',
    sizeId: reward.sizeId ?? '',
    crustId: reward.crustId ?? '',
    active: reward.active,
  };
}

/**
 * Entero mayor a cero, SIEMPRE requerido — mismo helper que `ComboEditor`
 * (se reimplementa acá en vez de importarse por el mismo motivo que
 * `CouponEditor` reimplementa `validateDiscount`: el brief de esta tarea
 * sólo autoriza crear estos dos archivos de componente, no un módulo
 * compartido nuevo).
 */
function parseRequiredPositiveInt(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return value >= 1 ? value : null;
}

/**
 * Revisión (Important 4, mismo motivo que en `ComboEditor` — ver su
 * comentario): `fetchProducts`/`fetchSizes`/`fetchCrusts` no traen lo que ya
 * no existe (p. ej. un producto borrado lógicamente). Si el id guardado del
 * premio no tiene ningún `<option>` que lo matchee, el navegador cae solo al
 * primer `<option>` real — este fallback explícito evita esa sustitución
 * silenciosa.
 */
function unavailableOption(
  ready: boolean,
  selectedId: string,
  options: ReadonlyArray<{ id: string }>,
  label: string,
) {
  if (!ready || selectedId === '' || options.some((option) => option.id === selectedId)) {
    return null;
  }
  return (
    <option value={selectedId} disabled>
      {label}
    </option>
  );
}

/**
 * Modal de alta/edición de un premio de fidelidad: nombre, descripción,
 * sellos requeridos, producto/tamaño/masa canjeables y activo.
 *
 * Mismo patrón que `PromotionEditor`/`CouponEditor` para el modal en sí
 * (remontaje por `loadKey`/`loadedKey`, éxito vía `wasPendingRef`) — ver
 * esos componentes para el porqué. A diferencia de `ComboEditor`, acá NO
 * hace falta una detección de "nada cambió": `createReward`/`updateReward`
 * SÍ tienen la guarda de "body sin campos reconocidos" (ver
 * `promotions-admin.controller.ts`), así que un guardado sin cambios reales
 * puede seguir apoyándose en el 400 del backend como cualquiera de los
 * otros dos ABM de ese controller.
 *
 * La única validación local propia de este formulario es la del par (masa,
 * tamaño) contra los precios reales de `GET /admin/crusts` (Task 3) — es lo
 * ÚNICO que se puede pre-validar sin pegarle al backend: los otros dos
 * motivos de `assertRewardPriceable` (producto inexistente/inactivo/
 * borrado, grupo de modificadores obligatorio) necesitan datos que hoy no
 * viajan al dashboard, así que si vuelven del backend se muestran TAL CUAL
 * vienen (`saveError`, igual que el resto de los editores de este dominio),
 * nunca parafraseados ni reescritos.
 *
 * Revisión (Important 3): `updateReward` corre `assertRewardPriceable` cada
 * vez que CUALQUIERA de `productId`/`sizeId`/`crustId` está presente en el
 * body (`tripleTouched` en `promotions-admin.controller.ts`) — manda SIEMPRE
 * los tres, como se hacía antes de esta revisión, significaba que ni
 * siquiera destildar "Activo" o renombrar el premio se podía guardar si el
 * producto dejó de ser canjeable después de creado (se pausó, se borró, o
 * ganó un grupo de modificadores obligatorio) — justo el caso en que más
 * hace falta poder apagarlo. `productTouched`/`sizeTouched`/`crustTouched`
 * (mismo patrón que `validFromTouched`/`validToTouched` de `CouponEditor`)
 * rastrean si el usuario tocó alguno de los tres selects EN ESTA sesión de
 * edición; la tripleta (y su pre-validación local de precio) sólo viaja si
 * alguno de los tres cambió. En alta no hace falta rastrear nada: los tres
 * son siempre obligatorios ahí, así que `tripleTouched` es simplemente
 * `true`.
 */
export function RewardEditor({ token, reward, onClose }: RewardEditorProps) {
  const mutations = useRewardMutations(token);

  const productsQuery = useQuery({
    queryKey: ['products'],
    queryFn: () => fetchProducts(token),
    enabled: token !== '',
  });
  const sizesQuery = useQuery({
    queryKey: ['sizes'],
    queryFn: () => fetchSizes(token),
    enabled: token !== '',
  });
  const crustsQuery = useQuery({
    queryKey: CRUSTS_KEY,
    queryFn: () => fetchCrusts(token),
    enabled: token !== '',
  });

  const products = productsQuery.data ?? [];
  const sizes = sizesQuery.data ?? [];
  const crusts = crustsQuery.data ?? [];
  const catalogReady =
    productsQuery.data !== undefined && sizesQuery.data !== undefined && crustsQuery.data !== undefined;

  const loadKey = reward?.id ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => (reward ? formFromReward(reward) : emptyForm()));

  const [nameError, setNameError] = useState<string | null>(null);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);
  const [stampsError, setStampsError] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);

  // Ver el comentario grande de la función (revisión Important 3): sólo
  // importan en edición — en alta la tripleta es siempre obligatoria, sin
  // importar estos flags.
  const [productTouched, setProductTouched] = useState(false);
  const [sizeTouched, setSizeTouched] = useState(false);
  const [crustTouched, setCrustTouched] = useState(false);

  // Patrón "ajustar estado durante el render" (mismo que `PromotionEditor`):
  // al pasar de alta a edición (u otro premio) el form se reinicia una sola
  // vez.
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setForm(reward ? formFromReward(reward) : emptyForm());
    setNameError(null);
    setDescriptionError(null);
    setStampsError(null);
    setSelectionError(null);
    setPairError(null);
    setProductTouched(false);
    setSizeTouched(false);
    setCrustTouched(false);
  }

  // Segundo ajuste de estado durante el render: en ALTA, apenas el catálogo
  // termina de cargar, completa los tres selects con la primera opción
  // disponible de cada uno — nunca deja al usuario con el placeholder vacío
  // sin que haya tocado nada. Sólo corre una vez (el `form.productId === ''`
  // deja de ser cierto apenas se aplica), y nunca en edición (un premio
  // editado ya trae sus propios ids desde `formFromReward`).
  if (
    reward === null &&
    catalogReady &&
    form.productId === '' &&
    products.length > 0 &&
    sizes.length > 0 &&
    crusts.length > 0
  ) {
    setForm((prev) => ({ ...prev, productId: products[0].id, sizeId: sizes[0].id, crustId: crusts[0].id }));
  }

  // Ver el comentario de `wasPendingRef` en `PromotionEditor`: mismo patrón.
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !mutations.isPending && !mutations.error) {
      onClose();
    }
    wasPendingRef.current = mutations.isPending;
  }, [mutations.isPending, mutations.error, onClose]);

  const isEdit = reward !== null;
  const isBusy = mutations.isPending;
  const saveError = mutations.error instanceof Error ? mutations.error.message : null;

  function handleSave() {
    const trimmedName = form.name.trim();
    const nameInvalid = trimmedName === '';
    setNameError(nameInvalid ? 'El nombre es obligatorio.' : null);

    const trimmedDescription = form.description.trim();
    const descriptionInvalid = trimmedDescription === '';
    setDescriptionError(descriptionInvalid ? 'La descripción es obligatoria.' : null);

    const stampsRequired = parseRequiredPositiveInt(form.stampsRequiredText);
    const stampsInvalid = stampsRequired === null;
    setStampsError(stampsInvalid ? 'Los sellos requeridos tienen que ser un entero mayor a cero.' : null);

    // Ver el comentario grande de la función (revisión Important 3): en
    // alta la tripleta siempre es obligatoria; en edición, sólo si el
    // usuario tocó alguno de los tres selects en esta sesión — si no tocó
    // ninguno, ni se valida ni se manda, igual que `updateReward` no la
    // re-valida cuando el `PATCH` no la toca.
    const tripleTouched = reward === null || productTouched || sizeTouched || crustTouched;

    const selectionInvalid =
      tripleTouched && (form.productId === '' || form.sizeId === '' || form.crustId === '');
    setSelectionError(selectionInvalid ? 'Elegí producto, tamaño y masa.' : null);

    // Pre-validación local del par (masa, tamaño) contra los precios reales
    // de `GET /admin/crusts` — ver el comentario grande de la función sobre
    // por qué esto es lo único que se puede chequear acá, y por qué sólo
    // corre cuando la tripleta está tocada.
    let pairInvalid = false;
    if (tripleTouched && !selectionInvalid) {
      const crust = crusts.find((candidate) => candidate.id === form.crustId);
      const hasPrice = crust ? crust.prices.some((price) => price.sizeId === form.sizeId) : false;
      pairInvalid = !hasPrice;
    }
    setPairError(pairInvalid ? 'No hay precio para esta combinación de masa y tamaño.' : null);

    if (nameInvalid || descriptionInvalid || stampsInvalid || selectionInvalid || pairInvalid) {
      return;
    }

    if (reward === null) {
      const input: CreateRewardInput = {
        name: trimmedName,
        stampsRequired: stampsRequired as number,
        description: trimmedDescription,
        productId: form.productId,
        sizeId: form.sizeId,
        crustId: form.crustId,
        active: form.active,
      };
      mutations.create(input);
    } else {
      const input: UpdateRewardInput = {
        name: trimmedName,
        stampsRequired: stampsRequired as number,
        description: trimmedDescription,
        active: form.active,
        // La tripleta viaja completa (nunca sólo el campo tocado: el
        // backend no soporta un diff parcial de "cuál de los tres cambió",
        // sólo "¿está presente o no?") pero SÓLO si `tripleTouched` — si no,
        // la clave se omite por completo, para no disparar
        // `assertRewardPriceable` de nuevo sobre un premio cuyo
        // producto/tamaño/masa el usuario ni tocó.
        ...(tripleTouched ? { productId: form.productId, sizeId: form.sizeId, crustId: form.crustId } : {}),
      };
      mutations.update(reward.id, input);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Editar premio' : 'Nuevo premio'}
        className={`flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {isEdit ? 'Editar premio' : 'Nuevo premio'}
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
                Descripción
              </span>
              <input
                type="text"
                aria-label="Descripción"
                value={form.description}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
                className={TEXT_INPUT}
              />
              {descriptionError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {descriptionError}
                </span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Sellos requeridos
              </span>
              <input
                type="text"
                inputMode="numeric"
                aria-label="Sellos requeridos"
                value={form.stampsRequiredText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, stampsRequiredText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {stampsError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {stampsError}
                </span>
              )}
            </label>

            {!catalogReady && (
              <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
                Cargando catálogo…
              </p>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Producto
              </span>
              <select
                aria-label="Producto"
                value={form.productId}
                disabled={isBusy}
                onChange={(event) => {
                  setForm((prev) => ({ ...prev, productId: event.target.value }));
                  setProductTouched(true);
                }}
                className={TEXT_INPUT}
              >
                <option value="" disabled>
                  Elegir producto
                </option>
                {unavailableOption(catalogReady, form.productId, products, 'Producto no disponible')}
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Tamaño
                </span>
                <select
                  aria-label="Tamaño"
                  value={form.sizeId}
                  disabled={isBusy}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, sizeId: event.target.value }));
                    setSizeTouched(true);
                  }}
                  className={TEXT_INPUT}
                >
                  <option value="" disabled>
                    Elegir tamaño
                  </option>
                  {unavailableOption(catalogReady, form.sizeId, sizes, 'Tamaño no disponible')}
                  {sizes.map((size) => (
                    <option key={size.id} value={size.id}>
                      {size.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Masa
                </span>
                <select
                  aria-label="Masa"
                  value={form.crustId}
                  disabled={isBusy}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, crustId: event.target.value }));
                    setCrustTouched(true);
                  }}
                  className={TEXT_INPUT}
                >
                  <option value="" disabled>
                    Elegir masa
                  </option>
                  {unavailableOption(catalogReady, form.crustId, crusts, 'Masa no disponible')}
                  {crusts.map((crust) => (
                    <option key={crust.id} value={crust.id}>
                      {crust.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {selectionError && (
              <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                {selectionError}
              </span>
            )}
            {pairError && (
              <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                {pairError}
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
          <button type="button" className={BUTTON_PRIMARY} disabled={isBusy || !catalogReady} onClick={handleSave}>
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
