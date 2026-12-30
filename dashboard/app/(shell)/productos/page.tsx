'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useGateSession } from '../../../components/session/session-gate';
import { useProducts } from '../../../lib/products/use-products';
import { fetchCategories, fetchIngredients, fetchSizes } from '../../../lib/products/api';
import { CATEGORIES_KEY, SIZES_KEY } from '../../../lib/products/keys';
import { ProductGrid } from '../../../components/products/product-grid';
import { ProductEditor } from '../../../components/products/product-editor';

const NEW_PRODUCT_BUTTON =
  'rounded-[var(--radius-md)] border border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-accent-text)] shadow-[var(--shadow-button)]';

/** `null` = editor cerrado (reposo); `{ productId: null }` = alta; `{ productId: string }` = edición de ESE producto. */
type EditorTarget = { productId: string | null } | null;

/**
 * `/productos`: grilla de productos (Task 7) + editor de alta/edición
 * (Tasks 8-9), con los permisos de Staff/Admin del plan.
 *
 * Staff puede ver la grilla y tocar el interruptor de disponibilidad de cada
 * tarjeta — nada más. Admin además ve "Nuevo producto", puede abrir el
 * editor (alta o edición) y, desde ahí, eliminar.
 *
 * El punto crítico de esta pantalla (ver brief, revisión de la Task 9):
 * `fetchCategories`/`fetchSizes`/`fetchIngredients` SOLO alimentan los
 * selectores del editor, que solo admin llega a abrir — `ProductGrid`
 * (Task 7) ya deriva sus chips de categoría de los propios productos,
 * justamente para no depender de `GET /admin/categories` (admin-only). Por
 * eso las tres queries van acá con `enabled: role === 'admin'`: si el
 * browser de un staff llegara a dispararlas igual, el backend les
 * contestaría 403 (`RolesGuard`). Nunca se dispara una request que nunca
 * puede tener éxito para ese rol.
 */
export default function ProductosPage() {
  const session = useGateSession();
  const [editorTarget, setEditorTarget] = useState<EditorTarget>(null);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);

  // `session` puede ser null durante el primer render de `SessionGate`
  // (Finding 3 de ese componente: nunca lee `localStorage` sincrónicamente).
  // Los hooks de abajo necesitan un valor estable para `enabled`/`token`
  // incluso en ese instante, así que se calculan ambos de una sola vez acá,
  // ANTES de cualquier return temprano — nunca se saltea una llamada a hook
  // entre renders de esta misma pantalla.
  const token = session?.accessToken ?? '';
  const isAdmin = session?.user.role === 'admin';

  const categoriesQuery = useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: () => fetchCategories(token),
    enabled: isAdmin,
  });
  const sizesQuery = useQuery({
    queryKey: SIZES_KEY,
    queryFn: () => fetchSizes(token),
    enabled: isAdmin,
  });
  const ingredientsQuery = useQuery({
    queryKey: ['ingredients'],
    queryFn: () => fetchIngredients(token),
    enabled: isAdmin,
  });

  const { products, isLoading, error, pendingIds, toggleErrors, toggleAvailability } = useProducts(token);

  if (!session) {
    return null;
  }

  // Revisión Task 10 (Important): abrir el editor de nuevo — alta o edición,
  // no importa qué producto — es el punto en que el banner de un fallo de
  // foto ANTERIOR deja de ser información vigente. Sin este reset quedaba
  // pegado en pantalla el resto de la sesión: ni cerrar el editor
  // normalmente después, ni completar un guardado totalmente exitoso en otra
  // edición, lo hacían desaparecer.
  function handleOpenProduct(id: string) {
    setPhotoUploadError(null);
    setEditorTarget({ productId: id });
  }

  function handleNewProduct() {
    setPhotoUploadError(null);
    setEditorTarget({ productId: null });
  }

  /**
   * Contrato de `ProductEditor.onClose` (Task 9): `photoUploadError` viene
   * seteado SOLO cuando el guardado de datos salió bien pero la subida de la
   * foto después falló — nunca ante un cierre normal (Cancelar/Cerrar/
   * guardado sin foto) ni ante un fallo del propio guardado (ese mantiene el
   * modal abierto y nunca llama a `onClose`). En ese caso se guarda el
   * mensaje acá y se pinta con el mismo patrón `role="alert"` + tokens de
   * `--color-danger` que el propio editor usa para `saveError`/
   * `generalError`/`deleteError` — nunca `window.alert`. Acá NO se limpia el
   * mensaje ante un cierre normal (`undefined`): el banner tiene que
   * sobrevivir justo a ESE cierre (es la razón de ser de todo este
   * mecanismo) — el reset vive en `handleOpenProduct`/`handleNewProduct` de
   * arriba, la próxima vez que se abra el editor.
   */
  function handleCloseEditor(photoUploadErrorMessage?: string) {
    setEditorTarget(null);
    if (photoUploadErrorMessage) {
      setPhotoUploadError(photoUploadErrorMessage);
    }
  }

  return (
    // `theme-ops-light` + `bg-[color:var(--color-bg)]`: mismo patrón que
    // `/pedidos`/`/cocina` — "Operación" es la sección clara del dashboard, y
    // esta página vive dentro de `<main>` del shell, que no tiene fondo propio.
    <div className="theme-ops-light flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
          Productos
        </h1>
        {isAdmin && (
          <button type="button" className={NEW_PRODUCT_BUTTON} onClick={handleNewProduct}>
            Nuevo producto
          </button>
        )}
      </div>

      {photoUploadError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {photoUploadError}
        </p>
      )}

      {isLoading && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando productos…
        </p>
      )}

      {error && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudieron cargar los productos.
        </p>
      )}

      {!isLoading && !error && (
        <ProductGrid
          products={products}
          pendingIds={pendingIds}
          toggleErrors={toggleErrors}
          canEdit={isAdmin}
          onToggle={toggleAvailability}
          onOpen={handleOpenProduct}
        />
      )}

      {editorTarget && (
        <ProductEditor
          token={token}
          productId={editorTarget.productId}
          categories={categoriesQuery.data ?? []}
          sizes={sizesQuery.data ?? []}
          ingredients={ingredientsQuery.data ?? []}
          onClose={handleCloseEditor}
        />
      )}
    </div>
  );
}
