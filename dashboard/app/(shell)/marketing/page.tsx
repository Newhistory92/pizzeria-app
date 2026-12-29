'use client';

import { useEffect, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { SessionGate, useGateSession } from '../../../components/session/session-gate';
import { PerformanceTab, PeriodSelector } from '../../../components/marketing/performance-tab';
import { CatalogTab, type EditorTarget } from '../../../components/marketing/catalog-tab';
import { PromotionEditor } from '../../../components/marketing/promotion-editor';
import { CouponEditor } from '../../../components/marketing/coupon-editor';
import { ComboEditor } from '../../../components/marketing/combo-editor';
import { RewardEditor } from '../../../components/marketing/reward-editor';
import {
  COMBOS_KEY,
  COUPONS_KEY,
  PROMOTIONS_KEY,
  REWARDS_KEY,
  useMarketingSummary,
} from '../../../lib/marketing/use-marketing';
import { fetchCombos, fetchCoupons, fetchPromotions, fetchRewards } from '../../../lib/marketing/api';
import { periodKindFor, reportDateFor } from '../../../lib/marketing/period';
import type { MarketingSummaryComboRow, MarketingSummaryRow, PeriodChoice } from '../../../lib/marketing/types';
import { SURFACE_RAISED } from '../../../lib/ui/surface';
import { BUTTON_BASE } from '../../../components/stock/movement-form';

type MarketingTab = 'como-van' | 'carga';

/**
 * `/marketing`: mismo gate admin-only anidado que `/stock` (ver el
 * comentario grande de `StockPage`) — con una única diferencia explícita a
 * propósito: SIN `theme-ops-light`. El design doc es terminante en esto:
 * "Tema: igual que Finanzas, sin `theme-ops-light`. Marketing es una
 * pantalla de Negocio, no de Operación." (`StockScreen` de abajo lo tiene
 * porque Stock SÍ es Operación).
 */
export default function MarketingPage() {
  return (
    <SessionGate requiredRoles={['admin']}>
      <MarketingScreen />
    </SessionGate>
  );
}

const TAB_BUTTON_CLASS = (active: boolean) =>
  `rounded-t-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
    active ? 'text-[color:var(--color-text-primary)]' : 'text-[color:var(--color-text-muted)]'
  }`;

/**
 * Traduce la fila clickeada de la pestaña "Cómo van" al `EditorTarget` que
 * entienden los cuatro editores de ABM (mismo tipo que ya usa `CatalogTab`
 * para `onOpenEditor`). `quote_honor` no tiene entidad propia detrás (ver
 * `DiscountTable`: es la única fila sin `onClick`), así que nunca debería
 * llegar hasta acá — igual se cubre devolviendo `null` por si alguna vez
 * deja de ser así, en vez de asumir un `sourceId` que no existe.
 */
function editorTargetForRow(row: MarketingSummaryRow): EditorTarget | null {
  if (row.sourceId === null) {
    return null;
  }
  switch (row.kind) {
    case 'promotion':
      return { kind: 'promotion', id: row.sourceId };
    case 'coupon':
      return { kind: 'coupon', id: row.sourceId };
    case 'loyalty_reward':
      return { kind: 'reward', id: row.sourceId };
    case 'quote_honor':
      return null;
  }
}

/**
 * Resultado de buscar, en la lista de ABM correspondiente, la entidad que
 * hay que precargar en un editor ya abierto para EDICIÓN
 * (`editorTarget.id !== null`). Ver el comentario grande de
 * `lookupEditorEntity` sobre por qué esto no puede colapsar a un simple
 * `T | null`: las filas de "Cómo van" (`PerformanceTab`) vienen del
 * resumen, no de estas cuatro listas — así que el `id` de una fila
 * clickeada ahí puede llegar ANTES de que su lista propia haya terminado
 * de cargar, o mientras esa lista está en error, y las dos cosas tienen
 * que distinguirse de "no existe" o de "alta".
 */
type EditorEntityLookup<T> =
  | { status: 'alta' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'found'; entity: T };

/**
 * `id === null` es siempre alta, sin tocar la query. Si no, la entidad
 * SÓLO se da por encontrada cuando la lista ya resolvió con éxito y el id
 * aparece en ella — mientras la lista sigue en vuelo (`isLoading`) o
 * terminó en error (`isError`), o si terminó bien pero el id no está,
 * se devuelve un estado explícito (`loading`/`error`) que el render usa
 * para NO montar el editor todavía, o para mostrar un error — nunca
 * colapsando ninguno de esos casos a `entity: null`, que es exactamente
 * lo que los cuatro editores de este dominio interpretan como "alta"
 * (`promotion: null` → `PromotionEditor` arranca en modo creación, con
 * "Guardar" cableado a `mutations.create`, mismo patrón en los otros
 * tres). Sin esta distinción, un admin que quiere EDITAR una entidad
 * cuya lista todavía no cargó (o falló) terminaba, sin ningún aviso,
 * creando una entidad nueva y duplicada en vez de editar la que quería.
 *
 * Finding 2 (revisión final del branch completo, sobre el fix de la Task
 * 15): `query.data` se chequea PRIMERO, antes que `query.isLoading`/
 * `query.isError`. En TanStack Query v5 un REFETCH EN BACKGROUND que falla
 * deja `status: 'error'` (`isError: true`) pero CONSERVA el `data` de la
 * última respuesta exitosa — no lo vacía. La versión anterior chequeaba
 * `isError` antes que `data`, así que un admin con el editor ya abierto,
 * escribiendo, que sufría un refetch de fondo fallido (blip de red, o la
 * propia invalidación de `useAbmMutations` del Task 8 corriendo contra una
 * conexión intermitente) se encontraba el editor real reemplazado por el
 * overlay de error — perdiendo lo que tenía tipeado — AUNQUE la entidad
 * siguiera ahí, intacta, en `query.data`. Revisar `data` primero conserva
 * el fix original de la Task 15 (nunca cae a alta cuando `id` no es null y
 * la entidad de verdad no está) sin tratar "también hubo un refetch de
 * fondo fallido, pero ya tengo el dato" como motivo para destruir un editor
 * abierto.
 */
function lookupEditorEntity<T extends { id: string }>(
  id: string | null,
  query: UseQueryResult<T[], Error>,
): EditorEntityLookup<T> {
  if (id === null) {
    return { status: 'alta' };
  }
  const entity = query.data?.find((item) => item.id === id) ?? null;
  if (entity) {
    return { status: 'found', entity };
  }
  if (query.data !== undefined) {
    // La lista ya resolvió con éxito (con o sin un refetch de fondo fallido
    // encima) y el id no aparece en ella.
    return { status: 'error' };
  }
  if (query.isLoading) {
    return { status: 'loading' };
  }
  return { status: 'error' };
}

const EDITOR_OVERLAY_CLASS =
  'fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4';
const EDITOR_OVERLAY_PANEL_CLASS = `flex w-full max-w-sm flex-col items-center gap-3 rounded-[var(--radius-lg)] p-5 text-center ${SURFACE_RAISED}`;
const EDITOR_OVERLAY_CLOSE_BUTTON = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
/** Finding 3: botón de "Reintentar" del resumen fallido — mismo estilo secundario que el resto de los botones de este archivo. */
const RETRY_BUTTON_CLASS = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;

/** Overlay mientras la lista de la entidad a editar todavía está en vuelo — nunca el editor en modo alta. */
function EditorLoadingOverlay() {
  return (
    <div className={EDITOR_OVERLAY_CLASS}>
      <div className={EDITOR_OVERLAY_PANEL_CLASS}>
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando…
        </p>
      </div>
    </div>
  );
}

/** Overlay cuando la lista de la entidad a editar falló o terminó sin encontrarla — nunca el editor en modo alta. */
function EditorErrorOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className={EDITOR_OVERLAY_CLASS}>
      <div role="alert" className={EDITOR_OVERLAY_PANEL_CLASS}>
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudo cargar esta entidad para editarla.
        </p>
        {/*
         * `onClick={() => onClose()}`, nunca `onClick={onClose}`: `onClose`
         * acá es siempre `handleCloseEditor`, que desde que acepta
         * `photoUploadErrorMessage?: string` (ver su comentario) recibiría
         * el `SyntheticEvent` del click como si fuera ese mensaje si se lo
         * pasara directo — `EditorErrorOverlay` tipa su propio prop como
         * `() => void`, pero eso no cambia lo que pasa en runtime con la
         * función real que le llega.
         */}
        <button type="button" className={EDITOR_OVERLAY_CLOSE_BUTTON} onClick={() => onClose()}>
          Cerrar
        </button>
      </div>
    </div>
  );
}

/**
 * Contenido real de la pantalla — sólo llega a montarse (y a disparar
 * cualquiera de sus queries) cuando el `SessionGate` de arriba ya confirmó
 * rol `admin`. `token`/`isAdmin` se calculan ACÁ, antes de cualquier hook,
 * exactamente como en `StockScreen` — todo hook de este componente
 * (`useState`, `useMarketingSummary`, los cuatro `useQuery` de ABM) se llama
 * sin condición alguna, en cada render, con el `if (!session) return null`
 * recién DESPUÉS de todos ellos.
 */
function MarketingScreen() {
  const session = useGateSession();
  const token = session?.accessToken ?? '';
  const isAdmin = session?.user.role === 'admin';

  const [tab, setTab] = useState<MarketingTab>('como-van');
  const [choice, setChoice] = useState<PeriodChoice>('ayer');
  /**
   * `null` = todavía no sabemos qué día es, desde la perspectiva del
   * servidor. La cadena del día comercial (ver el comentario grande más
   * abajo, en el `useEffect`) es la ÚNICA fuente que la actualiza — nunca
   * `new Date()`/`Date.now()`.
   */
  const [serverBusinessDate, setServerBusinessDate] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);
  /**
   * Mensaje de un fallo de imagen tras un guardado de datos exitoso del
   * banner de una promoción (ver `PromotionEditor.onClose`) — mismo patrón
   * que `photoUploadError` de `/productos`. Se limpia "ajustando estado
   * durante el render" (mismo patrón que el `loadedKey` de los editores):
   * cada apertura de editor crea un objeto `EditorTarget` nuevo (ver
   * `handleEditRow`/`handleEditCombo`/`CatalogTab.onOpenEditor` más abajo),
   * así que compararlo por referencia contra el último que se vio alcanza
   * para detectar "se abrió un editor" sin necesitar un efecto.
   */
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [lastEditorTarget, setLastEditorTarget] = useState<EditorTarget | null>(null);
  if (editorTarget !== null && editorTarget !== lastEditorTarget) {
    setLastEditorTarget(editorTarget);
    setPhotoUploadError(null);
  }

  /**
   * Cadena del día comercial (la invariante central de esta pantalla, ver
   * brief Task 15): mientras no sepamos el día comercial del servidor, se
   * pide el resumen SIN `date` (`''`, que `useMarketingSummary`/
   * `fetchMarketingSummary` ya tratan como "que lo resuelva el backend por su
   * cuenta"). Apenas llega la primera respuesta exitosa, el efecto de abajo
   * guarda `currentBusinessDate` en `serverBusinessDate`; en el render
   * siguiente, `date` se recalcula con `reportDateFor` a partir de ESE valor
   * — lo que dispara una query NUEVA (distinta clave: `useMarketingSummary`
   * incluye `period`/`date` en su `queryKey`). Cambiar de `choice` una vez
   * que `serverBusinessDate` ya se conoce recalcula `date` de inmediato, sin
   * volver a pasar por la fase de arranque en `''`.
   */
  const date = serverBusinessDate === null ? '' : reportDateFor(choice, serverBusinessDate);
  const summaryQuery = useMarketingSummary(token, periodKindFor(choice), date);

  /**
   * Guarda el `currentBusinessDate` del servidor ante CADA respuesta
   * exitosa, no sólo la primera — es idempotente una vez que el día se
   * estabiliza, y protege contra la pestaña quedando abierta durante un
   * rollover real del día comercial (brief: "no se especializa 'sólo la
   * primera vez'"). Sincroniza estado de React contra una fuente externa
   * (la respuesta del backend) — exactamente el caso que
   * `react-hooks/set-state-in-effect` deja pasar con un `eslint-disable`
   * explícito en vez de pedir "derivarlo durante el render": acá no se
   * puede derivar durante el render porque hace falta ACUMULAR el último
   * `currentBusinessDate` conocido entre renders, no sólo leerlo del de
   * ahora — es la razón de ser de la cadena del día comercial (brief Task
   * 15, paso 4).
   */
  useEffect(() => {
    if (summaryQuery.data) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setServerBusinessDate(summaryQuery.data.currentBusinessDate);
    }
  }, [summaryQuery.data]);

  /**
   * Las cuatro listas de ABM, pedidas acá con las mismas claves/fetchers que
   * ya usa `CatalogTab` (Task 14) — duplicación intencional de la query
   * (misma clave ⇒ mismo registro de caché de React Query, nunca un segundo
   * llamado de red) para que esta página pueda resolver, por su cuenta, QUÉ
   * entidad hay que precargar en el editor abierto (`CatalogTab` no expone
   * sus listas internas, y su interfaz no se toca). Se llaman siempre, sin
   * importar qué pestaña está activa ni si hay algún editor abierto —
   * ningún hook de este componente es condicional.
   */
  const promotionsQuery = useQuery({
    queryKey: PROMOTIONS_KEY,
    queryFn: () => fetchPromotions(token),
    enabled: token !== '',
  });
  const couponsQuery = useQuery({
    queryKey: COUPONS_KEY,
    queryFn: () => fetchCoupons(token),
    enabled: token !== '',
  });
  const combosQuery = useQuery({
    queryKey: COMBOS_KEY,
    queryFn: () => fetchCombos(token),
    enabled: token !== '',
  });
  const rewardsQuery = useQuery({
    queryKey: REWARDS_KEY,
    queryFn: () => fetchRewards(token),
    enabled: token !== '',
  });

  if (!session) {
    return null;
  }

  function handleEditRow(row: MarketingSummaryRow) {
    const target = editorTargetForRow(row);
    if (target !== null) {
      setEditorTarget(target);
    }
  }

  /**
   * Finding 5: ruteo equivalente a `handleEditRow`, pero para las filas de
   * la tabla de combos — que vienen de `summary.combos`
   * (`MarketingSummaryComboRow`), no de `summary.rows`, así que no pasan
   * por `editorTargetForRow`. A diferencia de esa función, acá no hay
   * ningún caso análogo a `quote_honor`: todo combo de esta tabla tiene un
   * `comboId` real.
   */
  function handleEditCombo(row: MarketingSummaryComboRow) {
    setEditorTarget({ kind: 'combo', id: row.comboId });
  }

  /**
   * Contrato de `PromotionEditor.onClose` (igual que `ProductEditor.onClose`):
   * `photoUploadErrorMessage` viene seteado SOLO cuando el guardado de datos
   * salió bien pero la subida de la foto del banner después falló — nunca
   * ante un cierre normal ni ante un fallo del propio guardado. Los otros
   * tres editores (cupón/combo/premio) nunca mandan este argumento, así que
   * para ellos esto es un `setEditorTarget(null)` liso.
   */
  function handleCloseEditor(photoUploadErrorMessage?: string) {
    setEditorTarget(null);
    if (photoUploadErrorMessage) {
      setPhotoUploadError(photoUploadErrorMessage);
    }
  }

  const promotionLookup =
    editorTarget?.kind === 'promotion' ? lookupEditorEntity(editorTarget.id, promotionsQuery) : null;
  const couponLookup = editorTarget?.kind === 'coupon' ? lookupEditorEntity(editorTarget.id, couponsQuery) : null;
  const comboLookup = editorTarget?.kind === 'combo' ? lookupEditorEntity(editorTarget.id, combosQuery) : null;
  const rewardLookup = editorTarget?.kind === 'reward' ? lookupEditorEntity(editorTarget.id, rewardsQuery) : null;

  return (
    <div className="flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">
      <h1 className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
        Marketing
      </h1>

      {photoUploadError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {photoUploadError}
        </p>
      )}

      <div
        role="tablist"
        aria-label="Secciones de Marketing"
        className="flex gap-2 border-b border-[color:var(--color-line)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'como-van'}
          onClick={() => setTab('como-van')}
          className={TAB_BUTTON_CLASS(tab === 'como-van')}
        >
          Cómo van
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'carga'}
          onClick={() => setTab('carga')}
          className={TAB_BUTTON_CLASS(tab === 'carga')}
        >
          Carga
        </button>
      </div>

      {tab === 'como-van' && (
        <>
          {/*
           * Finding 3 (revisión final del branch completo): el selector de
           * período vive ACÁ, siempre montado y siempre clickeable, sin
           * importar en qué estado esté `summaryQuery` — nunca adentro de
           * `PerformanceTab` (que sólo se monta con `summaryQuery.data`
           * resuelto). Con `retry: false`/`refetchOnWindowFocus: false` en
           * el `QueryClient` (`query-provider.tsx`), una sola consulta
           * fallida (p. ej. al tocar "Mes") antes dejaba al admin frente a
           * un error sin ningún control para volver a "Ayer"/"Semana" ni
           * para reintentar el mismo período — los botones vivían adentro
           * de la rama de éxito, que dejaba de existir.
           */}
          <PeriodSelector choice={choice} onChoiceChange={setChoice} />

          {summaryQuery.isLoading && (
            <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
              Cargando resumen…
            </p>
          )}

          {summaryQuery.isError && (
            <div className="flex items-center gap-3">
              <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                No se pudo cargar el resumen.
              </p>
              <button type="button" className={RETRY_BUTTON_CLASS} onClick={() => void summaryQuery.refetch()}>
                Reintentar
              </button>
            </div>
          )}

          {summaryQuery.data && (
            <PerformanceTab summary={summaryQuery.data} onEdit={handleEditRow} onEditCombo={handleEditCombo} />
          )}
        </>
      )}

      {tab === 'carga' && <CatalogTab token={token} onOpenEditor={setEditorTarget} />}

      {promotionLookup?.status === 'loading' && <EditorLoadingOverlay />}
      {promotionLookup?.status === 'error' && <EditorErrorOverlay onClose={handleCloseEditor} />}
      {(promotionLookup?.status === 'alta' || promotionLookup?.status === 'found') && (
        <PromotionEditor
          key={editorTarget?.id ?? 'new'}
          token={token}
          promotion={promotionLookup.status === 'found' ? promotionLookup.entity : null}
          onClose={handleCloseEditor}
        />
      )}

      {couponLookup?.status === 'loading' && <EditorLoadingOverlay />}
      {couponLookup?.status === 'error' && <EditorErrorOverlay onClose={handleCloseEditor} />}
      {(couponLookup?.status === 'alta' || couponLookup?.status === 'found') && (
        <CouponEditor
          key={editorTarget?.id ?? 'new'}
          token={token}
          coupon={couponLookup.status === 'found' ? couponLookup.entity : null}
          onClose={handleCloseEditor}
        />
      )}

      {comboLookup?.status === 'loading' && <EditorLoadingOverlay />}
      {comboLookup?.status === 'error' && <EditorErrorOverlay onClose={handleCloseEditor} />}
      {(comboLookup?.status === 'alta' || comboLookup?.status === 'found') && (
        <ComboEditor
          key={editorTarget?.id ?? 'new'}
          token={token}
          combo={comboLookup.status === 'found' ? comboLookup.entity : null}
          onClose={handleCloseEditor}
        />
      )}

      {rewardLookup?.status === 'loading' && <EditorLoadingOverlay />}
      {rewardLookup?.status === 'error' && <EditorErrorOverlay onClose={handleCloseEditor} />}
      {(rewardLookup?.status === 'alta' || rewardLookup?.status === 'found') && (
        <RewardEditor
          key={editorTarget?.id ?? 'new'}
          token={token}
          reward={rewardLookup.status === 'found' ? rewardLookup.entity : null}
          onClose={handleCloseEditor}
        />
      )}
    </div>
  );
}
