'use client';

import type { ReactNode } from 'react';
import type { DiscountByCause, ExpenseByCategory, FinanceReport } from '../../lib/finance/types';
import { formatMoneyFromCents } from '../../lib/format/money';
import { SURFACE_GLASS_CARD } from '../../lib/ui/surface';

interface DetailTabProps {
  report: FinanceReport;
}

const NEGATIVE_CLASS = 'text-[color:var(--color-danger)]';
const MUTED_CLASS = 'text-[color:var(--color-text-muted)]';

/** Primera letra en mayúscula — no existe todavía un catálogo de etiquetas por categoría en el dashboard. */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface LineProps {
  label: string;
  valueText: string;
  /** Línea de sub-detalle (subtotal/envíos/descuentos) — más chica, indentada. */
  sub?: boolean;
  /** Fila totalizadora (Margen) — separada por un borde superior, texto más grande. */
  total?: boolean;
  /** Monto negativo dentro del armado del margen (resta). */
  negative?: boolean;
  /** Aviso inline junto al label — nunca al pie de la página (comisión/insumos sin dato). */
  flag?: string;
  /** Tag "informativo" — Reembolsos/Compras, fuera del margen. */
  info?: boolean;
  noBorder?: boolean;
}

function Line({ label, valueText, sub, total, negative, flag, info, noBorder }: LineProps) {
  const borderClass = noBorder ? '' : 'border-b border-[color:var(--border-glass)]';
  const rowClass = total
    ? `mt-1 flex items-center gap-2 border-t border-[color:var(--border-glass)] pt-2`
    : `flex items-center gap-2 py-1.5 ${borderClass}`;

  const labelClass = sub
    ? `pl-3 text-[length:var(--font-size-xs)] font-medium ${MUTED_CLASS}`
    : total
      ? 'text-[length:var(--font-size-sm)] font-bold text-[color:var(--color-text-primary)]'
      : `text-[length:var(--font-size-sm)] font-semibold ${info ? MUTED_CLASS : 'text-[color:var(--color-text-primary)]'}`;

  const valueClass = sub
    ? `ml-auto text-[length:var(--font-size-xs)] font-semibold ${MUTED_CLASS}`
    : total
      ? // Review Focus: un margen negativo es una pérdida, no una ganancia —
        // el mismo cuidado que `SummaryTab` (Task 10) ya tiene con el mismo
        // campo `report.margenCents` (`summary-tab.tsx`, `marginIsNegative`).
        `ml-auto text-[length:var(--font-size-lg)] font-bold ${negative ? NEGATIVE_CLASS : 'text-[color:var(--color-success)]'}`
      : `ml-auto text-[length:var(--font-size-sm)] font-bold ${negative ? NEGATIVE_CLASS : 'text-[color:var(--color-text-primary)]'}`;

  return (
    <div className={rowClass}>
      <span className={labelClass}>{label}</span>
      {flag && (
        <span className="rounded-[var(--radius-sm)] bg-[color:var(--color-warning-soft)] px-1.5 py-0.5 text-[length:var(--font-size-xs)] font-bold text-[color:var(--color-warning)]">
          {flag}
        </span>
      )}
      {info && (
        <span className="rounded-[var(--radius-sm)] bg-[color:var(--color-info-soft)] px-1.5 py-0.5 text-[length:var(--font-size-xs)] font-bold text-[color:var(--color-info)]">
          informativo
        </span>
      )}
      <span className={valueClass}>{valueText}</span>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={`rounded-[var(--radius-lg)] p-4 ${SURFACE_GLASS_CARD}`}>
      <div className="mb-2 text-[length:var(--font-size-sm)] font-bold text-[color:var(--color-text-primary)]">
        {title}
      </div>
      {children}
    </div>
  );
}

/** "2 pagos sin dato" / "1 pago sin dato" — ausente por completo cuando count === 0. */
function comisionFlag(count: number): string | undefined {
  if (count === 0) return undefined;
  const word = count === 1 ? 'pago' : 'pagos';
  return `${count} ${word} sin dato`;
}

/** "1 pedido sin consumo" / "3 pedidos sin consumo" — ausente por completo cuando count === 0. */
function insumosFlag(count: number): string | undefined {
  if (count === 0) return undefined;
  const word = count === 1 ? 'pedido' : 'pedidos';
  return `${count} ${word} sin consumo`;
}

/**
 * "1 movimiento sin costo" / "3 movimientos sin costo" — ausente por
 * completo cuando count === 0. Deliberadamente "movimientos", no "pedidos":
 * `report.costoInsumosSinDato` cuenta cualquier movimiento sin costo
 * cargado (pedidos, pero también mermas y compras), a diferencia de
 * `pedidosSinConsumo` arriba, que sólo cuenta pedidos.
 */
function costoSinDatoFlag(count: number): string | undefined {
  if (count === 0) return undefined;
  const word = count === 1 ? 'movimiento' : 'movimientos';
  return `${count} ${word} sin costo`;
}

/**
 * Combina `insumosFlag` y `costoSinDatoFlag` en un único aviso junto a la
 * línea de "Costo de insumos" — un insumo sin costo infla el margen en
 * silencio si este aviso no aparece en ningún lado de la pantalla (Important
 * finding 2 del revisor). Si los dos aplican a la vez, aparecen ambos,
 * separados por " · ".
 */
function costoInsumosFlag(pedidosSinConsumo: number, costoInsumosSinDato: number): string | undefined {
  const partes = [insumosFlag(pedidosSinConsumo), costoSinDatoFlag(costoInsumosSinDato)].filter(
    (parte): parte is string => parte !== undefined,
  );
  return partes.length > 0 ? partes.join(' · ') : undefined;
}

function ExpenseCategoryPanel({ items }: { items: ExpenseByCategory[] }) {
  if (items.length === 0) {
    return (
      <Panel title="Gastos por categoría">
        <p className={`text-[length:var(--font-size-sm)] ${MUTED_CLASS}`}>
          No hay gastos cargados en este período.
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Gastos por categoría">
      {items.map((item, index) => (
        <Line
          key={item.category}
          label={capitalize(item.category)}
          valueText={formatMoneyFromCents(item.amountCents)}
          noBorder={index === items.length - 1}
        />
      ))}
    </Panel>
  );
}

function DiscountCausePanel({ items }: { items: DiscountByCause[] }) {
  if (items.length === 0) {
    return (
      <Panel title="Descuentos por causa">
        <p className={`text-[length:var(--font-size-sm)] ${MUTED_CLASS}`}>
          No hay descuentos aplicados en este período.
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Descuentos por causa">
      {items.map((item, index) => (
        <Line
          key={`${item.origin}-${index}`}
          label={item.labelSnapshot}
          valueText={formatMoneyFromCents(item.amountCents)}
          noBorder={index === items.length - 1}
        />
      ))}
    </Panel>
  );
}

/**
 * Pestaña "Detalle" de `/finanzas` (Task 12): el armado del margen línea por
 * línea, gastos por categoría y descuentos por causa. No arma la barra de
 * pestañas, el selector de período ni el CTA global de "cargar gasto" — eso
 * vive en la tarea de ensamblado de la página (Task 14).
 */
export function DetailTab({ report }: DetailTabProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.25fr_1fr]">
        <Panel title="Cómo se arma el margen">
          <Line label="Ventas" valueText={formatMoneyFromCents(report.ventas.totalCents)} />
          <Line
            label="Subtotal productos"
            valueText={formatMoneyFromCents(report.ventas.subtotalCents)}
            sub
          />
          <Line
            label="Envíos cobrados"
            valueText={formatMoneyFromCents(report.ventas.deliveryFeeCents)}
            sub
          />
          <Line
            label="Descuentos aplicados"
            valueText={`−${formatMoneyFromCents(report.ventas.discountTotalCents)}`}
            sub
          />
          <Line
            label="Comisión Mercado Pago"
            valueText={`−${formatMoneyFromCents(report.comisionCents)}`}
            negative
            flag={comisionFlag(report.comisionSinDato)}
          />
          <Line
            label="Costo de insumos"
            valueText={`−${formatMoneyFromCents(report.costoInsumosCents)}`}
            negative
            flag={costoInsumosFlag(report.pedidosSinConsumo, report.costoInsumosSinDato)}
          />
          <Line label="Merma" valueText={`−${formatMoneyFromCents(report.mermaCents)}`} negative />
          <Line label="Gastos" valueText={`−${formatMoneyFromCents(report.gastosCents)}`} negative noBorder />
          <Line
            label="Margen"
            valueText={formatMoneyFromCents(report.margenCents)}
            total
            negative={report.margenCents < 0}
          />

          {/*
            Reembolsos y Compras de insumos son informativos — visualmente
            separados (borde + tag "informativo") del armado del margen de
            arriba, y JAMÁS restados ni sumados a `report.margenCents`, que
            el backend ya computó sin estos dos campos.
          */}
          <div className="mt-3 border-t border-[color:var(--border-glass)] pt-2">
            <Line
              label="Reembolsos"
              valueText={formatMoneyFromCents(report.reembolsosCents)}
              info
            />
            <Line
              label="Compras de insumos"
              valueText={formatMoneyFromCents(report.comprasCents)}
              info
              noBorder
            />
          </div>
        </Panel>

        <div className="flex flex-col gap-4">
          <ExpenseCategoryPanel items={report.gastosPorCategoria} />
          <DiscountCausePanel items={report.descuentosPorCausa} />
        </div>
      </div>
    </div>
  );
}
