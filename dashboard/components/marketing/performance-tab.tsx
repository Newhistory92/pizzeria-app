'use client';

import { ComboTable } from './combo-table';
import { DiscountTable } from './discount-table';
import { formatMoneyFromCents } from '../../lib/format/money';
import type {
  MarketingSummary,
  MarketingSummaryComboRow,
  MarketingSummaryRow,
  PeriodChoice,
} from '../../lib/marketing/types';

interface PerformanceTabProps {
  summary: MarketingSummary;
  onEdit: (row: MarketingSummaryRow) => void;
  onEditCombo: (row: MarketingSummaryComboRow) => void;
}

const PERIOD_OPTIONS: Array<{ value: PeriodChoice; label: string }> = [
  { value: 'ayer', label: 'Ayer' },
  { value: 'semana', label: 'Semana' },
  { value: 'mes', label: 'Mes' },
];

const OPTION_BASE =
  'rounded-[var(--radius-sm)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold transition-colors';
const OPTION_ACTIVE = `${OPTION_BASE} bg-[color:var(--color-accent)] text-[color:var(--color-accent-text)]`;
const OPTION_INACTIVE = `${OPTION_BASE} bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-muted)]`;

const SECTION_LABEL_CLASS =
  'text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]';

/**
 * Selector de período "ayer / semana / mes". No hay una pantalla de
 * Finanzas existente en el frontend para copiar un control idéntico (el
 * design doc lo pide "idéntico al de Finanzas", pero esa pantalla nunca se
 * construyó acá) — se eligió un grupo de botones simple con `aria-pressed`
 * en cada uno, agrupados bajo `role="group"` con su propio
 * `aria-label`, en vez de un `<select>` o tabs con `role="tablist"`: con
 * solo tres opciones siempre visibles y ninguna noción de "contenido de
 * pestaña propio" (las dos secciones de abajo no cambian de identidad
 * según el período, solo de datos), un grupo de botones es el control más
 * simple que sigue siendo 100% operable por teclado y lector de pantalla.
 *
 * Finding 3 (revisión final del branch completo): este selector se
 * EXPORTA y se monta en `page.tsx` como hermano de `PerformanceTab`, nunca
 * adentro — `PerformanceTab` sólo se monta cuando `summaryQuery.data`
 * existe, así que si el selector viviera adentro (como antes), UNA sola
 * consulta de resumen fallida (con `retry: false`/`refetchOnWindowFocus:
 * false` en el `QueryClient`, ver `query-provider.tsx`) dejaba al admin
 * frente a un mensaje de error sin ningún botón para volver a elegir otro
 * período — ni para reintentar el mismo. Movido acá afuera, el selector
 * sigue montado y clickeable sin importar en qué estado esté la query.
 */
export function PeriodSelector({
  choice,
  onChoiceChange,
}: {
  choice: PeriodChoice;
  onChoiceChange: (choice: PeriodChoice) => void;
}) {
  return (
    <div role="group" aria-label="Período" className="flex gap-2">
      {PERIOD_OPTIONS.map((option) => {
        const active = option.value === choice;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChoiceChange(option.value)}
            className={active ? OPTION_ACTIVE : OPTION_INACTIVE}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Pestaña "Cómo van" del dashboard de marketing: arma lo ya construido
 * (`DiscountTable`, Task 9; `ComboTable`, Task 10) con el total de plata
 * resignada. 100% controlado por props — ni fetching ni estado de `choice`
 * propio viven acá, eso es de la página que la usa.
 *
 * El selector de período (`PeriodSelector`, exportado arriba) ya NO vive
 * acá adentro — ver su comentario grande sobre por qué (Finding 3). Este
 * componente sigue requiriendo `summary` completo porque sólo se monta
 * cuando la query de resumen ya resolvió con datos; `page.tsx` es quien
 * decide cuándo montarlo.
 */
export function PerformanceTab({ summary, onEdit, onEditCombo }: PerformanceTabProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-end gap-4">
        <div className="flex flex-col items-end gap-1">
          <span className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
            Plata resignada en el período
          </span>
          <span className="text-[length:var(--font-size-lg)] font-bold text-[color:var(--color-text-primary)]">
            {formatMoneyFromCents(summary.totalResignedCents)}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className={SECTION_LABEL_CLASS}>Promociones, cupones y premios</h3>
        <DiscountTable rows={summary.rows} onEdit={onEdit} />
      </div>

      <div className="flex flex-col gap-2">
        <h3 className={SECTION_LABEL_CLASS}>Combos</h3>
        <ComboTable combos={summary.combos} onEdit={onEditCombo} />
      </div>
    </div>
  );
}
