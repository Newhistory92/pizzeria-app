'use client';

import type { ReactNode } from 'react';
import { daysWithoutExpenses, isPartialPeriod, variation, type PeriodChoice } from '../../lib/finance/period';
import type { FinanceReport, FinanceSeries } from '../../lib/finance/types';
import { formatMoneyFromCents } from '../../lib/format/money';
import { SURFACE_GLASS_CARD } from '../../lib/ui/surface';

interface SummaryTabProps {
  report: FinanceReport;
  series: FinanceSeries;
  choice: PeriodChoice;
  /**
   * Dispara el flujo de carga de un gasto, desde el botón "Cargar gasto"
   * pegado al aviso de provisional del hero del margen — una segunda
   * entrada al mismo flujo, aditiva al botón de la barra común a las dos
   * pestañas que arma Task 14 (`2026-12-23-dashboard-finanzas-vidrio-design.md:175-177,289-290`).
   */
  onLoadExpense: () => void;
}

/**
 * El corte del día comercial es un valor fijo del backend
 * (`backend/src/modules/finance/finance.service.ts`), no algo que este
 * reporte traiga como dato — por eso es texto estático acá, igual que en el
 * mockup aprobado (`pestanas.html`).
 */
const BUSINESS_DAY_SUBTEXT = 'día comercial 06:00 → 06:00';

/**
 * `dateStr` es un `YYYY-MM-DD` (nunca una hora) — se arma el `Date` con
 * `Date.UTC` y se formatea pidiendo `timeZone: 'UTC'`, para que el huso
 * horario de quien mira la pantalla nunca corra la fecha un día, el mismo
 * cuidado que `reportDateFor` en `lib/finance/period.ts`.
 */
function formatBusinessDate(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const formatted = new Intl.DateTimeFormat('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
  // Intl.DateTimeFormat en es-AR devuelve algo como "lunes, 22 dic." — se
  // limpian coma y punto finales para que quede "lunes 22 dic", como en el
  // mockup.
  return formatted.replace(/,/g, '').replace(/\.$/, '');
}

/** Etiqueta de la cabecera del margen: una fecha puntual, o un rango si el período abarca varios días. */
function formatPeriodLabel(report: FinanceReport): string {
  const { from, to } = report.period;
  if (from === to) {
    return formatBusinessDate(from);
  }
  return `${formatBusinessDate(from)} – ${formatBusinessDate(to)}`;
}

/** "+12,4%" / "-10%" — coma decimal es-AR, nunca punto. */
function formatPercent(pct: number): string {
  const sign = pct < 0 ? '-' : '+';
  const text = Math.abs(pct).toFixed(1).replace(/\.0$/, '').replace('.', ',');
  return `${sign}${text}%`;
}

const UP_CLASS = 'text-[color:var(--color-success)]';
const DOWN_CLASS = 'text-[color:var(--color-danger)]';

/**
 * Si subir es una buena o una mala noticia para el negocio — INDEPENDIENTE
 * de la dirección numérica que calcula `variation()` (eso nunca cambia: la
 * flecha ↗/↘ sigue siendo una comparación numérica pura). Sólo el COLOR se
 * invierte con `'higherIsWorse'`: Ventas y Pedidos subiendo es bueno
 * (verde), Costo de insumos y Gastos subiendo es malo (rojo) — igual que el
 * mockup aprobado, que pinta el `↗ +2,4%` de Costo de insumos en rojo
 * (`pestanas.html`, clase `dn`), con la flecha para arriba pero el color de
 * una mala noticia.
 */
type Polarity = 'higherIsBetter' | 'higherIsWorse';

function colorFor(direction: 'up' | 'down', polarity: Polarity): string {
  const isGoodNews = polarity === 'higherIsBetter' ? direction === 'up' : direction === 'down';
  return isGoodNews ? UP_CLASS : DOWN_CLASS;
}

/**
 * Delta porcentual genérico (ventas, costo de insumos, gastos) — `null` si
 * no hay base honesta para comparar. `partial` agrega el mismo sufijo
 * "· comparación parcial" que ya usa `marginDelta` (Review Focus 1): si el
 * período está en curso, las 4 tarjetas de KPI tienen que leerse igual que
 * el margen principal, no sólo éste.
 */
function PercentDelta({
  currentCents,
  previousCents,
  polarity,
  partial,
}: {
  currentCents: number;
  previousCents: number;
  polarity: Polarity;
  partial: boolean;
}) {
  const result = variation(currentCents, previousCents);
  if (result === null) {
    return null;
  }
  const arrow = result.direction === 'up' ? '↗' : '↘';
  return (
    <span className={colorFor(result.direction, polarity)}>
      {arrow} {formatPercent(result.pct)}
      {partial ? ' · comparación parcial' : ''}
    </span>
  );
}

/**
 * Delta de un conteo simple (pedidos) — la diferencia absoluta, nunca un
 * porcentaje. Pedidos: subir siempre es buena noticia. Mismo `partial` que
 * `PercentDelta`.
 */
function CountDelta({ current, previous, partial }: { current: number; previous: number; partial: boolean }) {
  const result = variation(current, previous);
  if (result === null) {
    return null;
  }
  const diff = current - previous;
  const arrow = result.direction === 'up' ? '↗' : '↘';
  const sign = diff >= 0 ? '+' : '';
  return (
    <span className={colorFor(result.direction, 'higherIsBetter')}>
      {arrow} {sign}
      {diff}
      {partial ? ' · comparación parcial' : ''}
    </span>
  );
}

interface KpiCardProps {
  label: string;
  valueText: string;
  delta: ReactNode;
}

function KpiCard({ label, valueText, delta }: KpiCardProps) {
  return (
    <div className={`flex flex-col gap-2 rounded-[var(--radius-lg)] p-4 ${SURFACE_GLASS_CARD}`}>
      <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">{label}</span>
      <span className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
        {valueText}
      </span>
      {delta && <span className="text-[length:var(--font-size-xs)] font-medium">{delta}</span>}
    </div>
  );
}

/**
 * Mensaje del aviso "provisional" — dos motivos distintos, nunca a la vez en
 * el mismo texto porque uno reemplaza al otro cuando ambos aplican:
 *
 * - El período sigue en curso (`partial`): el margen es provisional POR
 *   DEFINICIÓN, así haya o no gastos cargados en lo que va corrido — nunca
 *   se afirma un conteo de días sin gastos acá, porque ese conteo puede ser
 *   cero sin que el margen deje de ser provisional (el día de hoy, por
 *   ejemplo, puede no haber terminado todavía).
 * - El período ya cerró pero le faltan gastos de `daysMissing` días.
 *
 * Si las dos cosas son ciertas a la vez, se menciona igual el conteo: ahí sí
 * es un dato cierto, no una proyección.
 */
function provisionalMessage(partial: boolean, daysMissing: number): string | null {
  if (partial && daysMissing > 0) {
    const dayWord = daysMissing === 1 ? 'día' : 'días';
    return `Provisional — período en curso, ${daysMissing} ${dayWord} sin gastos cargados`;
  }
  if (partial) {
    return 'Provisional — período en curso, el margen puede cambiar';
  }
  if (daysMissing > 0) {
    const dayWord = daysMissing === 1 ? 'día' : 'días';
    return `Provisional — ${daysMissing} ${dayWord} sin gastos cargados`;
  }
  return null;
}

/**
 * Pestaña "Resumen" de `/finanzas` (Task 10): el bloque hero del margen y la
 * grilla de 4 KPIs. El gráfico de tendencia (`TrendChart`, Task 11) y la
 * barra de pestañas/selector de período/CTA global (Task 14) NO viven acá —
 * esta pestaña es sólo su contenido.
 */
export function SummaryTab({ report, series, choice, onLoadExpense }: SummaryTabProps) {
  const partial = isPartialPeriod(choice, report.period, series.currentBusinessDate);
  // `report.period.to` puede ser una fecha futura (semana/mes en curso): se
  // acota contra `series.currentBusinessDate` para nunca contar un día que
  // todavía no pasó — mismo patrón de comparación de strings `YYYY-MM-DD`
  // que usa el resto de `lib/finance/period.ts`.
  const daysMissingTo =
    report.period.to < series.currentBusinessDate ? report.period.to : series.currentBusinessDate;
  const daysMissing = daysWithoutExpenses(series.days, report.period.from, daysMissingTo);
  const provisional = provisionalMessage(partial, daysMissing);

  const marginVariation = variation(report.margenCents, report.previous.margenCents);
  const marginIsNegative = report.margenCents < 0;

  let marginDelta: ReactNode = null;
  if (marginVariation !== null) {
    const arrow = marginVariation.direction === 'up' ? '↗' : '↘';
    const colorClass = marginVariation.direction === 'up' ? UP_CLASS : DOWN_CLASS;
    marginDelta = partial ? (
      // Review Focus 1: un período en curso no se compara contra un
      // período anterior completo como si fueran parejos — se rotula
      // explícitamente como parcial en vez de mostrarse como "vs. anterior".
      <span className={colorClass}>
        {arrow} {formatPercent(marginVariation.pct)} · comparación parcial
      </span>
    ) : (
      <span className={colorClass}>
        {arrow} {formatPercent(marginVariation.pct)} vs. anterior
      </span>
    );
  }

  const noExpensesAtAll = report.gastosCents === 0 && report.gastosPorCategoria.length === 0;
  const gastosValueText = noExpensesAtAll ? 'sin cargar' : formatMoneyFromCents(report.gastosCents);

  return (
    <div className="flex flex-col gap-4">
      <div
        className={`flex flex-col gap-4 rounded-[var(--radius-lg)] p-6 sm:flex-row sm:items-center sm:justify-between ${SURFACE_GLASS_CARD}`}
      >
        <div className="flex flex-col gap-1">
          <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
            Margen · {formatPeriodLabel(report)}
          </span>
          <span
            className={`text-[length:var(--font-size-3xl)] font-bold ${
              marginIsNegative ? 'text-[color:var(--color-danger)]' : 'text-[color:var(--color-text-primary)]'
            }`}
          >
            {formatMoneyFromCents(report.margenCents)}
          </span>
          <span className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-muted)]">
            {BUSINESS_DAY_SUBTEXT}
          </span>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          {marginDelta && <span className="text-[length:var(--font-size-sm)] font-medium">{marginDelta}</span>}
          {provisional && (
            <div className="flex items-center gap-2">
              <span className="rounded-[var(--radius-sm)] bg-[color:var(--color-warning-soft)] px-2 py-1 text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-warning)]">
                ⚠ {provisional}
              </span>
              {/*
                Spec (`2026-12-23-dashboard-finanzas-vidrio-design.md:175-177`):
                "el margen se marca como provisional con un aviso visible y
                el botón de cargar gasto al lado" — este botón vive PEGADO
                al aviso de provisional, no adentro de la tarjeta de Gastos.
                Es aditivo al botón de la barra común a las dos pestañas
                (Task 14, spec línea 289-290): dos entradas al mismo flujo,
                no alternativas.
              */}
              <button
                type="button"
                onClick={onLoadExpense}
                className="rounded-[var(--radius-sm)] bg-[color:var(--color-warning-soft)] px-2 py-1 text-[length:var(--font-size-xs)] font-medium text-[color:var(--color-warning)]"
              >
                Cargar gasto
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Ventas"
          valueText={formatMoneyFromCents(report.ventas.totalCents)}
          delta={
            <PercentDelta
              currentCents={report.ventas.totalCents}
              previousCents={report.previous.ventas.totalCents}
              polarity="higherIsBetter"
              partial={partial}
            />
          }
        />
        <KpiCard
          label="Costo de insumos"
          valueText={formatMoneyFromCents(report.costoInsumosCents)}
          delta={
            <PercentDelta
              currentCents={report.costoInsumosCents}
              previousCents={report.previous.costoInsumosCents}
              polarity="higherIsWorse"
              partial={partial}
            />
          }
        />
        <KpiCard
          label="Gastos"
          valueText={gastosValueText}
          delta={
            noExpensesAtAll ? null : (
              <PercentDelta
                currentCents={report.gastosCents}
                previousCents={report.previous.gastosCents}
                polarity="higherIsWorse"
                partial={partial}
              />
            )
          }
        />
        <KpiCard
          label="Pedidos"
          valueText={String(report.ventas.pedidos)}
          delta={
            <CountDelta
              current={report.ventas.pedidos}
              previous={report.previous.ventas.pedidos}
              partial={partial}
            />
          }
        />
      </div>
    </div>
  );
}
