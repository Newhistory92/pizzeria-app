'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deactivateZone, updateZone } from '../../lib/config/api';
import { ZONES_KEY } from '../../lib/config/use-config';
import type { AdminZone } from '../../lib/config/types';
import { formatMoneyFromCents } from '../../lib/format/money';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY } from '../stock/movement-form';

export interface ZoneListProps {
  token: string;
  zones: AdminZone[];
  selectedZoneId: string | null;
  onSelect: (zoneId: string) => void;
  onEdit: (zone: AdminZone) => void;
  onNew: () => void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

const BADGE_BASE =
  'self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold';
const ACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-success-soft)] text-[color:var(--color-success)]`;
const INACTIVE_BADGE = `${BADGE_BASE} bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

/**
 * Texto de la confirmación de "Desactivar": dice lo que REALMENTE pasa
 * (`DELETE /admin/zones/:id` es una baja lógica — `active = false` — nunca
 * un borrado; `addresses.delivery_zone_id` tiene `ON DELETE RESTRICT`, así
 * que ni podría borrar la fila aunque quisiera). Nunca "eliminar" ni
 * "borrar": la zona deja de ofrecerse para pedidos nuevos, pero los pedidos
 * y direcciones que ya la tienen asignada no se tocan. Reactivar deshace
 * esto en cualquier momento — mismo patrón que `DEACTIVATE_EXPLANATION` de
 * `components/marketing/catalog-tab.tsx`, adaptado a zonas.
 */
const DEACTIVATE_EXPLANATION =
  'Deja de resolverse para pedidos nuevos a partir de ahora. Las direcciones que ya la tienen asignada siguen apuntándola, sin ningún cambio. Podés reactivarla cuando quieras.';

/**
 * Cierra el panel de confirmación de "Desactivar" recién cuando ESA
 * mutación resolvió sin error — nunca de forma sincrónica apenas se
 * dispara. Mismo patrón `wasPendingRef` que
 * `useCloseConfirmOnSettle` de `catalog-tab.tsx`.
 */
function useCloseConfirmOnSettle(
  zoneId: string | null,
  isPending: boolean,
  error: Error | null,
  confirmingId: string | null,
  setConfirmingId: (value: string | null) => void,
) {
  const wasPendingRef = useRef(false);
  useEffect(() => {
    if (wasPendingRef.current && !isPending && !error && confirmingId === zoneId) {
      setConfirmingId(null);
    }
    wasPendingRef.current = isPending;
  }, [zoneId, isPending, error, confirmingId, setConfirmingId]);
}

/**
 * Lista de zonas de entrega (Task 13): muestra costo, ETA y estado de cada
 * una, con baja lógica (desactivar, con confirmación de dos pasos EN LA
 * FILA — nunca `window.confirm`) y reactivación directa. `zones` llega por
 * prop (la pestaña que arma Local+Mapa+Lista la pide una sola vez con
 * `useZones`, Task 8, y se la pasa tanto a este componente como a
 * `ZoneMap`) — este componente solo posee las mutaciones de
 * activar/desactivar, que invalidan `ZONES_KEY` al terminar.
 *
 * Clickear una fila selecciona esa zona (`onSelect`, para que el host
 * resalte su polígono en el mapa — Task 12); el botón "Editar" es un
 * disparador aparte que entrega la zona completa (`onEdit`) para que el
 * host abra `ZoneEditor` (Task 14) con ella. Ninguno de los dos construye
 * el editor acá.
 */
export function ZoneList({ token, zones, selectedZoneId, onSelect, onEdit, onNew }: ZoneListProps) {
  const queryClient = useQueryClient();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  // Qué fila disparó la última mutación en vuelo — mismo "Finding 1" que
  // `catalog-tab.tsx`: con una sola instancia de cada mutación compartida
  // por toda la lista, hace falta este id para pintar el error/pending en
  // la fila correcta y nunca en otra.
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const invalidateZones = () => {
    void queryClient.invalidateQueries({ queryKey: ZONES_KEY });
  };

  const deactivateMutation = useMutation({
    mutationFn: (zoneId: string) => deactivateZone(token, zoneId),
    onSettled: invalidateZones,
  });

  const reactivateMutation = useMutation({
    mutationFn: (zoneId: string) => updateZone(token, zoneId, { active: true }),
    onSettled: invalidateZones,
  });

  useCloseConfirmOnSettle(
    activeRowId,
    deactivateMutation.isPending,
    deactivateMutation.error,
    confirmingId,
    setConfirmingId,
  );

  const isMutating = deactivateMutation.isPending || reactivateMutation.isPending;

  function openConfirm(zoneId: string) {
    setConfirmingId(zoneId);
  }

  function cancelConfirm() {
    setConfirmingId(null);
  }

  function deactivate(zoneId: string) {
    setActiveRowId(zoneId);
    deactivateMutation.mutate(zoneId);
  }

  function reactivate(zoneId: string) {
    setActiveRowId(zoneId);
    reactivateMutation.mutate(zoneId);
  }

  return (
    <section className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
          Zonas de entrega
        </h3>
        <button type="button" className={BUTTON_PRIMARY} onClick={onNew}>
          Nueva zona
        </button>
      </div>

      {zones.length === 0 && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
          Todavía no hay ninguna zona de entrega.
        </p>
      )}

      {zones.length > 0 && (
        <ul aria-label="Zonas de entrega" className="flex flex-col gap-2">
          {zones.map((zone) => {
            const isConfirming = confirmingId === zone.id;
            const isSelected = selectedZoneId === zone.id;
            // El error/pending solo se pinta en la fila que lo disparó (ver
            // comentario de `activeRowId` arriba).
            const rowError = activeRowId === zone.id ? (deactivateMutation.error ?? reactivateMutation.error) : null;

            return (
              <li
                key={zone.id}
                className={`flex flex-col gap-2 rounded-[var(--radius-md)] border p-3 ${
                  isSelected ? 'border-[color:var(--color-accent)]' : 'border-[color:var(--color-line)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelect(zone.id)}
                    aria-pressed={isSelected}
                    className="flex flex-1 flex-col items-start gap-1 text-left"
                  >
                    <span className="flex items-center gap-2">
                      <span className={zone.active ? ACTIVE_BADGE : INACTIVE_BADGE}>
                        {zone.active ? 'Activa' : 'Inactiva'}
                      </span>
                      <span className="text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]">
                        {zone.name}
                      </span>
                    </span>
                    <span className="flex items-center gap-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
                      <span>{formatMoneyFromCents(zone.deliveryFeeCents)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{`${zone.etaMinMinutes}–${zone.etaMaxMinutes} min`}</span>
                    </span>
                  </button>

                  <div className="flex shrink-0 gap-2">
                    {/* Nunca `disabled={isMutating}` acá: mismo precedente de
                        `catalog-tab.tsx` (líneas 369-378) — el botón que abre el
                        editor de OTRA entidad nunca se deshabilita mientras hay
                        una mutación en vuelo de desactivar/reactivar. Un admin
                        tiene que poder abrir el editor de una zona mientras otra
                        fila distinta se está desactivando/reactivando. */}
                    <button
                      type="button"
                      className={BUTTON_SECONDARY}
                      onClick={() => onEdit(zone)}
                    >
                      Editar
                    </button>

                    {!isConfirming && zone.active && (
                      <button
                        type="button"
                        className={BUTTON_DANGER}
                        disabled={isMutating}
                        onClick={() => openConfirm(zone.id)}
                      >
                        Desactivar
                      </button>
                    )}

                    {!isConfirming && !zone.active && (
                      <button
                        type="button"
                        className={BUTTON_DANGER}
                        disabled={isMutating}
                        onClick={() => reactivate(zone.id)}
                      >
                        Reactivar
                      </button>
                    )}
                  </div>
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
                        onClick={() => deactivate(zone.id)}
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={isMutating}
                        onClick={cancelConfirm}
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
