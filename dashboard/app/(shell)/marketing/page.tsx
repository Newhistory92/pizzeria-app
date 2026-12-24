'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SessionGate, useGateSession } from '../../../components/session/session-gate';
import { PerformanceTab } from '../../../components/marketing/performance-tab';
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
import type { MarketingSummaryRow, PeriodChoice } from '../../../lib/marketing/types';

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

  function handleCloseEditor() {
    setEditorTarget(null);
  }

  const editingPromotion =
    editorTarget?.kind === 'promotion' && editorTarget.id !== null
      ? (promotionsQuery.data?.find((promotion) => promotion.id === editorTarget.id) ?? null)
      : null;
  const editingCoupon =
    editorTarget?.kind === 'coupon' && editorTarget.id !== null
      ? (couponsQuery.data?.find((coupon) => coupon.id === editorTarget.id) ?? null)
      : null;
  const editingCombo =
    editorTarget?.kind === 'combo' && editorTarget.id !== null
      ? (combosQuery.data?.find((combo) => combo.id === editorTarget.id) ?? null)
      : null;
  const editingReward =
    editorTarget?.kind === 'reward' && editorTarget.id !== null
      ? (rewardsQuery.data?.find((reward) => reward.id === editorTarget.id) ?? null)
      : null;

  return (
    <div className="flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">
      <h1 className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
        Marketing
      </h1>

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
          {summaryQuery.isLoading && (
            <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
              Cargando resumen…
            </p>
          )}

          {summaryQuery.isError && (
            <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
              No se pudo cargar el resumen.
            </p>
          )}

          {summaryQuery.data && (
            <PerformanceTab
              summary={summaryQuery.data}
              choice={choice}
              onChoiceChange={setChoice}
              onEdit={handleEditRow}
            />
          )}
        </>
      )}

      {tab === 'carga' && <CatalogTab token={token} onOpenEditor={setEditorTarget} />}

      {editorTarget?.kind === 'promotion' && (
        <PromotionEditor
          key={editorTarget.id ?? 'new'}
          token={token}
          promotion={editingPromotion}
          onClose={handleCloseEditor}
        />
      )}
      {editorTarget?.kind === 'coupon' && (
        <CouponEditor
          key={editorTarget.id ?? 'new'}
          token={token}
          coupon={editingCoupon}
          onClose={handleCloseEditor}
        />
      )}
      {editorTarget?.kind === 'combo' && (
        <ComboEditor
          key={editorTarget.id ?? 'new'}
          token={token}
          combo={editingCombo}
          onClose={handleCloseEditor}
        />
      )}
      {editorTarget?.kind === 'reward' && (
        <RewardEditor
          key={editorTarget.id ?? 'new'}
          token={token}
          reward={editingReward}
          onClose={handleCloseEditor}
        />
      )}
    </div>
  );
}
