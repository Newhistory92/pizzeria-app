'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CRUSTS_KEY, useComboMutations } from '../../lib/marketing/use-marketing';
import { fetchCrusts } from '../../lib/marketing/api';
import { fetchProducts, fetchSizes } from '../../lib/products/api';
import type { AdminComboDto, AdminComboItemDto, CreateComboInput, UpdateComboInput } from '../../lib/marketing/types';
import { formatCentsForInput, parsePriceToCents } from '../../lib/products/price';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

export interface ComboEditorProps {
  token: string;
  /** `null` = alta. */
  combo: AdminComboDto | null;
  /**
   * Nunca se llama con un argumento desde este componente — mismo comentario
   * que `PromotionEditorProps`/`CouponEditorProps`.
   */
  onClose(partialFailureMessage?: string): void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

interface ComboItemRowState {
  /** Sólo para la `key` de React — nunca viaja al backend ni participa de ninguna comparación de contenido. */
  rowKey: string;
  productId: string;
  sizeId: string;
  crustId: string;
  /** Texto crudo tal como lo tipeó el usuario — nunca el entero ya parseado. */
  quantityText: string;
}

interface FormState {
  name: string;
  /** Texto crudo del precio, en pesos (`lib/products/price.ts`). */
  priceText: string;
  active: boolean;
  items: ComboItemRowState[];
}

/** Clave estable para un alta, análoga al `NEW_KEY` de `PromotionEditor`/`CouponEditor`. */
const NEW_KEY = '__new__';

let rowKeySeq = 0;
function nextRowKey(): string {
  rowKeySeq += 1;
  return `combo-item-${rowKeySeq}`;
}

function emptyForm(): FormState {
  return { name: '', priceText: '', active: true, items: [] };
}

function formFromCombo(combo: AdminComboDto): FormState {
  return {
    name: combo.name,
    priceText: formatCentsForInput(combo.priceCents),
    active: combo.active,
    items: combo.items.map((item) => ({
      rowKey: nextRowKey(),
      productId: item.productId,
      sizeId: item.sizeId,
      crustId: item.crustId,
      quantityText: String(item.quantity),
    })),
  };
}

/**
 * Entero mayor a cero, SIEMPRE requerido — a diferencia de
 * `parseOptionalPositiveInt` de `CouponEditor` (vacío = sin límite), acá
 * vacío también es inválido: la cantidad de un ítem de combo nunca es
 * opcional.
 */
function parseRequiredPositiveInt(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return value >= 1 ? value : null;
}

interface ComboItemPayload {
  productId: string;
  sizeId: string;
  crustId: string;
  /** `null` = la cantidad tipeada todavía no parsea a un entero válido. */
  quantity: number | null;
}

function itemsPayloadFromRows(rows: ComboItemRowState[]): ComboItemPayload[] {
  return rows.map((row) => ({
    productId: row.productId,
    sizeId: row.sizeId,
    crustId: row.crustId,
    quantity: parseRequiredPositiveInt(row.quantityText),
  }));
}

/**
 * Revisión (Important 2): cada "+ agregar ítem" arranca con el mismo primer
 * producto/tamaño/masa por defecto — si dos filas quedan con la MISMA
 * tupla completa (producto, tamaño, masa) sin tocar nada más que la
 * cantidad, el `INSERT` choca contra el índice único
 * `UQ_combo_items_combo_product_size_crust` (`1796700000000-marketing.ts`)
 * y ni `createCombo` ni `updateCombo` lo atrapan antes — sale como un 500
 * crudo. Esto se chequea por tupla completa, nunca por `productId` solo: el
 * mismo producto dos veces con una masa DISTINTA sigue siendo válido (ver
 * el test "permite el mismo producto dos veces en masas distintas").
 */
function hasDuplicateItemTuple(items: ComboItemPayload[]): boolean {
  const tupleKeys = items.map((item) => `${item.productId}::${item.sizeId}::${item.crustId}`);
  return new Set(tupleKeys).size !== tupleKeys.length;
}

/**
 * Revisión (requisito del spec que había quedado sin hacer): el diseño pide
 * `GET /admin/crusts` justamente para que los formularios de premio Y de
 * combo puedan pre-validar el par (masa, tamaño) — `RewardEditor` ya lo
 * hacía, acá faltaba el equivalente por ítem. Mismo criterio que ahí: ¿la
 * masa elegida tiene, en `prices`, una entrada para el tamaño elegido?
 */
function itemHasMissingPrice(item: ComboItemPayload, crusts: ReadonlyArray<{ id: string; prices: ReadonlyArray<{ sizeId: string }> }>): boolean {
  const crust = crusts.find((candidate) => candidate.id === item.crustId);
  return !(crust && crust.prices.some((price) => price.sizeId === item.sizeId));
}

/**
 * Revisión (Important 4): `fetchProducts`/`fetchSizes`/`fetchCrusts` no
 * traen lo que ya no existe (p. ej. un producto borrado lógicamente) — si
 * el id guardado en un ítem no tiene ningún `<option>` que lo matchee, el
 * navegador cae solo al primer `<option>` real del `<select>`, mostrando
 * (y, si se guarda sin tocar ese campo, MANDANDO) un valor distinto del que
 * de verdad está guardado, sin que el admin pueda notarlo. Esta opción
 * explícita y deshabilitada evita esa sustitución silenciosa: el `<select>`
 * sigue mostrando el id guardado, con una etiqueta que deja clara su
 * situación, en vez de mentir con una opción real cualquiera. Sólo se
 * ofrece una vez que el catálogo terminó de cargar (`ready`) — mientras
 * sigue en vuelo, `options` todavía está vacío por estar cargando, no por
 * faltar de verdad.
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
 * Snapshot comparable de un combo — mismas claves y mismo orden tanto si
 * viene de `AdminComboDto` (línea de base, armada una sola vez al cargar)
 * como si viene del form actual (recalculada en cada render). Es el insumo
 * de `isUnchanged` más abajo: comparar esto con `JSON.stringify` compara
 * VALORES reales (nombre, precio en centavos, activo, ítems uno a uno), no
 * una bandera "¿tocó algo?" que podría quedar mal sincronizada si el
 * usuario borra y vuelve a tipear exactamente lo mismo.
 */
interface ComboSnapshot {
  name: string;
  priceCents: number | null;
  active: boolean;
  items: ComboItemPayload[];
}

function snapshotFromCombo(combo: AdminComboDto): ComboSnapshot {
  return {
    name: combo.name,
    priceCents: combo.priceCents,
    active: combo.active,
    items: combo.items.map((item) => ({
      productId: item.productId,
      sizeId: item.sizeId,
      crustId: item.crustId,
      quantity: item.quantity,
    })),
  };
}

function snapshotFromForm(form: FormState): ComboSnapshot {
  return {
    name: form.name.trim(),
    priceCents: parsePriceToCents(form.priceText),
    active: form.active,
    items: itemsPayloadFromRows(form.items),
  };
}

/**
 * Modal de alta/edición de un combo: nombre, precio, activo y la lista de
 * ítems (producto, tamaño, masa, cantidad).
 *
 * Mismo patrón que `PromotionEditor`/`CouponEditor` (modal, remontaje por
 * `loadKey`/`loadedKey`, detección de éxito vía `wasPendingRef` porque
 * `useComboMutations` no expone un callback propio) — ver esos componentes
 * para el porqué de cada decisión que comparten. La diferencia real de este
 * editor es el catálogo que necesita para los selectores de cada ítem
 * (productos, tamaños, masas con sus precios): a diferencia de
 * `ProductEditor`, que los recibe por props porque su pantalla dueña
 * (`/productos`) ya los pedía igual, acá no hay ninguna pantalla que los
 * pida de antes — así que este componente los fetchea por su cuenta con
 * `useQuery`, usando las mismas claves (`['products']`, `['sizes']`,
 * `CRUSTS_KEY`) que ya usa el resto del dashboard, para compartir caché con
 * quien sea que los haya pedido antes.
 *
 * El guardado vacío (ver `isUnchanged`) es la pieza que no tiene análogo en
 * los otros tres editores de este dominio: `CatalogAdminController.
 * updateCombo` no tiene la guarda de "body sin campos reconocidos" que sí
 * tienen promociones/cupones/premios — un `PATCH` vacío cae a los valores
 * actuales, corre el `UPDATE` y devuelve 200 igual, sin avisar nada. Este
 * formulario tiene que impedir ese guardado por su cuenta: `isUnchanged` se
 * computa en cada render (nunca sólo dentro de `handleSave`) para poder
 * mostrar el aviso y deshabilitar "Guardar" de forma reactiva, sin depender
 * de que el usuario llegue a apretarlo.
 */
export function ComboEditor({ token, combo, onClose }: ComboEditorProps) {
  const mutations = useComboMutations(token);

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

  const loadKey = combo?.id ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => (combo ? formFromCombo(combo) : emptyForm()));
  const [snapshot, setSnapshot] = useState<ComboSnapshot | null>(() => (combo ? snapshotFromCombo(combo) : null));

  const [nameError, setNameError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [itemsError, setItemsError] = useState<string | null>(null);

  /**
   * Finding 4 (revisión final del branch completo): `updateCombo` sólo
   * valida y reemplaza `items` cuando `body.items !== undefined`
   * (`catalog-admin.controller.ts`) — igual que `tripleTouched` en
   * `RewardEditor`/`validFromTouched`+`validToTouched` en `CouponEditor`,
   * esto rastrea si el admin tocó de verdad la lista de ítems EN ESTA
   * sesión de edición (agregó/quitó una fila, o cambió producto/tamaño/
   * masa/cantidad de alguna). Arranca en `false` en cada carga (alta o
   * edición de OTRO combo). En ALTA no importa: `items` siempre es
   * obligatorio y siempre viaja, sin importar este flag (ver `isItemsTouched`
   * más abajo).
   */
  const [itemsTouched, setItemsTouched] = useState(false);

  // Patrón "ajustar estado durante el render" (mismo que `PromotionEditor`):
  // al pasar de alta a edición (u otro combo) el form se reinicia una sola
  // vez.
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setForm(combo ? formFromCombo(combo) : emptyForm());
    setSnapshot(combo ? snapshotFromCombo(combo) : null);
    setNameError(null);
    setPriceError(null);
    setItemsError(null);
    setItemsTouched(false);
  }

  // Ver el comentario de `wasPendingRef` en `PromotionEditor`: mismo patrón.
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !mutations.isPending && !mutations.error) {
      onClose();
    }
    wasPendingRef.current = mutations.isPending;
  }, [mutations.isPending, mutations.error, onClose]);

  const isEdit = combo !== null;
  const isBusy = mutations.isPending;
  const saveError = mutations.error instanceof Error ? mutations.error.message : null;

  // Ver el comentario grande de la función sobre por qué esto hace falta
  // sólo acá (y no en los otros tres editores de este dominio).
  const isUnchanged = isEdit && snapshot !== null && JSON.stringify(snapshotFromForm(form)) === JSON.stringify(snapshot);

  function handleAddItem() {
    setItemsTouched(true);
    setForm((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          rowKey: nextRowKey(),
          productId: products[0]?.id ?? '',
          sizeId: sizes[0]?.id ?? '',
          crustId: crusts[0]?.id ?? '',
          quantityText: '1',
        },
      ],
    }));
  }

  function handleRemoveItem(rowKey: string) {
    setItemsTouched(true);
    setForm((prev) => ({ ...prev, items: prev.items.filter((row) => row.rowKey !== rowKey) }));
  }

  function handleItemChange(rowKey: string, patch: Partial<Omit<ComboItemRowState, 'rowKey'>>) {
    setItemsTouched(true);
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row) => (row.rowKey === rowKey ? { ...row, ...patch } : row)),
    }));
  }

  function handleSave() {
    // Defensa en profundidad: el botón ya queda deshabilitado mientras esto
    // sea cierto (ver el `disabled` de "Guardar" más abajo), pero este
    // `return` cubre igual cualquier forma de disparar `handleSave` sin
    // pasar por ese botón.
    if (isUnchanged) {
      return;
    }

    const trimmedName = form.name.trim();
    const nameInvalid = trimmedName === '';
    setNameError(nameInvalid ? 'El nombre es obligatorio.' : null);

    const priceCents = parsePriceToCents(form.priceText);
    const priceInvalid = priceCents === null;
    setPriceError(priceInvalid ? 'El precio tiene que ser un número entero mayor a cero.' : null);

    // Finding 4: en alta, `items` siempre es obligatorio y siempre viaja. En
    // edición, sólo se valida y se manda si el admin de verdad tocó la lista
    // de ítems en esta sesión (`itemsTouched`) — si no la tocó, se omite por
    // completo la validación de precio por ítem (`assertItemsPriceable`) Y la
    // clave `items` del `PATCH`, para no volver a disparar esa revalidación
    // sobre ítems que el admin ni miró. Mismo criterio que `tripleTouched` de
    // `RewardEditor` para `productId`/`sizeId`/`crustId`.
    const isItemsTouched = combo === null || itemsTouched;

    let itemsErrorMessage: string | null = null;
    let items: AdminComboItemDto[] | undefined;

    if (isItemsTouched) {
      const itemsPayload = itemsPayloadFromRows(form.items);
      const itemsEmpty = form.items.length === 0;
      const hasIncompleteSelection = itemsPayload.some(
        (item) => item.productId === '' || item.sizeId === '' || item.crustId === '',
      );
      const hasDuplicateTuple = hasDuplicateItemTuple(itemsPayload);
      // La validación de precio por ítem necesita el catálogo de masas
      // realmente cargado — mientras `crusts` sigue vacío por estar en vuelo
      // (no porque falte de verdad), este chequeo se salta en vez de bloquear
      // con un falso positivo.
      const hasMissingPrice = catalogReady && itemsPayload.some((item) => itemHasMissingPrice(item, crusts));
      const hasInvalidQuantity = itemsPayload.some((item) => item.quantity === null);

      if (itemsEmpty) {
        itemsErrorMessage = 'Agregá al menos un ítem.';
      } else if (hasIncompleteSelection) {
        itemsErrorMessage = 'Completá producto, tamaño y masa de cada ítem.';
      } else if (hasDuplicateTuple) {
        itemsErrorMessage = 'No podés repetir el mismo producto, tamaño y masa en dos ítems.';
      } else if (hasMissingPrice) {
        itemsErrorMessage = 'Hay un ítem sin precio para esa combinación de masa y tamaño.';
      } else if (hasInvalidQuantity) {
        itemsErrorMessage = 'La cantidad de cada ítem tiene que ser un entero mayor a cero.';
      }

      if (itemsErrorMessage === null) {
        items = itemsPayload.map((item) => ({
          productId: item.productId,
          sizeId: item.sizeId,
          crustId: item.crustId,
          quantity: item.quantity as number,
        }));
      }
    }
    setItemsError(itemsErrorMessage);

    if (nameInvalid || priceInvalid || itemsErrorMessage !== null) {
      return;
    }

    if (combo === null) {
      const input: CreateComboInput = {
        name: trimmedName,
        priceCents: priceCents as number,
        items: items as AdminComboItemDto[],
      };
      mutations.create(input);
    } else {
      // `items` viaja siempre como reemplazo completo de la lista actual —
      // nunca un diff contra lo que había al abrir el editor (el backend no
      // soporta un diff de ítems de combo) — pero SÓLO si `isItemsTouched`;
      // si no, la clave se omite por completo (ver el comentario grande de
      // más arriba). `priceCents`/`active` también viajan completos: al
      // llegar acá `isUnchanged` ya descartó el no-op, así que este `PATCH`
      // siempre trae al menos un cambio real.
      const input: UpdateComboInput = {
        name: trimmedName,
        priceCents: priceCents as number,
        active: form.active,
        ...(isItemsTouched ? { items: items as AdminComboItemDto[] } : {}),
      };
      mutations.update(combo.id, input);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Editar combo' : 'Nuevo combo'}
        className={`flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {isEdit ? 'Editar combo' : 'Nuevo combo'}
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
                Precio
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Precio"
                value={form.priceText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, priceText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {priceError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {priceError}
                </span>
              )}
            </label>

            <fieldset className="flex flex-col gap-3">
              <legend className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Ítems
              </legend>

              {!catalogReady && (
                <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
                  Cargando catálogo…
                </p>
              )}

              {form.items.map((row, index) => (
                <div key={row.rowKey} className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-line)] p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Producto ítem ${index + 1}`}
                      value={row.productId}
                      disabled={isBusy}
                      onChange={(event) => handleItemChange(row.rowKey, { productId: event.target.value })}
                      className={TEXT_INPUT}
                    >
                      <option value="" disabled>
                        Elegir producto
                      </option>
                      {unavailableOption(catalogReady, row.productId, products, 'Producto no disponible')}
                      {products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Tamaño ítem ${index + 1}`}
                      value={row.sizeId}
                      disabled={isBusy}
                      onChange={(event) => handleItemChange(row.rowKey, { sizeId: event.target.value })}
                      className={TEXT_INPUT}
                    >
                      <option value="" disabled>
                        Elegir tamaño
                      </option>
                      {unavailableOption(catalogReady, row.sizeId, sizes, 'Tamaño no disponible')}
                      {sizes.map((size) => (
                        <option key={size.id} value={size.id}>
                          {size.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Masa ítem ${index + 1}`}
                      value={row.crustId}
                      disabled={isBusy}
                      onChange={(event) => handleItemChange(row.rowKey, { crustId: event.target.value })}
                      className={TEXT_INPUT}
                    >
                      <option value="" disabled>
                        Elegir masa
                      </option>
                      {unavailableOption(catalogReady, row.crustId, crusts, 'Masa no disponible')}
                      {crusts.map((crust) => (
                        <option key={crust.id} value={crust.id}>
                          {crust.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`Cantidad ítem ${index + 1}`}
                      value={row.quantityText}
                      disabled={isBusy}
                      onChange={(event) => handleItemChange(row.rowKey, { quantityText: event.target.value })}
                      className={`${TEXT_INPUT} w-20`}
                    />
                    <button
                      type="button"
                      aria-label={`Quitar ítem ${index + 1}`}
                      disabled={isBusy}
                      onClick={() => handleRemoveItem(row.rowKey)}
                      className={BUTTON_DANGER}
                    >
                      Quitar
                    </button>
                  </div>
                </div>
              ))}

              <button
                type="button"
                disabled={isBusy || !catalogReady}
                onClick={handleAddItem}
                className={BUTTON_SECONDARY}
              >
                + agregar ítem
              </button>

              {itemsError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {itemsError}
                </span>
              )}
            </fieldset>

            {isEdit ? (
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
            ) : (
              // Revisión (Important 1): `CreateComboInput` no tiene campo
              // `active` — `CatalogAdminController.createCombo` siempre crea
              // el combo activo, sin importar qué mande este formulario. Un
              // checkbox editable acá sería mentira: destildarlo no evitaría
              // que el combo nazca activo. En alta no se ofrece ningún
              // control, sólo esta nota; el checkbox real recién aparece al
              // editar, que es cuando `active` sí viaja en el `PATCH`.
              <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
                Los combos nuevos se crean activos.
              </p>
            )}

            {isUnchanged && (
              <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                No hay cambios para guardar.
              </p>
            )}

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
          <button type="button" className={BUTTON_PRIMARY} disabled={isBusy || isUnchanged} onClick={handleSave}>
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
