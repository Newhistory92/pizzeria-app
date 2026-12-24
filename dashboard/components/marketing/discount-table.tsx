'use client';

import type { KeyboardEvent } from 'react';
import { formatMoneyFromCents } from '../../lib/format/money';
import { usageLabel } from '../../lib/marketing/period';
import type { MarketingSummaryRow } from '../../lib/marketing/types';

interface DiscountTableProps {
  rows: MarketingSummaryRow[];
  onEdit: (row: MarketingSummaryRow) => void;
}

const BADGE_BASE =
  'self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold';

/**
 * Marca de qué es cada fila (decisión propia — el design doc dejaba abierto
 * cómo distinguir promo/cupón/premio visualmente). Se eligió una etiqueta
 * (badge) en la columna de nombre, con un color propio por tipo, en vez de
 * una columna aparte o un ícono: el texto en español ya identifica el tipo
 * sin depender solo del color, y reusa el patrón de "tag" de
 * `ingredient-table.tsx` (`BADGE_BASE` + color por estado) sin inventar una
 * columna nueva que no aporta información adicional.
 */
const KIND_CONFIG: Record<MarketingSummaryRow['kind'], { label: string; badgeClass: string }> = {
  promotion: {
    label: 'Promo',
    badgeClass: 'bg-[color:var(--color-info-soft)] text-[color:var(--color-info)]',
  },
  coupon: {
    label: 'Cupón',
    badgeClass: 'bg-[color:var(--color-accent-soft)] text-[color:var(--color-accent-text)]',
  },
  loyalty_reward: {
    label: 'Premio',
    badgeClass: 'bg-[color:var(--color-success-soft)] text-[color:var(--color-success)]',
  },
  // Etiqueta neutra: no es clickeable y no hay entidad detrás, así que no
  // comparte color con ninguno de los tres tipos editables de arriba.
  quote_honor: {
    label: 'Cotización respetada',
    badgeClass: 'bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-muted)]',
  },
};

const ACTIVE_BADGE: Record<'activo' | 'inactivo', string> = {
  activo: `${BADGE_BASE} bg-[color:var(--color-success-soft)] text-[color:var(--color-success)]`,
  inactivo: `${BADGE_BASE} bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`,
};

const TH_CLASS = 'px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]';
const TD_CLASS = 'px-3 py-2 text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]';

/**
 * Columna de "vida" (consumo de cupón): el concepto de límite de uso sólo
 * existe para cupones — toda otra fila la deja en blanco, nunca un guion ni
 * un cero inventado.
 */
function vidaDe(row: MarketingSummaryRow): string {
  if (row.kind !== 'coupon' || row.lifetimeUsed === null) {
    return '';
  }
  return usageLabel(row.lifetimeUsed, row.usageLimitTotal);
}

/**
 * Tabla de descuentos de la pestaña "Cómo van" del dashboard de marketing.
 * Presentacional pura: ni fetching ni mutaciones viven acá — sólo pinta
 * `MarketingSummaryRow[]` y delega el click de edición al padre.
 *
 * La fila `quote_honor` ("Cotización respetada") no tiene entidad propia
 * detrás (no hay nada que editar), así que es la única sin `onClick`, sin
 * `tabIndex` y sin manejo de teclado — se renderiza inerte a propósito.
 */
export function DiscountTable({ rows, onEdit }: DiscountTableProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>, row: MarketingSummaryRow) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onEdit(row);
    }
  }

  return (
    <table aria-label="Descuentos" className="w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-b-[color:var(--color-line-strong)]">
          <th scope="col" className={TH_CLASS}>
            Nombre
          </th>
          <th scope="col" className={TH_CLASS}>
            Estado
          </th>
          <th scope="col" className={TH_CLASS}>
            Plata resignada
          </th>
          <th scope="col" className={TH_CLASS}>
            Pedidos
          </th>
          <th scope="col" className={TH_CLASS}>
            Vida
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td
              colSpan={5}
              className="px-3 py-4 text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]"
            >
              No hay descuentos para mostrar.
            </td>
          </tr>
        ) : (
          rows.map((row) => {
            const kindConfig = KIND_CONFIG[row.kind];
            const clickeable = row.kind !== 'quote_honor';

            return (
              <tr
                key={row.sourceId ?? row.kind}
                {...(clickeable
                  ? {
                      tabIndex: 0,
                      onClick: () => onEdit(row),
                      onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => handleKeyDown(event, row),
                    }
                  : {})}
                className={`border-b border-b-[color:var(--color-line)] ${
                  clickeable ? 'cursor-pointer' : 'bg-[color:var(--color-card-overlay-soft)]'
                }`}
              >
                <td className={TD_CLASS}>
                  <div className="flex flex-col gap-1">
                    <span className={`${BADGE_BASE} ${kindConfig.badgeClass}`}>{kindConfig.label}</span>
                    {row.kind !== 'quote_honor' && (
                      <span className="text-[color:var(--color-text-primary)]">{row.name}</span>
                    )}
                  </div>
                </td>
                <td className={TD_CLASS}>
                  {row.active === null ? '' : (
                    <span className={ACTIVE_BADGE[row.active ? 'activo' : 'inactivo']}>
                      {row.active ? 'Activo' : 'Inactivo'}
                    </span>
                  )}
                </td>
                <td className={TD_CLASS}>{formatMoneyFromCents(row.resignedCents)}</td>
                <td className={TD_CLASS}>{row.orderCount}</td>
                <td className={TD_CLASS}>{vidaDe(row)}</td>
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );
}
