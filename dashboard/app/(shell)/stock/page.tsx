'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SessionGate, useGateSession } from '../../../components/session/session-gate';
import { STOCK_QUERY_KEY, useStock } from '../../../lib/stock/use-stock';
import { IngredientTable } from '../../../components/stock/ingredient-table';
import { IngredientPanel } from '../../../components/stock/ingredient-panel';
import { IngredientEditor } from '../../../components/stock/ingredient-editor';
import { MovementFeed } from '../../../components/stock/movement-feed';
import { BUTTON_PRIMARY, TEXT_INPUT } from '../../../components/stock/movement-form';
import type { StockIngredient } from '../../../lib/stock/types';

type StockTab = 'insumos' | 'movimientos';

/** `null` = editor cerrado (reposo); `{ ingredientId: null }` = alta; `{ ingredientId: string }` = edición de ESE insumo. */
type EditorTarget = { ingredientId: string | null } | null;

/**
 * `/stock`: a diferencia de `/productos` (que staff también puede ver, con
 * permisos reducidos), esta pantalla es admin-only de punta a punta — nadie
 * con rol `staff` puede ver siquiera la tabla de insumos, mucho menos su
 * costo. El `Sidebar` ya oculta el link (`nav-items.ts`: `roles: ['admin']`),
 * pero eso es sólo una conveniencia de navegación — alguien podría tipear la
 * URL directo. Por eso esta ruta envuelve su contenido en un SEGUNDO
 * `SessionGate`, anidado adentro del que ya pone `app/(shell)/layout.tsx`
 * (que sólo exige "hay sesión válida", ver su comentario): con
 * `requiredRoles={['admin']}`, un staff ve el mismo cartel de "No tenés
 * permiso" que ya cubre `session-gate.test.tsx` para cualquier ruta
 * admin-only — nunca una pantalla en blanco, y mucho menos la tabla
 * (`StockScreen`, con su costo y su mínimo) llegando a montarse.
 */
export default function StockPage() {
  return (
    <SessionGate requiredRoles={['admin']}>
      <StockScreen />
    </SessionGate>
  );
}

const NEW_INGREDIENT_BUTTON = BUTTON_PRIMARY;

const TAB_BUTTON_CLASS = (active: boolean) =>
  `rounded-t-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
    active ? 'text-[color:var(--color-text-primary)]' : 'text-[color:var(--color-text-muted)]'
  }`;

/**
 * Contenido real de la pantalla — sólo llega a montarse (y a disparar
 * cualquiera de sus queries) cuando el `SessionGate` de arriba ya confirmó
 * rol `admin`. Aun así, `isAdmin` se calcula igual acá y se lo pasa a
 * `MovementFeed` como `enabled` (brief Task 11: mismo patrón `enabled:
 * isAdmin` que usa `/productos` con sus queries admin-only) — cinturón y
 * tiradores, nunca un reemplazo del gate de arriba.
 */
function StockScreen() {
  const session = useGateSession();
  const queryClient = useQueryClient();
  const token = session?.accessToken ?? '';
  const isAdmin = session?.user.role === 'admin';

  const [tab, setTab] = useState<StockTab>('insumos');
  const [search, setSearch] = useState('');
  const [belowMinimumOnly, setBelowMinimumOnly] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget>(null);
  const [partialFailureMessage, setPartialFailureMessage] = useState<string | null>(null);

  const { ingredients, isLoading, error } = useStock(token, includeArchived);

  /**
   * `STOCK_QUERY_KEY` (Task 6) es una clave CONSTANTE — no incluye
   * `includeArchived` — así que tocar el toggle de archivados sólo cambia el
   * `queryFn` que `useStock` le pasa a React Query en el siguiente render,
   * nunca la clave en sí. Sin esto, React Query seguiría mostrando los datos
   * cacheados de ANTES del toggle (mismo `queryKey`, ninguna de las señales
   * que React Query usa para refetchear solo — mount, invalidación, foco —
   * ocurre por sí sola acá). Se fuerza acá, en un efecto que corre DESPUÉS
   * del render que ya actualizó el `queryFn` de `useStock` con el nuevo
   * `includeArchived` — así el refetch que dispara la invalidación usa ese
   * `queryFn` nuevo, nunca el viejo. El `ref` evita invalidar también en el
   * montaje inicial (ya cubierto por la carga normal de `useStock`).
   */
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    void queryClient.invalidateQueries({ queryKey: STOCK_QUERY_KEY });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeArchived]);

  // Búsqueda y filtro de "bajo mínimo": en estado local, aplicados sobre la
  // lista YA pedida — nunca una query nueva por cada tecleo (brief Task 11).
  const filteredIngredients = useMemo(() => {
    const term = search.trim().toLowerCase();
    return ingredients.filter((ingredient) => {
      if (term !== '' && !ingredient.name.toLowerCase().includes(term)) {
        return false;
      }
      if (belowMinimumOnly && !ingredient.belowMinimum) {
        return false;
      }
      return true;
    });
  }, [ingredients, search, belowMinimumOnly]);

  const selectedIngredient: StockIngredient | null = selectedId
    ? (ingredients.find((ingredient) => ingredient.ingredientId === selectedId) ?? null)
    : null;

  const editingIngredient: StockIngredient | null = editorTarget?.ingredientId
    ? (ingredients.find((ingredient) => ingredient.ingredientId === editorTarget.ingredientId) ?? null)
    : null;

  if (!session) {
    return null;
  }

  function handleNewIngredient() {
    setPartialFailureMessage(null);
    setEditorTarget({ ingredientId: null });
  }

  function handleEditIngredient(ingredient: StockIngredient) {
    setPartialFailureMessage(null);
    setEditorTarget({ ingredientId: ingredient.ingredientId });
  }

  /**
   * Mismo contrato que `handleCloseEditor` de `/productos` (Task 9/10):
   * `partialFailureMessageFromEditor` viene seteado SOLO cuando
   * `IngredientEditor` creó el insumo pero la existencia inicial que el
   * usuario cargó falló después (ver el comentario grande de
   * `IngredientEditor.saveMutation`) — nunca ante un cierre normal. Acá NO se
   * limpia ante un cierre normal (`undefined`): tiene que sobrevivir
   * justamente a ESE cierre. El reset vive en `handleNewIngredient`/
   * `handleEditIngredient` de arriba, la próxima vez que se abra el editor.
   */
  function handleCloseEditor(partialFailureMessageFromEditor?: string) {
    setEditorTarget(null);
    if (partialFailureMessageFromEditor) {
      setPartialFailureMessage(partialFailureMessageFromEditor);
    }
  }

  return (
    <div className="theme-ops-light flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
          Stock
        </h1>
        <button type="button" className={NEW_INGREDIENT_BUTTON} onClick={handleNewIngredient}>
          Nuevo insumo
        </button>
      </div>

      {partialFailureMessage && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {partialFailureMessage}
        </p>
      )}

      <div
        role="tablist"
        aria-label="Secciones de Stock"
        className="flex gap-2 border-b border-[color:var(--color-line)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'insumos'}
          onClick={() => setTab('insumos')}
          className={TAB_BUTTON_CLASS(tab === 'insumos')}
        >
          Insumos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'movimientos'}
          onClick={() => setTab('movimientos')}
          className={TAB_BUTTON_CLASS(tab === 'movimientos')}
        >
          Movimientos
        </button>
      </div>

      {tab === 'insumos' && (
        <div className="flex flex-col gap-4 lg:flex-row">
          <div className="flex flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <input
                type="text"
                aria-label="Buscar insumo"
                placeholder="Buscar por nombre…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className={`${TEXT_INPUT} max-w-xs`}
              />
              <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                <input
                  type="checkbox"
                  aria-label="Por debajo del mínimo"
                  checked={belowMinimumOnly}
                  onChange={(event) => setBelowMinimumOnly(event.target.checked)}
                />
                Por debajo del mínimo
              </label>
              <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                <input
                  type="checkbox"
                  aria-label="Mostrar archivados"
                  checked={includeArchived}
                  onChange={(event) => setIncludeArchived(event.target.checked)}
                />
                Mostrar archivados
              </label>
            </div>

            {isLoading && (
              <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
                Cargando insumos…
              </p>
            )}

            {error && (
              <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                No se pudieron cargar los insumos.
              </p>
            )}

            {!isLoading && !error && (
              <IngredientTable
                ingredients={filteredIngredients}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            )}
          </div>

          {selectedIngredient && (
            <div className="lg:w-96">
              <IngredientPanel
                token={token}
                ingredient={selectedIngredient}
                onEdit={() => handleEditIngredient(selectedIngredient)}
              />
            </div>
          )}
        </div>
      )}

      {tab === 'movimientos' && <MovementFeed token={token} enabled={isAdmin} />}

      {editorTarget && (
        <IngredientEditor token={token} ingredient={editingIngredient} onClose={handleCloseEditor} />
      )}
    </div>
  );
}
