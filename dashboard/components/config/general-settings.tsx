'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { updateStoreSettings } from '../../lib/config/api';
import { STORE_SETTINGS_KEY, useStoreSettings } from '../../lib/config/use-config';
import type { StoreSettings } from '../../lib/config/types';
import { formatAmountForInput, parseAmountToCents } from '../../lib/format/money';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE, BUTTON_PRIMARY, TEXT_INPUT } from '../stock/movement-form';

interface GeneralSettingsProps {
  token: string;
}

/**
 * Configuración general del local: monto mínimo de pedido (editable) y, a
 * continuación, un bloque de solo lectura con `timezone`/
 * `reportDayCutoffHour`.
 *
 * **Por qué `timezone` y `reportDayCutoffHour` no tienen ningún control
 * para editarlos acá:** decisión del dueño registrada en el design doc de
 * este plan, previa al Task 1 — no es un olvido de esta tarea. Finanzas y
 * Marketing calculan sus reportes por "día comercial" usando exactamente
 * estos dos valores como frontera entre un día y el siguiente. Si se
 * pudieran cambiar desde acá, correrían la frontera de reportes YA
 * calculados hacia atrás en el tiempo, descuadrando comparaciones
 * históricas sin ningún aviso. Por eso este bloque solo los MUESTRA (para
 * que el admin sepa qué día comercial está vigente) y no ofrece ningún
 * `input`/`select`/botón para tocarlos.
 *
 * **Por qué el parseo del monto mínimo usa `parseAmountToCents`
 * (`lib/format/money.ts`) y no `parsePriceToCents`
 * (`lib/products/price.ts`):** `parsePriceToCents` rechaza `0` a propósito
 * — un producto no puede costar nada. Acá, en cambio, `0` es un valor
 * válido con significado propio ("sin mínimo": cualquier pedido se puede
 * hacer). Reusar o parametrizar `parsePriceToCents` para permitir `0` acá
 * arriesgaría aflojar sin querer esa validación en el editor de productos;
 * por eso `parseAmountToCents` es una función nueva y separada, en el mismo
 * archivo que `formatMoneyFromCents` (mismo dominio: formateo de plata
 * genérico, no atado a productos).
 */
export function GeneralSettings({ token }: GeneralSettingsProps) {
  const queryClient = useQueryClient();
  const settingsQuery = useStoreSettings(token);

  const [amountText, setAmountText] = useState<string | null>(null);
  const [savedAmountText, setSavedAmountText] = useState<string | null>(null);
  /** La respuesta de la que salió `savedAmountText`: si `data` es otra, hay que resincronizar. */
  const [loadedData, setLoadedData] = useState<StoreSettings | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: (minOrderAmountCents: number) =>
      updateStoreSettings(token, { minOrderAmountCents }),
    onSuccess: (settings) => {
      const text = formatAmountForInput(settings.minOrderAmountCents);
      setAmountText(text);
      setSavedAmountText(text);
      // La respuesta del PATCH ya es el valor vigente: va a la caché ahora,
      // sin esperar al refetch de abajo.
      queryClient.setQueryData(STORE_SETTINGS_KEY, settings);
      void queryClient.invalidateQueries({ queryKey: STORE_SETTINGS_KEY });
    },
  });

  const data = settingsQuery.data;

  // Mismo patrón "ajustar estado durante el render" que `HoursEditor`: el
  // borrador del input arranca en `null` y solo se inicializa una vez que
  // `useStoreSettings` (Task 8) resolvió con datos reales — así nunca se
  // puede mandar un PATCH basado en un valor que no vino del backend. Si
  // después llega un valor distinto (p. ej. al remontar con la caché vieja),
  // se adopta salvo que haya una edición sin guardar.
  let currentText = amountText;
  if (data && data !== loadedData) {
    const freshText = formatAmountForInput(data.minOrderAmountCents);
    if (amountText === savedAmountText) {
      currentText = freshText;
      setAmountText(freshText);
    }
    setSavedAmountText(freshText);
    setLoadedData(data);
  }
  // Como en `HoursEditor`: nada se edita ni se guarda sobre datos de caché
  // hasta que un fetch posterior al montaje resuelva bien
  // (`isFetchedAfterMount` también cuenta los fallidos, de ahí `isSuccess`).
  if (!confirmed && settingsQuery.isFetchedAfterMount && settingsQuery.isSuccess) {
    setConfirmed(true);
  }

  if (data === undefined) {
    return (
      <section className={`${SURFACE_RAISED} flex flex-col gap-3 rounded-[var(--radius-lg)] p-4`}>
        <h2 className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
          Configuración general
        </h2>
        {settingsQuery.isError ? (
          <>
            <p
              role="alert"
              className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]"
            >
              No se pudo cargar la configuración del local.
            </p>
            <button
              type="button"
              onClick={() => void settingsQuery.refetch()}
              className={`${BUTTON_BASE} self-start border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`}
            >
              Reintentar
            </button>
          </>
        ) : (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
            Cargando configuración…
          </p>
        )}
      </section>
    );
  }

  // Guard defensivo: si `data` está definido, el bloque de arriba ya
  // garantizó `currentText`. No debería pasar nunca.
  if (currentText === null) {
    return null;
  }

  const previewCents = parseAmountToCents(currentText);
  const showsNoMinimum = previewCents === 0;
  const hasUnsavedChanges = currentText !== savedAmountText;
  const isLocked = !confirmed || saveMutation.isPending;

  function handleSave() {
    if (!confirmed) {
      return;
    }
    const cents = parseAmountToCents(currentText ?? '');
    if (cents === null) {
      setParseError('Ingresá un monto válido, en pesos (ej. "1.250,00" o "0" para sin mínimo).');
      return;
    }
    setParseError(null);
    saveMutation.mutate(cents);
  }

  return (
    <section className={`${SURFACE_RAISED} flex flex-col gap-4 rounded-[var(--radius-lg)] p-4`}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
            Configuración general
          </h2>
          {hasUnsavedChanges && (
            <span className="text-[length:var(--font-size-xs)] font-semibold text-[color:var(--color-warning)]">
              Cambios sin guardar
            </span>
          )}
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            Monto mínimo de pedido
          </span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Monto mínimo de pedido"
            value={currentText}
            disabled={isLocked}
            onChange={(event) => {
              setAmountText(event.target.value);
              setParseError(null);
            }}
            className={`${TEXT_INPUT} w-auto`}
          />
          <span className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]">
            {showsNoMinimum
              ? 'Sin mínimo: se puede hacer cualquier pedido, sin importar el monto.'
              : 'En pesos argentinos, con coma para los centavos (ej. "1.250,00").'}
          </span>
        </label>

        {!confirmed &&
          (settingsQuery.isError && !settingsQuery.isFetching ? (
            <>
              <p
                role="alert"
                className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]"
              >
                No se pudo confirmar la configuración vigente. Hasta confirmarla no se puede editar ni guardar.
              </p>
              <button
                type="button"
                onClick={() => void settingsQuery.refetch()}
                className={`${BUTTON_BASE} self-start border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`}
              >
                Reintentar
              </button>
            </>
          ) : (
            <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
              Actualizando la configuración…
            </p>
          ))}

        {parseError && (
          <p
            role="alert"
            className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]"
          >
            {parseError}
          </p>
        )}

        {saveMutation.isError && (
          <p
            role="alert"
            className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]"
          >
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
      </div>

      <div className="flex flex-col gap-1 border-t border-[color:var(--border-glass)] pt-3">
        <h3 className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Día comercial
        </h3>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]">
          Zona horaria: {data.timezone}
        </p>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]">
          Hora de corte del día de reportes: {data.reportDayCutoffHour}
        </p>
        <p className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]">
          Estos dos valores no se pueden editar desde acá: Finanzas y Marketing arman sus reportes
          usando esta misma frontera de día comercial, y cambiarla correría retroactivamente el
          corte de reportes ya calculados.
        </p>
      </div>
    </section>
  );
}
