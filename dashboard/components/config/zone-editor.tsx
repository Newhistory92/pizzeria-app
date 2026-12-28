'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createZone, updateZone } from '../../lib/config/api';
import { ZONES_KEY } from '../../lib/config/use-config';
import type { AdminZone, CreateZoneInput, LatLng, UpdateZoneInput } from '../../lib/config/types';
import { pathToWkt, validateZoneShape, wktToPath } from '../../lib/config/polygon';
import { formatAmountForInput, parseAmountToCents } from '../../lib/format/money';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';
import { ZoneMap } from './zone-map';

export interface ZoneEditorProps {
  token: string;
  /** `null` = alta. */
  zone: AdminZone | null;
  apiKey: string | undefined;
  onClose: () => void;
}

const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;

interface FormState {
  name: string;
  /** Texto crudo del costo de envío, en pesos (`lib/format/money.ts`: acepta "0", a diferencia de `lib/products/price.ts`). */
  feeText: string;
  etaMinText: string;
  etaMaxText: string;
}

/** Clave estable para un alta, análoga al `NEW_KEY` de los editores de Marketing. */
const NEW_KEY = '__new__';

/** El editor no dibuja las demás zonas. Constante de módulo para no pasarle a `ZoneMap` un array nuevo en cada render. */
const NO_ZONES: AdminZone[] = [];

/**
 * Mismo texto exacto que muestra `ZoneMap` sin API key/script fallido —
 * nunca se reemplaza por una caja de texto para pegar el WKT a mano. Acá se
 * usa sólo para explicar, en el botón "Guardar" de un alta, por qué no se
 * puede crear la zona todavía.
 */
const NEW_ZONE_NEEDS_MAP_MESSAGE =
  'Para crear una zona hace falta el mapa: sin él no se puede dibujar su forma. Probá de nuevo cuando el mapa esté disponible.';

function emptyForm(): FormState {
  return { name: '', feeText: '', etaMinText: '', etaMaxText: '' };
}

function formFromZone(zone: AdminZone): FormState {
  return {
    name: zone.name,
    feeText: formatAmountForInput(zone.deliveryFeeCents),
    etaMinText: String(zone.etaMinMinutes),
    etaMaxText: String(zone.etaMaxMinutes),
  };
}

/** Camino inicial del mapa: la forma ya guardada al editar, vacío en un alta. */
function pathFromZone(zone: AdminZone | null): LatLng[] {
  if (!zone) {
    return [];
  }
  try {
    return wktToPath(zone.polygon);
  } catch {
    // Un WKT guardado que no parsea no debería pasar (el backend lo valida
    // antes de guardar) — se degrada a "sin puntos todavía" en vez de
    // romper el editor entero.
    return [];
  }
}

/** Entero de minutos, `>= 0` — mismas reglas que `assertEtaMinutes` del backend (`zones-admin.controller.ts`). */
function parseEtaMinutes(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  return Number(trimmed);
}

/**
 * Editor de alta/edición de una zona de entrega (Task 14): nombre, costo de
 * envío, ETA y la forma del polígono, dibujada con `ZoneMap` (Task 12).
 *
 * **`pathTouched` (mismo patrón que `itemsTouched` de
 * `components/marketing/combo-editor.tsx`):** `PATCH /admin/zones/:id`
 * sólo re-valida y re-guarda `polygon` cuando la clave está presente en el
 * body (`zones-admin.controller.ts`: `body.polygon !== undefined`). Si el
 * admin no tocó la forma en esta sesión de edición, la clave se omite por
 * completo — nunca se reenvía el WKT actual. Arranca en `false` en cada
 * carga (alta o edición de OTRA zona) y se prende sólo cuando `ZoneMap`
 * emite un `onDraftPathChange`, que sólo ocurre ante un cambio hecho por el
 * admin — cargar la forma guardada no lo emite. En ALTA no importa: `polygon` siempre
 * es obligatorio y siempre viaja, sin importar este flag.
 *
 * **Por qué este componente nunca lee ni manda `active`:** la activación y
 * baja lógica de una zona son del resorte exclusivo de `ZoneList` (Task 13,
 * `DELETE`/`PATCH { active }` ahí mismo) — este editor no tiene ningún
 * control para tocarlo. `zone.active`, tal como llega por prop, es apenas
 * una foto del momento en que se apretó "Editar" en la lista: una fila
 * puede desactivarse/reactivarse mientras este editor sigue abierto (Task
 * 13, hallazgo de la re-revisión). Como este editor NUNCA reenvía `active`
 * en ningún `CreateZoneInput`/`UpdateZoneInput`, esa foto vieja no puede
 * pisar en silencio un cambio concurrente hecho desde la lista — la validez
 * de la foto nunca llega a importar.
 *
 * **Validación local antes de pegarle al backend:** `validateZoneShape`
 * (Task 7) corre en `handleSave`, antes de armar cualquier request, sobre
 * el camino actual — un polígono inválido (menos de 3 puntos, o
 * autointersectado) nunca llega a mandarse. El 400 que el backend puede
 * devolver igual (`assertValidPolygon`, ej. una autointersección sutil que
 * `isSelfIntersecting` no haya detectado con la misma tolerancia que
 * PostGIS) se muestra tal cual, junto al mapa.
 *
 * **Sin mapa (`apiKey` indefinido, o degradación de `ZoneMap`):** nombre,
 * costo y ETA se siguen pudiendo editar y guardar siempre — lo único que no
 * existe es cualquier control de dibujo (ver diseño en `zone-map.tsx`: la
 * degradación nunca ofrece una caja de texto para pegar el WKT a mano). En
 * ALTA, en cambio, el polígono es obligatorio: sin mapa no hay forma de
 * armarlo, así que "Guardar" queda deshabilitado con una explicación en vez
 * de dejar crear una zona sin forma.
 */
export function ZoneEditor({ token, zone, apiKey, onClose }: ZoneEditorProps) {
  const queryClient = useQueryClient();

  const loadKey = zone?.id ?? NEW_KEY;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => (zone ? formFromZone(zone) : emptyForm()));
  const [path, setPath] = useState<LatLng[]>(() => pathFromZone(zone));
  const [pathTouched, setPathTouched] = useState(false);
  const [mapUnavailable, setMapUnavailable] = useState(apiKey === undefined);

  const [nameError, setNameError] = useState<string | null>(null);
  const [feeError, setFeeError] = useState<string | null>(null);
  const [etaError, setEtaError] = useState<string | null>(null);
  const [shapeError, setShapeError] = useState<string | null>(null);

  // Patrón "ajustar estado durante el render" (mismo que `ComboEditor`/
  // `PromotionEditor`): al pasar de alta a edición (u otra zona) el form se
  // reinicia una sola vez, y `pathTouched` vuelve a `false`.
  if (loadedKey !== loadKey) {
    setLoadedKey(loadKey);
    setForm(zone ? formFromZone(zone) : emptyForm());
    setPath(pathFromZone(zone));
    setPathTouched(false);
    setNameError(null);
    setFeeError(null);
    setEtaError(null);
    setShapeError(null);
  }

  const invalidateZones = () => {
    void queryClient.invalidateQueries({ queryKey: ZONES_KEY });
  };

  const createMutation = useMutation({
    mutationFn: (input: CreateZoneInput) => createZone(token, input),
    onSuccess: () => {
      invalidateZones();
      onClose();
    },
  });

  const updateMutation = useMutation({
    mutationFn: (input: UpdateZoneInput) => updateZone(token, (zone as AdminZone).id, input),
    onSuccess: () => {
      invalidateZones();
      onClose();
    },
  });

  const isEdit = zone !== null;
  const isBusy = createMutation.isPending || updateMutation.isPending;
  const mutationError = createMutation.error ?? updateMutation.error;
  const saveError = mutationError instanceof Error ? mutationError.message : null;

  // En alta, sin mapa no hay forma de dibujar el polígono obligatorio — se
  // bloquea "Guardar" en vez de dejar crear una zona sin forma. En edición
  // nunca bloquea: el polígono ya guardado sigue siendo válido mientras no
  // se toque.
  const blockedByMissingMap = zone === null && mapUnavailable;

  function handleDraftPathChange(newPath: LatLng[]) {
    setPath(newPath);
    setPathTouched(true);
    setShapeError(null);
  }

  function handleSave() {
    if (blockedByMissingMap) {
      return;
    }

    const trimmedName = form.name.trim();
    const nameInvalid = trimmedName === '';
    setNameError(nameInvalid ? 'El nombre es obligatorio.' : null);

    const feeCents = parseAmountToCents(form.feeText);
    const feeInvalid = feeCents === null;
    setFeeError(feeInvalid ? 'El costo de envío tiene que ser un monto válido (ej. "800,00").' : null);

    const etaMin = parseEtaMinutes(form.etaMinText);
    const etaMax = parseEtaMinutes(form.etaMaxText);
    const etaFormatInvalid = etaMin === null || etaMax === null;
    const etaOrderInvalid = !etaFormatInvalid && (etaMin as number) > (etaMax as number);
    setEtaError(
      etaFormatInvalid
        ? 'El tiempo estimado tiene que ser un entero de minutos (0 o más).'
        : etaOrderInvalid
          ? 'El tiempo estimado mínimo no puede ser mayor que el máximo.'
          : null,
    );

    // `polygon` siempre viaja en alta; en edición, sólo si el admin de
    // verdad redibujó la forma en esta sesión (`pathTouched`) — ver el
    // comentario grande de la función.
    const shapeRequired = zone === null || pathTouched;
    let shapeMessage: string | null = null;
    if (shapeRequired) {
      shapeMessage = validateZoneShape(path);
    }
    setShapeError(shapeMessage);

    if (nameInvalid || feeInvalid || etaFormatInvalid || etaOrderInvalid || shapeMessage !== null) {
      return;
    }

    if (zone === null) {
      const input: CreateZoneInput = {
        name: trimmedName,
        polygon: pathToWkt(path),
        deliveryFeeCents: feeCents as number,
        etaMinMinutes: etaMin as number,
        etaMaxMinutes: etaMax as number,
      };
      createMutation.mutate(input);
    } else {
      const input: UpdateZoneInput = {
        name: trimmedName,
        deliveryFeeCents: feeCents as number,
        etaMinMinutes: etaMin as number,
        etaMaxMinutes: etaMax as number,
        ...(pathTouched ? { polygon: pathToWkt(path) } : {}),
      };
      updateMutation.mutate(input);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? 'Editar zona' : 'Nueva zona'}
        className={`flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {isEdit ? 'Editar zona' : 'Nueva zona'}
          </span>
          <button
            type="button"
            onClick={onClose}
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
                Costo de envío
              </span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="Costo de envío"
                value={form.feeText}
                disabled={isBusy}
                onChange={(event) => setForm((prev) => ({ ...prev, feeText: event.target.value }))}
                className={TEXT_INPUT}
              />
              {feeError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {feeError}
                </span>
              )}
            </label>

            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Tiempo estimado mínimo (min)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Tiempo estimado mínimo"
                  value={form.etaMinText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, etaMinText: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  Tiempo estimado máximo (min)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Tiempo estimado máximo"
                  value={form.etaMaxText}
                  disabled={isBusy}
                  onChange={(event) => setForm((prev) => ({ ...prev, etaMaxText: event.target.value }))}
                  className={TEXT_INPUT}
                />
              </label>
            </div>
            {etaError && (
              <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                {etaError}
              </span>
            )}

            <div className="flex flex-col gap-2">
              <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                Forma de la zona
              </span>
              {/* `key`: pasar a otra zona monta un mapa nuevo, que carga y
                  encuadra la forma de ESA zona como si recién se abriera. */}
              <ZoneMap
                key={loadKey}
                apiKey={apiKey}
                zones={NO_ZONES}
                draftPath={path}
                onDraftPathChange={handleDraftPathChange}
                onUnavailable={() => setMapUnavailable(true)}
              />
              {shapeError && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {shapeError}
                </span>
              )}
              {blockedByMissingMap && (
                <span role="alert" className="text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-danger)]">
                  {NEW_ZONE_NEEDS_MAP_MESSAGE}
                </span>
              )}
              {saveError && (
                <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
                  {saveError}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[color:var(--color-line)] px-4 py-3">
          <button type="button" className={BUTTON_SECONDARY} disabled={isBusy} onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className={BUTTON_PRIMARY}
            disabled={isBusy || blockedByMissingMap}
            onClick={handleSave}
          >
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
