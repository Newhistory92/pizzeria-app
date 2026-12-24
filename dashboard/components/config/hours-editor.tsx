'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { replaceBusinessHours } from '../../lib/config/api';
import { BUSINESS_HOURS_KEY, STORE_STATUS_KEY, useBusinessHours } from '../../lib/config/use-config';
import type { BusinessHoursEntry, BusinessHoursInput } from '../../lib/config/types';
import {
  WEEK_DAYS,
  crossesMidnight,
  draftFromEntries,
  hoursInputFromDraft,
  nextDayLabel,
  validateHoursDraft,
  type HoursRowDraft,
} from '../../lib/config/hours';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';
import { useState } from 'react';

interface HoursEditorProps {
  token: string;
}

/**
 * Lleva el borrador a un horario recién leído: cada día que el admin no tocó
 * (igual a `base`, lo último que se cargó) toma el valor nuevo, y los que
 * tocó conservan su edición. Sin ediciones, es el horario nuevo tal cual.
 */
function rebaseDraft(
  draft: HoursRowDraft[],
  base: HoursRowDraft[],
  fresh: HoursRowDraft[],
): HoursRowDraft[] {
  // Los tres arrays salen de `draftFromEntries`: siete filas en el mismo orden.
  return fresh.map((freshRow, index) =>
    JSON.stringify(draft[index]) === JSON.stringify(base[index]) ? freshRow : draft[index],
  );
}

/**
 * Editor del horario de atención semanal.
 *
 * **Review Focus 1 del plan (la propiedad de seguridad de UX más
 * importante de todo el plan):** `PUT /admin/business-hours` REEMPLAZA la
 * tabla entera — borra todas las filas e inserta las que se le mandan, sin
 * update parcial. Si este editor dejara apretar "Guardar" mientras todavía
 * no sabe cuál es el horario vigente (la consulta sigue cargando, o
 * terminó en error), podría mandar un PUT que borre silenciosamente días
 * que nunca llegó a mostrar, sin forma de recuperarlos salvo cargar de
 * nuevo cada día a mano.
 *
 * Por eso el borrador local arranca en `null` y SOLO se inicializa con
 * `draftFromEntries(data)` (Task 6) cuando `useBusinessHours` (Task 8)
 * resolvió con datos. Mientras `data` sea `undefined` — cargando o en
 * error, exactamente lo mismo que distingue `ProductEditor` en
 * `product-editor.tsx` — no se renderiza ningún formulario: ni botón
 * "Guardar" ni inputs editables existen en el DOM. No alcanza con
 * deshabilitar el botón: acá directamente no existe, así que no hay forma
 * de clickearlo ni de enviarlo por teclado.
 *
 * **Caché vieja al remontar:** cambiar de pestaña desmonta este editor, y al
 * volver `data` arranca con lo que haya en la caché, que puede ser viejo.
 * Ese horario se muestra, pero inputs y "Guardar" quedan deshabilitados
 * hasta que un fetch posterior al montaje resuelva BIEN (`confirmed`). Y
 * cada vez que llega un horario distinto, el borrador se rearma sobre él
 * (`rebaseDraft`), para que el PUT nunca revierta días que el admin no tocó.
 */
export function HoursEditor({ token }: HoursEditorProps) {
  const queryClient = useQueryClient();
  const hoursQuery = useBusinessHours(token);

  const [draft, setDraft] = useState<HoursRowDraft[] | null>(null);
  const [savedDraft, setSavedDraft] = useState<HoursRowDraft[] | null>(null);
  /** La respuesta de la que salió `savedDraft`: si `data` es otra, hay que rearmar. */
  const [loadedData, setLoadedData] = useState<BusinessHoursEntry[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const saveMutation = useMutation({
    mutationFn: (hours: BusinessHoursInput[]) => replaceBusinessHours(token, hours),
    onSuccess: (entries) => {
      const saved = draftFromEntries(entries);
      setDraft(saved);
      setSavedDraft(saved);
      // La respuesta del PUT ya es el horario vigente: va a la caché ahora,
      // sin esperar al refetch de abajo.
      queryClient.setQueryData(BUSINESS_HOURS_KEY, entries);
      // El guardado exitoso reemplazó la tabla entera: tanto el horario
      // vigente como la tarjeta "Estado ahora" (Task 9, misma
      // `STORE_STATUS_KEY` que `kitchen-header.tsx`) dependen de estas
      // filas — el plan pide explícitamente refrescar las dos.
      void queryClient.invalidateQueries({ queryKey: BUSINESS_HOURS_KEY });
      void queryClient.invalidateQueries({ queryKey: STORE_STATUS_KEY });
    },
  });

  const data = hoursQuery.data;

  // Patrón "ajustar estado durante el render" (mismo que `MovementForm`):
  // cada vez que la consulta trae datos distintos de los ya cargados se
  // arma (o rearma) el borrador. `currentDraft` se usa para el resto de este render
  // en vez de `draft` porque, si el `setDraft` de acá dispara, React
  // descarta este render y repite con el estado ya actualizado — pero
  // calcularlo también acá evita depender de ese segundo pase.
  let currentDraft = draft;
  if (data && data !== loadedData) {
    const fresh = draftFromEntries(data);
    currentDraft = draft && savedDraft ? rebaseDraft(draft, savedDraft, fresh) : fresh;
    setDraft(currentDraft);
    setSavedDraft(fresh);
    setLoadedData(data);
  }
  // `isFetchedAfterMount` también cuenta fetches fallidos — de ahí el
  // `isSuccess`. Una vez confirmado no se vuelve atrás.
  if (!confirmed && hoursQuery.isFetchedAfterMount && hoursQuery.isSuccess) {
    setConfirmed(true);
  }

  if (data === undefined) {
    return (
      <section className={`${SURFACE_RAISED} flex flex-col gap-3 rounded-[var(--radius-lg)] p-4`}>
        <h2 className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
          Horario de atención
        </h2>
        {hoursQuery.isError ? (
          <>
            <p role="alert" className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]">
              No se pudo cargar el horario de atención.
            </p>
            <button
              type="button"
              onClick={() => void hoursQuery.refetch()}
              className={`${BUTTON_BASE} self-start border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`}
            >
              Reintentar
            </button>
          </>
        ) : (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
            Cargando horario…
          </p>
        )}
      </section>
    );
  }

  // Esto no debería pasar: si `data` está definido, el bloque de arriba ya
  // garantizó `currentDraft`. Guard defensivo para que TypeScript no se
  // queje y para no reventar en el caso borde de que falte.
  if (!currentDraft) {
    return null;
  }

  const rows = currentDraft;
  const errors = validateHoursDraft(rows);
  const hasUnsavedChanges = JSON.stringify(rows) !== JSON.stringify(savedDraft);
  const isLocked = !confirmed || saveMutation.isPending;

  function updateRow(dayOfWeek: number, patch: Partial<HoursRowDraft>) {
    setDraft((prev) =>
      prev ? prev.map((row) => (row.dayOfWeek === dayOfWeek ? { ...row, ...patch } : row)) : prev,
    );
  }

  function handleSave() {
    if (!confirmed || Object.keys(errors).length > 0) {
      return;
    }
    saveMutation.mutate(hoursInputFromDraft(rows));
  }

  return (
    <section className={`${SURFACE_RAISED} flex flex-col gap-3 rounded-[var(--radius-lg)] p-4`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
          Horario de atención
        </h2>
        {hasUnsavedChanges && (
          <span className="text-[length:var(--font-size-xs)] font-semibold text-[color:var(--color-warning)]">
            Cambios sin guardar
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {WEEK_DAYS.map((day) => {
          const row = rows.find((candidate) => candidate.dayOfWeek === day.dayOfWeek);
          if (!row) {
            return null;
          }
          const rowError = errors[day.dayOfWeek];
          const showsMidnightLabel =
            row.open &&
            !rowError &&
            row.openTime !== '' &&
            row.closeTime !== '' &&
            crossesMidnight(row.openTime, row.closeTime);

          return (
            <div
              key={day.dayOfWeek}
              className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-glass)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold capitalize text-[color:var(--color-text-primary)]">
                  {day.label}
                </span>
                <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
                  <input
                    type="checkbox"
                    aria-label={`${day.label}: abierto`}
                    checked={row.open}
                    disabled={isLocked}
                    onChange={(event) => updateRow(day.dayOfWeek, { open: event.target.checked })}
                  />
                  Abierto
                </label>
              </div>

              {row.open ? (
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]">
                    Apertura
                    <input
                      type="time"
                      aria-label={`${day.label}: hora de apertura`}
                      value={row.openTime}
                      disabled={isLocked}
                      onChange={(event) => updateRow(day.dayOfWeek, { openTime: event.target.value })}
                      className={`${TEXT_INPUT} w-auto`}
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]">
                    Cierre
                    <input
                      type="time"
                      aria-label={`${day.label}: hora de cierre`}
                      value={row.closeTime}
                      disabled={isLocked}
                      onChange={(event) => updateRow(day.dayOfWeek, { closeTime: event.target.value })}
                      className={`${TEXT_INPUT} w-auto`}
                    />
                  </label>
                  {showsMidnightLabel && (
                    <span className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]">
                      {`Cierra a las ${row.closeTime} del día siguiente (${nextDayLabel(day.dayOfWeek)})`}
                    </span>
                  )}
                  {rowError && (
                    <span
                      role="alert"
                      className="text-[length:var(--font-size-xs)] font-semibold text-[color:var(--color-danger)]"
                    >
                      {rowError}
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
                  Cerrado
                </span>
              )}
            </div>
          );
        })}
      </div>

      {!confirmed &&
        (hoursQuery.isError && !hoursQuery.isFetching ? (
          <>
            <p role="alert" className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]">
              No se pudo confirmar el horario vigente. Hasta confirmarlo no se puede editar ni guardar.
            </p>
            <button
              type="button"
              onClick={() => void hoursQuery.refetch()}
              className={`${BUTTON_BASE} self-start border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`}
            >
              Reintentar
            </button>
          </>
        ) : (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
            Actualizando el horario…
          </p>
        ))}

      {saveMutation.isError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]">
          {(saveMutation.error as Error).message}
        </p>
      )}

      <button
        type="button"
        disabled={isLocked}
        onClick={handleSave}
        className={`${BUTTON_PRIMARY} self-start`}
      >
        Guardar
      </button>
    </section>
  );
}
