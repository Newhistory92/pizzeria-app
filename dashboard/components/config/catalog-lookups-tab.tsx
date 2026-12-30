'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createCategory,
  createSize,
  deleteCategory,
  deleteSize,
  updateCategory,
  updateSize,
} from '../../lib/products/api';
import { CATEGORIES_KEY, SIZES_KEY } from '../../lib/products/keys';
import { useCategories, useSizes } from '../../lib/config/use-config';
import type { CategoryOption, SizeOption } from '../../lib/products/types';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

export interface CatalogLookupsTabProps {
  token: string;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

const BADGE_BASE =
  'self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold';
const ACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-success-soft)] text-[color:var(--color-success)]`;
const INACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

/**
 * A diferencia de "Desactivar" en Zonas (que sólo deja de resolver pedidos
 * nuevos, sin tocar lo ya asignado), una categoría inactiva se saca del
 * todo del catálogo público AHORA MISMO — `getPublicCatalog` filtra
 * `where c.active = true` — así que sus productos dejan de verse en el
 * local de pedidos aunque sigan existiendo (y el admin los siga viendo acá
 * y en el editor de productos).
 */
const DEACTIVATE_CATEGORY_EXPLANATION =
  'La categoría y TODOS sus productos dejan de verse en el catálogo de pedidos al instante. No se borra nada: el admin sigue viendo los productos acá y podés reactivarla cuando quieras.';

/** Mismo patrón `wasPendingRef` que `staff-tab.tsx`/`zone-list.tsx`. */
function useCloseOnSettle(
  targetId: string | null,
  isPending: boolean,
  error: Error | null,
  confirmingId: string | null,
  setConfirmingId: (value: string | null) => void,
) {
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !isPending && !error && confirmingId === targetId) {
      setConfirmingId(null);
    }
    wasPendingRef.current = isPending;
  }, [targetId, isPending, error, confirmingId, setConfirmingId]);
}

/**
 * Pestaña "Catálogo" de Configuración: alta/edición de Categorías y
 * Tamaños — los dos selectores que el editor de productos necesita
 * pobladOs (`app/(shell)/productos/page.tsx`) y que, hasta esta pantalla,
 * sólo se podían cargar escribiendo directo en la base. Mismas claves de
 * React Query que ese editor (`lib/products/keys.ts`): crear uno acá lo
 * deja disponible ahí sin reload.
 */
export function CatalogLookupsTab({ token }: CatalogLookupsTabProps) {
  return (
    <div className="flex flex-col gap-4">
      <CategoriesSection token={token} />
      <SizesSection token={token} />
    </div>
  );
}

function CategoriesSection({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const categoriesQuery = useCategories(token);
  const categories = categoriesQuery.data ?? [];

  const [newName, setNewName] = useState('');
  const [newSortOrder, setNewSortOrder] = useState('0');
  const [formError, setFormError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSortOrder, setEditSortOrder] = useState('0');

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: CATEGORIES_KEY });

  const createMutation = useMutation({
    mutationFn: (input: { name: string; sortOrder: number }) => createCategory(token, input),
    onSuccess: () => {
      invalidate();
      setNewName('');
      setNewSortOrder('0');
      setFormError(null);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CategoryOption> }) =>
      updateCategory(token, id, input),
    onSettled: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCategory(token, id),
    onSettled: invalidate,
  });

  useCloseOnSettle(activeRowId, deleteMutation.isPending, deleteMutation.error, confirmingId, setConfirmingId);

  function handleCreate() {
    const trimmed = newName.trim();
    if (trimmed === '') {
      setFormError('Ingresá un nombre.');
      return;
    }
    setFormError(null);
    createMutation.mutate({ name: trimmed, sortOrder: Number(newSortOrder) || 0 });
  }

  function startEdit(category: CategoryOption) {
    setEditingId(category.id);
    setEditName(category.name);
    setEditSortOrder(String(category.sortOrder));
  }

  function saveEdit(id: string) {
    setActiveRowId(id);
    updateMutation.mutate(
      { id, input: { name: editName.trim(), sortOrder: Number(editSortOrder) || 0 } },
      { onSuccess: () => setEditingId(null) },
    );
  }

  function toggleActive(category: CategoryOption) {
    setActiveRowId(category.id);
    updateMutation.mutate({ id: category.id, input: { active: !category.active } });
  }

  function confirmDelete(id: string) {
    setActiveRowId(id);
    deleteMutation.mutate(id);
  }

  const createError = createMutation.error instanceof Error ? createMutation.error.message : null;

  return (
    <section className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
      <h3 className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
        Categorías
      </h3>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            Nombre
          </span>
          <input
            type="text"
            aria-label="Nombre de la categoría"
            value={newName}
            disabled={createMutation.isPending}
            onChange={(event) => {
              setNewName(event.target.value);
              setFormError(null);
            }}
            className={TEXT_INPUT}
          />
        </label>
        <label className="flex w-24 flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            Orden
          </span>
          <input
            type="number"
            aria-label="Orden de la categoría"
            value={newSortOrder}
            disabled={createMutation.isPending}
            onChange={(event) => setNewSortOrder(event.target.value)}
            className={TEXT_INPUT}
          />
        </label>
        <button type="button" className={BUTTON_PRIMARY} disabled={createMutation.isPending} onClick={handleCreate}>
          Agregar
        </button>
      </div>

      {formError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {formError}
        </p>
      )}
      {createError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {createError}
        </p>
      )}

      {categoriesQuery.isLoading && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando…
        </p>
      )}
      {categoriesQuery.isError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudieron cargar las categorías.
        </p>
      )}
      {categoriesQuery.data && categories.length === 0 && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
          Todavía no hay categorías.
        </p>
      )}

      {categories.length > 0 && (
        <ul aria-label="Categorías" className="flex flex-col gap-2">
          {categories.map((category) => {
            const isEditing = editingId === category.id;
            const isConfirming = confirmingId === category.id;
            const rowError = activeRowId === category.id ? updateMutation.error ?? deleteMutation.error : null;

            return (
              <li
                key={category.id}
                className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-line)] p-3"
              >
                {isEditing ? (
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="flex flex-1 flex-col gap-1">
                      <span className="sr-only">Nombre</span>
                      <input
                        type="text"
                        aria-label={`Nombre de ${category.name}`}
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        className={TEXT_INPUT}
                      />
                    </label>
                    <label className="flex w-24 flex-col gap-1">
                      <span className="sr-only">Orden</span>
                      <input
                        type="number"
                        aria-label={`Orden de ${category.name}`}
                        value={editSortOrder}
                        onChange={(event) => setEditSortOrder(event.target.value)}
                        className={TEXT_INPUT}
                      />
                    </label>
                    <button
                      type="button"
                      className={BUTTON_PRIMARY}
                      disabled={updateMutation.isPending}
                      onClick={() => saveEdit(category.id)}
                    >
                      Guardar
                    </button>
                    <button
                      type="button"
                      className={BUTTON_SECONDARY}
                      disabled={updateMutation.isPending}
                      onClick={() => setEditingId(null)}
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="flex items-center gap-2">
                      <span className={category.active ? ACTIVE_BADGE : INACTIVE_BADGE}>
                        {category.active ? 'Activa' : 'Inactiva'}
                      </span>
                      <span className="text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]">
                        {category.name}
                      </span>
                      <span className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]">
                        {`Orden: ${category.sortOrder}`}
                      </span>
                    </span>

                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" className={BUTTON_SECONDARY} onClick={() => startEdit(category)}>
                        Editar
                      </button>
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={updateMutation.isPending}
                        onClick={() => toggleActive(category)}
                      >
                        {category.active ? 'Desactivar' : 'Reactivar'}
                      </button>
                      {!isConfirming && (
                        <button
                          type="button"
                          className={BUTTON_DANGER}
                          disabled={deleteMutation.isPending}
                          onClick={() => setConfirmingId(category.id)}
                        >
                          Borrar
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {rowError && (
                  <p role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {rowError.message}
                  </p>
                )}

                {isConfirming && (
                  <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
                    <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                      {`Si tiene productos cargados, el servidor va a rechazar el borrado — desactivala en ese caso. ${DEACTIVATE_CATEGORY_EXPLANATION}`}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={BUTTON_DANGER}
                        disabled={deleteMutation.isPending}
                        onClick={() => confirmDelete(category.id)}
                      >
                        Confirmar borrado
                      </button>
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={deleteMutation.isPending}
                        onClick={() => setConfirmingId(null)}
                      >
                        Volver
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function SizesSection({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const sizesQuery = useSizes(token);
  const sizes = sizesQuery.data ?? [];

  const [newName, setNewName] = useState('');
  const [newSortOrder, setNewSortOrder] = useState('0');
  const [formError, setFormError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSortOrder, setEditSortOrder] = useState('0');

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: SIZES_KEY });

  const createMutation = useMutation({
    mutationFn: (input: { name: string; sortOrder: number }) => createSize(token, input),
    onSuccess: () => {
      invalidate();
      setNewName('');
      setNewSortOrder('0');
      setFormError(null);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<SizeOption> }) => updateSize(token, id, input),
    onSettled: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSize(token, id),
    onSettled: invalidate,
  });

  useCloseOnSettle(activeRowId, deleteMutation.isPending, deleteMutation.error, confirmingId, setConfirmingId);

  function handleCreate() {
    const trimmed = newName.trim();
    if (trimmed === '') {
      setFormError('Ingresá un nombre.');
      return;
    }
    setFormError(null);
    createMutation.mutate({ name: trimmed, sortOrder: Number(newSortOrder) || 0 });
  }

  function startEdit(size: SizeOption) {
    setEditingId(size.id);
    setEditName(size.name);
    setEditSortOrder(String(size.sortOrder));
  }

  function saveEdit(id: string) {
    setActiveRowId(id);
    updateMutation.mutate(
      { id, input: { name: editName.trim(), sortOrder: Number(editSortOrder) || 0 } },
      { onSuccess: () => setEditingId(null) },
    );
  }

  function confirmDelete(id: string) {
    setActiveRowId(id);
    deleteMutation.mutate(id);
  }

  const createError = createMutation.error instanceof Error ? createMutation.error.message : null;

  return (
    <section className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
      <h3 className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
        Tamaños
      </h3>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            Nombre
          </span>
          <input
            type="text"
            aria-label="Nombre del tamaño"
            value={newName}
            disabled={createMutation.isPending}
            onChange={(event) => {
              setNewName(event.target.value);
              setFormError(null);
            }}
            className={TEXT_INPUT}
          />
        </label>
        <label className="flex w-24 flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            Orden
          </span>
          <input
            type="number"
            aria-label="Orden del tamaño"
            value={newSortOrder}
            disabled={createMutation.isPending}
            onChange={(event) => setNewSortOrder(event.target.value)}
            className={TEXT_INPUT}
          />
        </label>
        <button type="button" className={BUTTON_PRIMARY} disabled={createMutation.isPending} onClick={handleCreate}>
          Agregar
        </button>
      </div>

      {formError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {formError}
        </p>
      )}
      {createError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {createError}
        </p>
      )}

      {sizesQuery.isLoading && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando…
        </p>
      )}
      {sizesQuery.isError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudieron cargar los tamaños.
        </p>
      )}
      {sizesQuery.data && sizes.length === 0 && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
          Todavía no hay tamaños.
        </p>
      )}

      {sizes.length > 0 && (
        <ul aria-label="Tamaños" className="flex flex-col gap-2">
          {sizes.map((size) => {
            const isEditing = editingId === size.id;
            const isConfirming = confirmingId === size.id;
            const rowError = activeRowId === size.id ? updateMutation.error ?? deleteMutation.error : null;

            return (
              <li
                key={size.id}
                className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-line)] p-3"
              >
                {isEditing ? (
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="flex flex-1 flex-col gap-1">
                      <span className="sr-only">Nombre</span>
                      <input
                        type="text"
                        aria-label={`Nombre de ${size.name}`}
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        className={TEXT_INPUT}
                      />
                    </label>
                    <label className="flex w-24 flex-col gap-1">
                      <span className="sr-only">Orden</span>
                      <input
                        type="number"
                        aria-label={`Orden de ${size.name}`}
                        value={editSortOrder}
                        onChange={(event) => setEditSortOrder(event.target.value)}
                        className={TEXT_INPUT}
                      />
                    </label>
                    <button
                      type="button"
                      className={BUTTON_PRIMARY}
                      disabled={updateMutation.isPending}
                      onClick={() => saveEdit(size.id)}
                    >
                      Guardar
                    </button>
                    <button
                      type="button"
                      className={BUTTON_SECONDARY}
                      disabled={updateMutation.isPending}
                      onClick={() => setEditingId(null)}
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="flex items-center gap-2">
                      <span className="text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]">
                        {size.name}
                      </span>
                      <span className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]">
                        {`Orden: ${size.sortOrder}`}
                      </span>
                    </span>

                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" className={BUTTON_SECONDARY} onClick={() => startEdit(size)}>
                        Editar
                      </button>
                      {!isConfirming && (
                        <button
                          type="button"
                          className={BUTTON_DANGER}
                          disabled={deleteMutation.isPending}
                          onClick={() => setConfirmingId(size.id)}
                        >
                          Borrar
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {rowError && (
                  <p role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {rowError.message}
                  </p>
                )}

                {isConfirming && (
                  <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
                    <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                      Si algún producto ya usa este tamaño, el servidor va a rechazar el borrado. Esto borra la fila,
                      no se puede deshacer.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={BUTTON_DANGER}
                        disabled={deleteMutation.isPending}
                        onClick={() => confirmDelete(size.id)}
                      >
                        Confirmar borrado
                      </button>
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={deleteMutation.isPending}
                        onClick={() => setConfirmingId(null)}
                      >
                        Volver
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
