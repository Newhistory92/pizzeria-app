'use client';

import type { KeyboardEvent } from 'react';
import { formatMoneyFromCents } from '../../lib/format/money';
import type { MarketingSummaryComboRow } from '../../lib/marketing/types';

interface ComboTableProps {
  combos: MarketingSummaryComboRow[] | null;
  onEdit: (row: MarketingSummaryComboRow) => void;
}

const TH_CLASS = 'px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]';
const TD_CLASS = 'px-3 py-2 text-[length:var(--font-size-base)] font-medium text-[color:var(--color-text-primary)]';
const CAPTION_CLASS = 'text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]';

/**
 * Por qué esta tabla no tiene columna de "plata resignada" (a diferencia de
 * `DiscountTable`): un combo es un precio fijo, no un descuento — no existe
 * un concepto de "plata resignada" para reconstruir, así que la ausencia de
 * la columna es una decisión, no un olvido. Se dice en texto corrido para
 * que se lea como tal.
 */
const NO_RESIGNADA_EXPLANATION =
  'No lleva columna de plata resignada: un combo es un precio fijo, no un descuento — no hay una diferencia que reconstruir como con las promos, cupones o premios.';

/**
 * El contador exacto de combos vendidos se empezó a guardar recién ahora:
 * un período anterior a ese momento no tiene dato confiable, y mostrarlo
 * como tabla con ceros sería mentir diciendo que no se vendió ningún combo.
 */
const NO_DATA_MESSAGE =
  'No hay dato de combos para este período: el contador exacto recién empezó a guardarse.';

/**
 * Sección de combos de la pestaña "Cómo van" del dashboard de marketing.
 * Presentacional pura: ni fetching ni mutaciones viven acá, sólo pinta
 * `MarketingSummaryComboRow[] | null` y delega el click de edición al
 * padre.
 *
 * `combos === null` significa "sin dato confiable para este período" (ver
 * `MarketingSummaryService`, Task 4) y nunca se interpreta como cero — por
 * eso ese caso no pinta la tabla, sólo el mensaje de arriba. Un array vacío
 * es un caso legítimo distinto: sí hay dato, y es que no se vendió ningún
 * combo — ahí sí se pinta la tabla, con su fila de estado vacío (mismo
 * patrón que `DiscountTable`).
 *
 * Finding 5 (revisión final del branch completo): `onEdit` se había
 * perdido durante la Task 10 — a diferencia de `DiscountTable`, ninguna
 * fila de esta tabla era clickeable, así que "Cómo van" nunca podía abrir
 * el editor de un combo tocando su fila (el design doc lo pide para las
 * cuatro entidades, sin excepción). Mismo patrón de click/teclado que
 * `DiscountTable` — `tabIndex`, `onClick`, `onKeyDown` con Enter/Espacio —
 * acá SIN la excepción de `quote_honor` de esa tabla: todas las filas de
 * ésta tienen un combo real detrás, así que todas son clickeables.
 */
export function ComboTable({ combos, onEdit }: ComboTableProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>, row: MarketingSummaryComboRow) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onEdit(row);
    }
  }

  if (combos === null) {
    return (
      <div className="flex flex-col gap-2">
        <p className={CAPTION_CLASS}>{NO_DATA_MESSAGE}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className={CAPTION_CLASS}>{NO_RESIGNADA_EXPLANATION}</p>
      <table aria-label="Combos" className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-b-[color:var(--color-line-strong)]">
            <th scope="col" className={TH_CLASS}>
              Nombre
            </th>
            <th scope="col" className={TH_CLASS}>
              Cantidad vendida
            </th>
            <th scope="col" className={TH_CLASS}>
              Facturación
            </th>
          </tr>
        </thead>
        <tbody>
          {combos.length === 0 ? (
            <tr>
              <td
                colSpan={3}
                className="px-3 py-4 text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]"
              >
                No hay combos para mostrar.
              </td>
            </tr>
          ) : (
            combos.map((row) => (
              <tr
                key={row.comboId}
                tabIndex={0}
                onClick={() => onEdit(row)}
                onKeyDown={(event) => handleKeyDown(event, row)}
                className="cursor-pointer border-b border-b-[color:var(--color-line)]"
              >
                <td className={TD_CLASS}>{row.name}</td>
                <td className={TD_CLASS}>{row.unitsSold}</td>
                <td className={TD_CLASS}>{formatMoneyFromCents(row.revenueCents)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
