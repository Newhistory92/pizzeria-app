'use client';

import type { ChangeEvent } from 'react';
import { useEffect, useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createProduct,
  deleteProduct,
  fetchProduct,
  updateProduct,
  uploadProductImage,
} from '../../lib/products/api';
import { formatCentsForInput, parsePriceToCents } from '../../lib/products/price';
import { formatThousandthsForInput, parseQuantityToThousandths } from '../../lib/products/quantity';
import { PRODUCTS_QUERY_KEY } from '../../lib/products/use-products';
import type {
  CategoryOption,
  IngredientOption,
  ProductDetail,
  ProductFormInput,
  SizeOption,
} from '../../lib/products/types';
import { SURFACE_RAISED, SURFACE_SUNKEN } from '../../lib/ui/surface';
import {
  ProductIngredientsSection,
  validateIngredientRows,
} from './product-ingredients-section';
import type { IngredientRowState } from './product-ingredients-section';

/**
 * Mensaje de un fallo de imagen tras un guardado de datos exitoso (Task 9).
 * Revisión: NO se muestra con `window.alert` — bloquea el hilo principal y
 * rompe con el estilo visual del resto de los errores de este componente
 * (`saveError`/`generalError`/`deleteError`, todos `role="alert"` con los
 * tokens del sistema de diseño). En vez de eso viaja como segundo argumento
 * de `onClose`, para que la pantalla que monta este editor (Task 10) pueda
 * guardarlo en su propio estado y pintar ese mismo patrón `role="alert"`
 * apenas el modal se cierra — este componente ya no sabe nada de CÓMO se
 * muestra, sólo que nunca se pierde en silencio.
 */
const PHOTO_UPLOAD_ERROR_MESSAGE =
  'Se guardaron los datos del producto, pero no se pudo subir la foto. Podés reintentar editando el producto.';

export interface ProductEditorProps {
  token: string;
  /** null = alta */
  productId: string | null;
  categories: CategoryOption[];
  sizes: SizeOption[];
  ingredients: IngredientOption[];
  /**
   * `photoUploadError` sólo viene seteado cuando el guardado de datos salió
   * bien pero la subida de la imagen después falló (Task 9) — nunca ante un
   * cierre normal (Cancelar/Cerrar/guardado sin foto) ni ante un fallo del
   * propio `POST`/`PATCH` de datos (ese es `saveError`, que mantiene el modal
   * abierto y nunca llega a `onClose`).
   */
  onClose(photoUploadError?: string): void;
}

interface SizeRowState {
  sizeId: string;
  sizeName: string;
  /** Texto crudo tal como lo tipeó el usuario — nunca el centavo parseado. */
  priceText: string;
  active: boolean;
  error: string | null;
}

interface FormState {
  name: string;
  categoryId: string;
  description: string;
  allowsHalves: boolean;
  active: boolean;
  sizeRows: SizeRowState[];
  ingredientRows: IngredientRowState[];
}

/** Clave estable para saber de qué carga viene el form actual: el id del producto, o un alta. */
const NEW_KEY = '__new__';

function emptyForm(categories: CategoryOption[]): FormState {
  return {
    name: '',
    categoryId: categories.find((category) => category.active)?.id ?? '',
    description: '',
    allowsHalves: false,
    active: true,
    sizeRows: [],
    ingredientRows: [],
  };
}

function formFromDetail(detail: ProductDetail): FormState {
  return {
    name: detail.name,
    categoryId: detail.categoryId,
    description: detail.description ?? '',
    allowsHalves: detail.allowsHalves,
    active: detail.active,
    sizeRows: detail.sizes.map((size) => ({
      sizeId: size.sizeId,
      sizeName: size.sizeName,
      priceText: formatCentsForInput(size.basePriceCents),
      active: size.active,
      error: null,
    })),
    ingredientRows: detail.ingredients.map((ingredient) => ({
      ingredientId: ingredient.ingredientId,
      ingredientName: ingredient.ingredientName,
      unit: ingredient.unit,
      visibleToCustomer: ingredient.visibleToCustomer,
      quantityTextBySizeId: Object.fromEntries(
        ingredient.quantities.map((quantity) => [
          quantity.sizeId,
          formatThousandthsForInput(quantity.quantityThousandths),
        ]),
      ),
      errorBySizeId: {},
    })),
  };
}

/**
 * Categorías activas, más la categoría ACTUAL del producto aunque ya no esté
 * activa — si no se la ofreciera, guardar el form reasignaría el producto a
 * otra categoría sin que nadie lo haya pedido (ver brief: un producto de
 * categoría inactiva sigue mostrándose normal en la grilla).
 */
function categoryOptionsFor(categories: CategoryOption[], currentCategoryId: string): CategoryOption[] {
  const active = categories.filter((category) => category.active);
  if (currentCategoryId && !active.some((category) => category.id === currentCategoryId)) {
    const current = categories.find((category) => category.id === currentCategoryId);
    if (current) {
      return [...active, current];
    }
  }
  return active;
}

/**
 * ¿Va a quedar este tamaño realmente activo DESPUÉS de este guardado?
 *
 * Tiene que calzar exacto con `resolveActiveSizeIdsAfterPatch`
 * (`backend/src/modules/catalog/catalog.service.ts`), que arranca del
 * `active` YA persistido en `product_sizes` y sólo lo pisa con lo que este
 * guardado mande explícitamente para ese `sizeId` en `sizesPayload`:
 *
 * - Si el precio tipeado ahora parsea, `sizesPayload` (ver `handleSave`) SÍ
 *   manda ese `sizeId` con un `active` explícito — el checkbox de la fila
 *   (`row.active`) es lo que decide (comportamiento de Important 4, no debe
 *   regresionar: un tamaño recién agregado o reactivado con precio válido
 *   cuenta como activo; uno al que se le destildó "a la venta" no, aunque su
 *   precio siga siendo válido).
 * - Si el precio tipeado NO parsea (vacío o inválido), `sizesPayload` omite
 *   por completo ese `sizeId` — el backend nunca se entera de este tamaño en
 *   este guardado y conserva tal cual su `active` ya persistido. El
 *   checkbox de la fila no importa acá: no viaja nada que lo exprese. Por
 *   eso un tamaño que YA estaba activo en el producto (antes de que se
 *   abriera este editor) sigue contando como activo si el admin sólo borró
 *   el precio para retipearlo — si no, la grilla de ingredientes perdía la
 *   celda (y la cantidad ya guardada) de un tamaño que en la base sigue
 *   activo y vendible.
 *
 * `originallyActiveSizeIds` es el `active` persistido tal como estaba al
 * abrir el editor (`productQuery.data?.sizes`, nunca lo que haya cambiado
 * en esta sesión) — en alta (`productId === null`) no hay nada persistido
 * todavía, así que llega vacío y esta segunda rama nunca aplica.
 */
function willBeActiveAfterSave(row: SizeRowState, originallyActiveSizeIds: ReadonlySet<string>): boolean {
  if (parsePriceToCents(row.priceText) !== null) {
    return row.active;
  }
  return originallyActiveSizeIds.has(row.sizeId);
}

/** Valida los precios tipeados: vacío no es error, inválido sí. Devuelve si hay al menos uno válido. */
function validateRows(rows: SizeRowState[]): { rows: SizeRowState[]; hasValidPrice: boolean; hasInvalid: boolean } {
  let hasValidPrice = false;
  let hasInvalid = false;
  const nextRows = rows.map((row) => {
    const trimmed = row.priceText.trim();
    if (trimmed === '') {
      return { ...row, error: null };
    }
    if (parsePriceToCents(row.priceText) === null) {
      hasInvalid = true;
      return { ...row, error: 'Precio inválido.' };
    }
    hasValidPrice = true;
    return { ...row, error: null };
  });
  return { rows: nextRows, hasValidPrice, hasInvalid };
}

// `TEXT_INPUT`/`BUTTON_BASE`/`BUTTON_SECONDARY` se exportan para que
// `product-ingredients-section.tsx` (sección hermana del fieldset "Precios
// por tamaño", mismo patrón visual) las reuse en vez de redefinirlas — una
// sola fuente de verdad para estos tokens, nunca dos copias que puedan
// divergir.
export const BUTTON_BASE =
  'rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--font-size-sm)] font-semibold shadow-[var(--shadow-button)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const BUTTON_PRIMARY = `${BUTTON_BASE} border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] text-[color:var(--color-accent-text)]`;
export const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

export const TEXT_INPUT =
  'w-full rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]';

/**
 * Modal de alta/edición de un producto: foto, nombre, categoría, descripción,
 * precios por tamaño, "permite mitad y mitad" y "disponible para la venta".
 *
 * Mismo patrón visual que `OrderDetail` (telón `--surface-scrim` sin blur +
 * panel `SURFACE_RAISED`, nunca `SURFACE_CHROME`), por el mismo motivo: este
 * editor puede convivir con otros diálogos propios sin apilar blur.
 *
 * "Disponible para la venta" viaja siempre por `createProduct`/`updateProduct`
 * (el `PATCH /admin/products/:id` general) — nunca por
 * `setProductAvailability` (`PATCH /admin/products/:id/availability`), que el
 * diseño reserva para el interruptor de la grilla.
 *
 * La foto (Task 9) nunca se sube al elegirla: sólo queda en memoria con su
 * vista previa hasta que Guardar corre, y recién ahí, DESPUÉS de que el
 * `POST`/`PATCH` de datos haya salido bien, se llama a `uploadProductImage` —
 * ver `saveMutation` más abajo. `POST /admin/products/:id/image` no es
 * reversible (no hay borrado de imagen), así que subir antes de confirmar
 * dejaría una foto nueva persistida aunque el usuario apretara Cancelar.
 */
export function ProductEditor({ token, productId, categories, sizes, ingredients, onClose }: ProductEditorProps) {
  const queryClient = useQueryClient();
  const titleId = useId();

  /**
   * Revisión (Critical 1): el detalle de un producto puede estar cacheado y
   * BORROSO — el `gcTime` default (5 min) lo dejaba servible de caché entre
   * dos aperturas del editor para el MISMO producto, y nada invalidaba
   * `['product', id]` (ni acá ni en `use-products.ts`). `refetchOnMount:
   * 'always'` fuerza un fetch real cada vez que este componente se monta
   * (abrir el editor = montarlo de nuevo, ver `app/(shell)/productos/
   * page.tsx`), ignorando si hay algo cacheado; el gate de abajo usa
   * `isFetchedAfterMount` en vez de sólo `productQuery.data`, así que el
   * form nunca se inicializa con una respuesta vieja servida de caché —
   * sólo con la de ESTE mount. Mientras tanto se sigue mostrando "Cargando
   * producto…" (ver más abajo), nunca el formulario con datos todavía sin
   * confirmar frescos.
   */
  const productQuery = useQuery({
    queryKey: ['product', productId],
    queryFn: () => fetchProduct(token, productId as string),
    enabled: productId !== null,
    refetchOnMount: 'always',
  });

  const loadKey = productId ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(categories));

  const [nameError, setNameError] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Foto (Task 9): el `File` elegido vive sólo acá hasta que Guardar lo suba.
  // `photoPreviewUrl` es la URL de objeto de ESE archivo; `removePhoto` marca
  // que "Quitar" se apretó y que el guardado debe pedir `imageUrl`/
  // `imageThumbUrl` en null (ver `handleSave`).
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);

  // Patrón "ajustar estado durante el render" (mismo que `AssignRiderDialog`):
  // al cambiar de producto (o pasar a alta) se reinicia el form una sola vez,
  // apenas hay datos para hacerlo. Un refetch posterior del mismo
  // `productId` (p. ej. la invalidación tras guardar) no lo vuelve a pisar,
  // porque `loadedKey` ya quedó en ese valor. La foto elegida localmente se
  // reinicia en el mismo gate, por el mismo motivo.
  if (loadedKey !== loadKey) {
    if (productId === null) {
      setLoadedKey(loadKey);
      setForm(emptyForm(categories));
      setPhotoFile(null);
      setPhotoPreviewUrl(null);
      setRemovePhoto(false);
    } else if (productQuery.isFetchedAfterMount && productQuery.data) {
      setLoadedKey(loadKey);
      setForm(formFromDetail(productQuery.data));
      setPhotoFile(null);
      setPhotoPreviewUrl(null);
      setRemovePhoto(false);
    }
  }

  // Revoca la URL de objeto anterior cada vez que cambia (reemplazo o
  // limpieza) y también al desmontar — nunca se pisa una viva sin revocarla.
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  const categoryOptions = useMemo(
    () => categoryOptionsFor(categories, form.categoryId),
    [categories, form.categoryId],
  );

  const sizesToAdd = useMemo(
    () => sizes.filter((size) => !form.sizeRows.some((row) => row.sizeId === size.id)),
    [sizes, form.sizeRows],
  );

  /**
   * `sizeId`s activos tal como estaban persistidos al abrir este editor —
   * NUNCA lo que haya cambiado en esta sesión. Es el segundo insumo de
   * `willBeActiveAfterSave` (ver su comentario): en alta `productQuery.data`
   * no existe (la query está `enabled: productId !== null`), así que esto
   * queda vacío, tal como tiene que ser.
   */
  const originallyActiveSizeIds = useMemo(
    () => new Set((productQuery.data?.sizes ?? []).filter((size) => size.active).map((size) => size.sizeId)),
    [productQuery.data],
  );

  /**
   * Tamaños activos del producto, para la grilla de cantidades de la receta.
   *
   * Revisión de la ronda final (Important 4): no alcanza con `row.active` —
   * un tamaño recién agregado (o reactivado) sin precio todavía tipeado es
   * "activo" en el form pero `sizesPayload` (ver `handleSave`) lo descarta en
   * silencio porque su precio no parsea a centavos. Si este memo lo siguiera
   * contando como activo, la grilla de ingredientes exigiría una cantidad
   * para un tamaño que el guardado ni siquiera va a dejar activo, bloqueando
   * un guardado por lo demás válido o, si se completaba la celda, mandando
   * al backend un `sizeId` que `assertRecipeAgainstCatalog` rechaza con 400
   * por "no es un tamaño activo".
   *
   * Revisión post-revisión final: ese mismo predicado overshooteaba para el
   * caso inverso — un tamaño YA activo en la base a cuyo precio el admin le
   * borró el texto (para retipearlo) dejaba de contar como activo acá
   * aunque `resolveActiveSizeIdsAfterPatch` lo siga viendo activo (ver
   * `willBeActiveAfterSave`). Ese predicado compartido es ahora la única
   * fuente de verdad — mismo que usa `handleSave` para `activeSizeIds` más
   * abajo, para que los dos spots no puedan volver a divergir.
   */
  const activeSizesForIngredients = useMemo(
    () =>
      form.sizeRows
        .filter((row) => willBeActiveAfterSave(row, originallyActiveSizeIds))
        .map((row) => ({ sizeId: row.sizeId, sizeName: row.sizeName })),
    [form.sizeRows, originallyActiveSizeIds],
  );

  const saveMutation = useMutation({
    mutationFn: async ({
      input,
    }: {
      input: ProductFormInput;
      /** Sólo viaja acá para que `onSuccess` lo lea por `variables` — no participa del `POST`/`PATCH`. */
      photoFile: File | null;
    }): Promise<{ id: string }> => {
      if (productId === null) {
        return createProduct(token, input);
      }
      await updateProduct(token, productId, input);
      return { id: productId };
    },
    onSuccess: async ({ id }, { photoFile: fileToUpload }) => {
      // Revisión (Important 1): la invalidación se mueve a DESPUÉS de que el
      // intento de subida resuelva (éxito o fallo), nunca antes. Invalidar
      // acá arriba disparaba un refetch de la lista que, al ser un GET
      // liviano, casi siempre le ganaba a la subida de imagen (un POST más
      // pesado, todavía en vuelo) — la grilla se refrescaba SIN la foto
      // nueva, justo el momento en que el guardado en dos pasos debería
      // volverse visible.
      if (fileToUpload) {
        try {
          await uploadProductImage(token, id, fileToUpload);
        } catch {
          // Fallo de imagen tras un guardado de datos exitoso: el producto
          // NUNCA se borra ni se deshace. La lista igual se invalida (el
          // producto sin foto nueva ya existe/cambió) y el modal se cierra
          // (el guardado en sí funcionó); el aviso de la foto viaja como
          // segundo argumento de `onClose` — ver comentario de
          // `PHOTO_UPLOAD_ERROR_MESSAGE` — sin pisar/reusar el `saveError` de
          // abajo, que es sólo para un fallo del propio `POST`/`PATCH` de
          // datos.
          queryClient.invalidateQueries({ queryKey: PRODUCTS_QUERY_KEY });
          queryClient.invalidateQueries({ queryKey: ['product', id] });
          onClose(PHOTO_UPLOAD_ERROR_MESSAGE);
          return;
        }
      }
      queryClient.invalidateQueries({ queryKey: PRODUCTS_QUERY_KEY });
      // Revisión (Critical 1): además del fix principal (`refetchOnMount:
      // 'always'` + gate por `isFetchedAfterMount`), se invalida también acá
      // el detalle de ESTE producto — ninguna otra parte de la app debería
      // poder leer de caché la versión pre-guardado, ni siquiera por una vía
      // que no pase por este editor (p. ej. una futura vista previa).
      queryClient.invalidateQueries({ queryKey: ['product', id] });
      onClose();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteProduct(token, productId as string),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PRODUCTS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['product', productId] });
      onClose();
    },
  });

  function handlePriceChange(sizeId: string, value: string) {
    setForm((prev) => ({
      ...prev,
      sizeRows: prev.sizeRows.map((row) => {
        if (row.sizeId !== sizeId) {
          return row;
        }
        const trimmed = value.trim();
        const error = trimmed === '' ? null : parsePriceToCents(value) === null ? 'Precio inválido.' : null;
        return { ...row, priceText: value, error };
      }),
    }));
  }

  function handleRowActiveChange(sizeId: string, active: boolean) {
    setForm((prev) => ({
      ...prev,
      sizeRows: prev.sizeRows.map((row) => (row.sizeId === sizeId ? { ...row, active } : row)),
    }));
  }

  function handleAddSize(sizeId: string) {
    const sizeOption = sizes.find((size) => size.id === sizeId);
    if (!sizeOption) {
      return;
    }
    setForm((prev) => ({
      ...prev,
      sizeRows: [
        ...prev.sizeRows,
        { sizeId: sizeOption.id, sizeName: sizeOption.name, priceText: '', active: true, error: null },
      ],
    }));
  }

  /**
   * Elegir un archivo sólo lo guarda en estado y arma la vista previa local
   * — jamás llama a `uploadProductImage` acá. La subida real vive únicamente
   * dentro de `onSuccess` de `saveMutation`, después de que el `POST`/`PATCH`
   * de datos ya haya salido bien.
   */
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!file) {
      return;
    }
    setPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    setRemovePhoto(false);
  }

  /**
   * "Quitar" no tiene endpoint propio (ver comentario de `ProductFormInput`):
   * sólo limpia lo elegido localmente y, si el producto YA tenía una foto en
   * el servidor, marca `removePhoto` para que `handleSave` mande
   * `imageUrl`/`imageThumbUrl` en null como parte del `PATCH` normal.
   */
  function handleRemovePhoto() {
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    if (productQuery.data?.imageUrl || productQuery.data?.imageThumbUrl) {
      setRemovePhoto(true);
    }
  }

  function handleSave() {
    const trimmedName = form.name.trim();
    const nameInvalid = trimmedName === '';
    // Revisión (Minor 3): si "Nuevo producto" se abrió antes de que
    // `/admin/categories` resolviera (o después de que falló),
    // `emptyForm` deja `categoryId` en `''` y el select queda en el
    // placeholder deshabilitado. Sin este chequeo explícito, `handleSave`
    // mandaba ese `categoryId` vacío al backend y lo que el usuario veía era
    // el error crudo del `PATCH`/`POST`, no un mensaje propio del editor.
    const categoryInvalid = form.categoryId === '';
    const { rows: validatedRows, hasValidPrice, hasInvalid } = validateRows(form.sizeRows);
    // Mismo predicado que `activeSizesForIngredients` (`willBeActiveAfterSave`,
    // ver su comentario) — una sola fuente de verdad para "qué tamaño va a
    // quedar realmente activo tras este guardado", para que estos dos spots
    // no puedan divergir.
    const activeSizeIds = validatedRows
      .filter((row) => willBeActiveAfterSave(row, originallyActiveSizeIds))
      .map((row) => ({ sizeId: row.sizeId }));
    const { rows: validatedIngredientRows, hasInvalid: hasInvalidIngredient } = validateIngredientRows(
      form.ingredientRows,
      activeSizeIds,
    );

    setForm((prev) => ({ ...prev, sizeRows: validatedRows, ingredientRows: validatedIngredientRows }));
    setNameError(nameInvalid ? 'El nombre es obligatorio.' : null);
    setCategoryError(categoryInvalid ? 'Elegí una categoría.' : null);

    if (nameInvalid || categoryInvalid || hasInvalid || hasInvalidIngredient) {
      setGeneralError(null);
      return;
    }
    if (!hasValidPrice) {
      setGeneralError('Agregá al menos un tamaño con precio válido.');
      return;
    }
    setGeneralError(null);

    const sizesPayload = validatedRows.reduce<ProductFormInput['sizes']>((acc, row) => {
      const cents = parsePriceToCents(row.priceText);
      if (cents !== null) {
        acc.push({ sizeId: row.sizeId, basePriceCents: cents, active: row.active });
      }
      return acc;
    }, []);

    // Reemplazo completo de la receta (igual que `sizesPayload`): para cada
    // fila, una cantidad por cada tamaño activo que la tenga tipeada — el
    // gate de arriba ya garantizó que ningún tamaño activo quedó vacío o con
    // sintaxis inválida, así que acá sólo queda convertir a milésimas.
    const ingredientsPayload = validatedIngredientRows.reduce<ProductFormInput['ingredients']>((acc, row) => {
      const quantities = activeSizeIds.reduce<ProductFormInput['ingredients'][number]['quantities']>(
        (quantitiesAcc, { sizeId }) => {
          const text = (row.quantityTextBySizeId[sizeId] ?? '').trim();
          const quantityThousandths = text === '' ? null : parseQuantityToThousandths(text);
          if (quantityThousandths !== null) {
            quantitiesAcc.push({ sizeId, quantityThousandths });
          }
          return quantitiesAcc;
        },
        [],
      );
      acc.push({ ingredientId: row.ingredientId, visibleToCustomer: row.visibleToCustomer, quantities });
      return acc;
    }, []);

    const input: ProductFormInput = {
      categoryId: form.categoryId,
      name: trimmedName,
      description: form.description.trim() === '' ? null : form.description,
      allowsHalves: form.allowsHalves,
      active: form.active,
      sizes: sizesPayload,
      ingredients: ingredientsPayload,
      // "Quitar" viaja como parte del mismo guardado — nunca como su propio
      // llamado — mandando estos dos campos en null (ver `ProductFormInput`).
      ...(removePhoto ? { imageUrl: null, imageThumbUrl: null } : {}),
    };

    saveMutation.mutate({ input, photoFile });
  }

  function handleConfirmDelete() {
    deleteMutation.mutate();
  }

  const isBusy = saveMutation.isPending || deleteMutation.isPending;
  // `isFetchedAfterMount`: ver comentario de `productQuery` más arriba — sin
  // esto, un detalle cacheado de una apertura anterior se consideraría
  // "listo" antes de que el fetch forzado de ESTE mount confirme que sigue
  // siendo el estado actual.
  const ready = productId === null || (productQuery.isFetchedAfterMount && Boolean(productQuery.data));
  const saveError = saveMutation.error instanceof Error ? saveMutation.error.message : null;
  const deleteError = deleteMutation.error instanceof Error ? deleteMutation.error.message : null;

  // Vista previa local del archivo elegido, si hay uno; si no, la foto que ya
  // tiene el producto en el servidor (salvo que "Quitar" la haya marcado).
  const existingImageUrl = removePhoto ? null : productQuery.data?.imageUrl ?? null;
  const displayedPhotoUrl = photoPreviewUrl ?? existingImageUrl;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span
            id={titleId}
            className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]"
          >
            {productId === null ? 'Nuevo producto' : 'Editar producto'}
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
          {productId !== null && !ready && !productQuery.isError && (
            <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
              Cargando producto…
            </p>
          )}

          {productId !== null && productQuery.isError && (
            <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
              No se pudo cargar el producto.
            </p>
          )}

          {ready && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Foto
                </span>
                <div className="flex items-center gap-3">
                  {displayedPhotoUrl ? (
                    <img
                      src={displayedPhotoUrl}
                      alt="Vista previa de la foto"
                      className="h-20 w-20 rounded-[var(--radius-md)] object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-center text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-text-muted)] ${SURFACE_SUNKEN}`}
                    >
                      Sin foto
                    </div>
                  )}
                  <div className="flex flex-col gap-2">
                    <label className={`${BUTTON_SECONDARY} cursor-pointer text-center`}>
                      {displayedPhotoUrl ? 'Cambiar foto' : 'Elegir foto'}
                      <input
                        type="file"
                        accept="image/*"
                        aria-label="Foto"
                        disabled={isBusy}
                        onChange={handleFileChange}
                        className="hidden"
                      />
                    </label>
                    {displayedPhotoUrl && (
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={isBusy}
                        onClick={handleRemovePhoto}
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Nombre
                </span>
                <input
                  type="text"
                  aria-label="Nombre"
                  value={form.name}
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
                  Categoría
                </span>
                <select
                  aria-label="Categoría"
                  value={form.categoryId}
                  onChange={(event) => setForm((prev) => ({ ...prev, categoryId: event.target.value }))}
                  className={TEXT_INPUT}
                >
                  <option value="" disabled>
                    Elegir categoría
                  </option>
                  {categoryOptions.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
                {categoryError && (
                  <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {categoryError}
                  </span>
                )}
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Descripción
                </span>
                <textarea
                  aria-label="Descripción"
                  value={form.description}
                  onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>

              <fieldset className="flex flex-col gap-2">
                <legend className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Precios por tamaño
                </legend>

                {form.sizeRows.map((row) => (
                  <div key={row.sizeId} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="w-24 shrink-0 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                        {row.sizeName}
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Precio ${row.sizeName}`}
                        value={row.priceText}
                        onChange={(event) => handlePriceChange(row.sizeId, event.target.value)}
                        className={TEXT_INPUT}
                      />
                      <label className="flex shrink-0 items-center gap-1 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                        <input
                          type="checkbox"
                          aria-label={`A la venta: ${row.sizeName}`}
                          checked={row.active}
                          onChange={(event) => handleRowActiveChange(row.sizeId, event.target.checked)}
                        />
                        a la venta
                      </label>
                    </div>
                    {row.error && (
                      <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                        {row.error}
                      </span>
                    )}
                  </div>
                ))}

                {sizesToAdd.length > 0 && (
                  <select
                    aria-label="+ agregar tamaño"
                    value=""
                    onChange={(event) => {
                      if (event.target.value) {
                        handleAddSize(event.target.value);
                      }
                    }}
                    className={TEXT_INPUT}
                  >
                    <option value="">+ agregar tamaño</option>
                    {sizesToAdd.map((size) => (
                      <option key={size.id} value={size.id}>
                        {size.name}
                      </option>
                    ))}
                  </select>
                )}
              </fieldset>

              <ProductIngredientsSection
                rows={form.ingredientRows}
                activeSizes={activeSizesForIngredients}
                ingredientOptions={ingredients}
                disabled={isBusy}
                onChange={(ingredientRows) => setForm((prev) => ({ ...prev, ingredientRows }))}
              />

              <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                <input
                  type="checkbox"
                  aria-label="Permite mitad y mitad"
                  checked={form.allowsHalves}
                  onChange={(event) => setForm((prev) => ({ ...prev, allowsHalves: event.target.checked }))}
                />
                Permite mitad y mitad
              </label>

              <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                <input
                  type="checkbox"
                  aria-label="Disponible para la venta"
                  checked={form.active}
                  onChange={(event) => setForm((prev) => ({ ...prev, active: event.target.checked }))}
                />
                Disponible para la venta
              </label>

              {generalError && (
                <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                  {generalError}
                </p>
              )}

              {saveError && (
                <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                  {saveError}
                </p>
              )}

              {confirmingDelete && (
                <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
                  <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                    ¿Eliminar este producto? No se puede deshacer.
                  </p>
                  {deleteError && (
                    <p role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                      {deleteError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={BUTTON_DANGER}
                      disabled={isBusy}
                      onClick={handleConfirmDelete}
                    >
                      Confirmar eliminación
                    </button>
                    <button
                      type="button"
                      className={BUTTON_SECONDARY}
                      disabled={isBusy}
                      onClick={() => setConfirmingDelete(false)}
                    >
                      Volver
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[color:var(--color-line)] px-4 py-3">
          <div>
            {productId !== null && !confirmingDelete && (
              <button
                type="button"
                className={BUTTON_DANGER}
                disabled={isBusy}
                onClick={() => setConfirmingDelete(true)}
              >
                Eliminar
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className={BUTTON_SECONDARY} disabled={isBusy} onClick={() => onClose()}>
              Cancelar
            </button>
            <button type="button" className={BUTTON_PRIMARY} disabled={isBusy || !ready} onClick={handleSave}>
              Guardar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
