'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { fetchCombos, fetchCoupons, fetchPromotions, fetchRewards } from '../../lib/marketing/api';
import {
  COMBOS_KEY,
  COUPONS_KEY,
  PROMOTIONS_KEY,
  REWARDS_KEY,
  useComboMutations,
  useCouponMutations,
  usePromotionMutations,
  useRewardMutations,
  type AbmMutationsResult,
} from '../../lib/marketing/use-marketing';
import type {
  AdminComboDto,
  AdminCouponDto,
  AdminLoyaltyRewardDto,
  AdminPromotionDto,
} from '../../lib/marketing/types';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY } from '../stock/movement-form';

export type EditorKind = 'promotion' | 'coupon' | 'combo' | 'reward';

/** Target que `CatalogTab` le pasa al host para que abra el editor que corresponda. */
export interface EditorTarget {
  kind: EditorKind;
  /** `null` = alta. */
  id: string | null;
}

export interface CatalogTabProps {
  token: string;
  onOpenEditor: (target: EditorTarget) => void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

const SECTION_LABEL_CLASS =
  'text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]';

const BADGE_BASE =
  'self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold';
const ACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-success-soft)] text-[color:var(--color-success)]`;
const INACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

/**
 * Texto de la confirmación de "desactivar", citado tal cual lo pide el
 * design doc (ver brief Task 14): dice lo que REALMENTE pasa — deja de
 * aplicarse de acá en adelante y los pedidos que ya la usaron no se tocan.
 * Nunca "eliminar", nunca "no se puede deshacer" (reactivar sí se deshace,
 * misma asimetría que `archiveMutation`/`restoreMutation` en
 * `ingredient-editor.tsx`).
 */
const DEACTIVATE_EXPLANATION =
  'Deja de aplicarse de acá en adelante: los pedidos ya hechos no se tocan. Podés reactivarlo cuando quieras.';

/** Fila ya normalizada para el render genérico de cada sección. */
interface CatalogRow {
  id: string;
  label: string;
  active: boolean;
}

/** Id de la fila cuya confirmación de desactivar está abierta, si hay una. */
interface ConfirmingRow {
  kind: EditorKind;
  id: string;
}

/**
 * Finding 1 (revisión final del branch completo): `mutationError` de cada
 * ABM es UN solo estado por `kind` (el hook `useAbmMutations` se llama una
 * sola vez por sección) — nunca supo, antes de esto, A QUÉ FILA pertenecía
 * el único error/pending que puede haber en vuelo a la vez. Como "Desactivar"
 * /"Reactivar"/"Confirmar"/"Volver" quedan `disabled={isMutating}` para TODA
 * la sección mientras una mutación de ese `kind` está en vuelo, sólo puede
 * haber una fila "activa" por `kind` en un momento dado — rastrear ese único
 * id alcanza para que el error se pinte en la fila correcta y nunca se filtre
 * a otra.
 */
function emptyActiveRows(): Record<EditorKind, string | null> {
  return { promotion: null, coupon: null, combo: null, reward: null };
}

/**
 * Cierra el panel de confirmación de "Desactivar" recién cuando la mutación
 * de ESE `kind` resolvió sin error — nunca de forma sincrónica apenas se la
 * dispara (Finding 1: antes, `setConfirming(null)` corría inmediatamente
 * después de `update(...)`, cerrando el panel —y con él, la única superficie
 * donde se pintaba `mutationError`— antes de que la mutación pudiera siquiera
 * haber resuelto). Mismo patrón `wasPendingRef` que ya usan los cuatro
 * editores de modal (`PromotionEditor` y el resto) para detectar el settle de
 * una mutación que no expone un callback de éxito propio.
 */
function useCloseConfirmOnSettle(
  kind: EditorKind,
  isPending: boolean,
  error: Error | null,
  confirming: ConfirmingRow | null,
  setConfirming: (value: ConfirmingRow | null) => void,
) {
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !isPending && !error && confirming?.kind === kind) {
      setConfirming(null);
    }
    wasPendingRef.current = isPending;
  }, [kind, isPending, error, confirming, setConfirming]);
}

/**
 * Pestaña "Carga" del dashboard de marketing: el ABM de las cuatro
 * entidades (promos, cupones, combos, premios). No monta ningún editor —
 * sólo pide al host que abra el que corresponda (`onOpenEditor`), con
 * `id: null` para el alta. La única acción que resuelve acá, sin editor de
 * por medio, es desactivar una fila (PATCH directo `{ active: false }`
 * sobre la mutación de ABM del Task 8), con confirmación de dos pasos EN LA
 * FILA (nunca `window.confirm`, mismo patrón que `confirmingArchive` de
 * `ingredient-editor.tsx` pero en línea en vez de en el pie de un modal).
 *
 * Las cuatro listas se piden acá mismo con `useQuery` + las claves/fetchers
 * del Task 6/8 (gap documentado en el brief: Task 8 sólo exportó mutaciones
 * y claves, nunca un hook de lista propio). Muestra activos E inactivos —
 * a diferencia del filtrado de "Cómo van", acá el admin necesita ver y
 * reactivar lo inactivo también.
 */
export function CatalogTab({ token, onOpenEditor }: CatalogTabProps) {
  const [confirming, setConfirming] = useState<ConfirmingRow | null>(null);
  // Finding 1: qué fila disparó la última mutación de cada `kind` — ver el
  // comentario grande de `emptyActiveRows`.
  const [activeRows, setActiveRows] = useState<Record<EditorKind, string | null>>(emptyActiveRows);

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

  const promotionMutations = usePromotionMutations(token);
  const couponMutations = useCouponMutations(token);
  const comboMutations = useComboMutations(token);
  const rewardMutations = useRewardMutations(token);

  // Finding 1: cierra el panel de "Desactivar" recién cuando la mutación de
  // CADA `kind` resolvió sin error — nunca de forma sincrónica. Cuatro
  // llamadas fijas (nunca condicionales), una por `kind`.
  useCloseConfirmOnSettle('promotion', promotionMutations.isPending, promotionMutations.error, confirming, setConfirming);
  useCloseConfirmOnSettle('coupon', couponMutations.isPending, couponMutations.error, confirming, setConfirming);
  useCloseConfirmOnSettle('combo', comboMutations.isPending, comboMutations.error, confirming, setConfirming);
  useCloseConfirmOnSettle('reward', rewardMutations.isPending, rewardMutations.error, confirming, setConfirming);

  function openConfirm(kind: EditorKind, id: string) {
    setConfirming({ kind, id });
  }

  function cancelConfirm() {
    setConfirming(null);
  }

  function deactivate(kind: EditorKind, id: string) {
    const mutations: Record<EditorKind, AbmMutationsResult<unknown, { active: boolean }>> = {
      promotion: promotionMutations,
      coupon: couponMutations,
      combo: comboMutations,
      reward: rewardMutations,
    };
    // Finding 1: NO se cierra el panel acá de forma sincrónica — lo cierra
    // `useCloseConfirmOnSettle` de arriba, y sólo si la mutación resuelve sin
    // error. `activeRows[kind]` marca esta fila como la dueña del próximo
    // error/pending de este `kind`, para que el render sepa en qué fila
    // pintarlo (y nunca lo pinte en otra).
    setActiveRows((prev) => ({ ...prev, [kind]: id }));
    mutations[kind].update(id, { active: false });
  }

  function reactivate(kind: EditorKind, id: string) {
    const mutations: Record<EditorKind, AbmMutationsResult<unknown, { active: boolean }>> = {
      promotion: promotionMutations,
      coupon: couponMutations,
      combo: comboMutations,
      reward: rewardMutations,
    };
    setActiveRows((prev) => ({ ...prev, [kind]: id }));
    mutations[kind].update(id, { active: true });
  }

  return (
    <div className="flex flex-col gap-6">
      <CatalogSection
        kind="promotion"
        title="Promociones"
        altaLabel="Nueva promoción"
        query={promotionsQuery}
        toRow={(promotion: AdminPromotionDto) => ({ id: promotion.id, label: promotion.name, active: promotion.active })}
        onOpenEditor={onOpenEditor}
        confirming={confirming}
        onConfirm={openConfirm}
        onCancelConfirm={cancelConfirm}
        onDeactivate={deactivate}
        onReactivate={reactivate}
        isMutating={promotionMutations.isPending}
        mutationError={promotionMutations.error}
        activeRowId={activeRows.promotion}
      />

      <CatalogSection
        kind="coupon"
        title="Cupones"
        altaLabel="Nuevo cupón"
        query={couponsQuery}
        toRow={(coupon: AdminCouponDto) => ({ id: coupon.id, label: coupon.code, active: coupon.active })}
        onOpenEditor={onOpenEditor}
        confirming={confirming}
        onConfirm={openConfirm}
        onCancelConfirm={cancelConfirm}
        onDeactivate={deactivate}
        onReactivate={reactivate}
        isMutating={couponMutations.isPending}
        mutationError={couponMutations.error}
        activeRowId={activeRows.coupon}
      />

      <CatalogSection
        kind="combo"
        title="Combos"
        altaLabel="Nuevo combo"
        query={combosQuery}
        toRow={(combo: AdminComboDto) => ({ id: combo.id, label: combo.name, active: combo.active })}
        onOpenEditor={onOpenEditor}
        confirming={confirming}
        onConfirm={openConfirm}
        onCancelConfirm={cancelConfirm}
        onDeactivate={deactivate}
        onReactivate={reactivate}
        isMutating={comboMutations.isPending}
        mutationError={comboMutations.error}
        activeRowId={activeRows.combo}
      />

      <CatalogSection
        kind="reward"
        title="Premios"
        altaLabel="Nuevo premio"
        query={rewardsQuery}
        toRow={(reward: AdminLoyaltyRewardDto) => ({ id: reward.id, label: reward.name, active: reward.active })}
        onOpenEditor={onOpenEditor}
        confirming={confirming}
        onConfirm={openConfirm}
        onCancelConfirm={cancelConfirm}
        onDeactivate={deactivate}
        onReactivate={reactivate}
        isMutating={rewardMutations.isPending}
        mutationError={rewardMutations.error}
        activeRowId={activeRows.reward}
      />
    </div>
  );
}

interface CatalogSectionProps<Dto> {
  kind: EditorKind;
  title: string;
  altaLabel: string;
  query: UseQueryResult<Dto[], Error>;
  toRow: (item: Dto) => CatalogRow;
  onOpenEditor: (target: EditorTarget) => void;
  confirming: ConfirmingRow | null;
  onConfirm: (kind: EditorKind, id: string) => void;
  onCancelConfirm: () => void;
  onDeactivate: (kind: EditorKind, id: string) => void;
  onReactivate: (kind: EditorKind, id: string) => void;
  isMutating: boolean;
  mutationError: Error | null;
  /** Finding 1: id de la fila dueña del `mutationError`/`isMutating` actuales — ver `emptyActiveRows`. */
  activeRowId: string | null;
}

/**
 * Una sección del ABM: título, botón de alta y la lista (activos e
 * inactivos). Genérica sobre el DTO de cada entidad — `toRow` normaliza a
 * `CatalogRow` así el render de la fila (y la confirmación de desactivar)
 * se escribe una sola vez para las cuatro.
 */
function CatalogSection<Dto>({
  kind,
  title,
  altaLabel,
  query,
  toRow,
  onOpenEditor,
  confirming,
  onConfirm,
  onCancelConfirm,
  onDeactivate,
  onReactivate,
  isMutating,
  mutationError,
  activeRowId,
}: CatalogSectionProps<Dto>) {
  const rows = query.data?.map(toRow) ?? [];

  return (
    <section className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className={SECTION_LABEL_CLASS}>{title}</h3>
        <button type="button" className={BUTTON_PRIMARY} onClick={() => onOpenEditor({ kind, id: null })}>
          {altaLabel}
        </button>
      </div>

      {query.isLoading && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando…
        </p>
      )}

      {query.isError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudo cargar la lista.
        </p>
      )}

      {query.data && rows.length === 0 && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
          Todavía no hay nada acá.
        </p>
      )}

      {rows.length > 0 && (
        <ul aria-label={title} className="flex flex-col gap-2">
          {rows.map((row) => {
            const isConfirming = confirming !== null && confirming.kind === kind && confirming.id === row.id;
            // Finding 1: el error se pinta en ESTA fila sólo si fue ella la
            // que disparó la mutación que falló (`activeRowId === row.id`) —
            // nunca en cualquier otra fila de la misma sección — e
            // independientemente de si el panel de confirmación sigue
            // abierto o no (antes, `mutationError` sólo se pintaba DENTRO de
            // ese panel, que para "Desactivar" se cerraba de forma
            // sincrónica antes de que la mutación pudiera resolver, y
            // "Reactivar" ni siquiera abría un panel donde pintarlo).
            const rowError = activeRowId === row.id ? mutationError : null;

            return (
              <li
                key={row.id}
                className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-line)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenEditor({ kind, id: row.id })}
                    className="flex flex-1 items-center gap-2 text-left text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]"
                  >
                    <span className={row.active ? ACTIVE_BADGE : INACTIVE_BADGE}>
                      {row.active ? 'Activo' : 'Inactivo'}
                    </span>
                    {row.label}
                  </button>

                  {!isConfirming && row.active && (
                    <button
                      type="button"
                      className={BUTTON_DANGER}
                      disabled={isMutating}
                      onClick={() => onConfirm(kind, row.id)}
                    >
                      Desactivar
                    </button>
                  )}

                  {!isConfirming && !row.active && (
                    <button
                      type="button"
                      className={BUTTON_DANGER}
                      disabled={isMutating}
                      onClick={() => onReactivate(kind, row.id)}
                    >
                      Reactivar
                    </button>
                  )}
                </div>

                {rowError && (
                  <p role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                    {rowError.message}
                  </p>
                )}

                {isConfirming && (
                  <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] p-3">
                    <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                      {DEACTIVATE_EXPLANATION}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={BUTTON_DANGER}
                        disabled={isMutating}
                        onClick={() => onDeactivate(kind, row.id)}
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={isMutating}
                        onClick={onCancelConfirm}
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
