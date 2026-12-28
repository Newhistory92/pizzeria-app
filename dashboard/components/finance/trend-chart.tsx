import type { FinanceSeriesDay } from '../../lib/finance/types';
import { formatMoneyFromCents } from '../../lib/format/money';
import { SURFACE_GLASS_CARD } from '../../lib/ui/surface';

interface TrendChartProps {
  days: FinanceSeriesDay[];
}

/**
 * Escala del `viewBox` — unidades arbitrarias, no píxeles ni porcentaje real:
 * el `<svg>` se estira al tamaño real vía CSS (`preserveAspectRatio="none"`),
 * así que lo único que importa es la proporción entre estos números.
 */
const CHART_HEIGHT = 100;
const BAR_WIDTH = 3;
const BAR_GAP = 1;
const COLUMN_WIDTH = BAR_WIDTH * 2 + BAR_GAP;
const COLUMN_GAP = 2;

const INCOMPLETE_PATTERN_ID = 'trend-chart-incompleto';

/** `"2026-12-22"` -> `"22"`, sin cero a la izquierda — mismo eje X que el mockup aprobado (`pestanas.html`). */
function dayLabel(dateStr: string): string {
  const day = dateStr.split('-')[2];
  return String(Number(day));
}

/**
 * Altura de una barra como fracción de `scale`, en unidades del `viewBox`.
 * `scale` ya viene protegido contra 0 por quien llama (`Math.max(1, maxValue)`
 * en el cuerpo del componente) — acá sólo se evita un `scale` negativo, que
 * no debería ocurrir nunca porque los centavos de la serie no son negativos,
 * pero igual no se confía en eso para no dividir por algo <= 0.
 */
function barHeight(valueCents: number, scale: number): number {
  if (scale <= 0) {
    return 0;
  }
  return Math.max(0, (valueCents / scale) * CHART_HEIGHT);
}

/**
 * Gráfico de tendencia de ventas y costos — Task 11. Componente standalone,
 * independiente de `SummaryTab` (Task 10): una tarea de ensamblado posterior
 * (Task 14) lo coloca al lado de `SummaryTab` en la pestaña Resumen.
 *
 * SVG a mano, sin ninguna librería de gráficos — barras dibujadas como
 * `<rect>` cuya altura es una fracción del valor máximo de TODA la serie
 * (ventas y costos comparten una única escala, igual que el mockup
 * aprobado), nunca con una escala propia por barra.
 *
 * "Costos" es `day.costosCents` tal cual — el backend ya lo define como
 * comisión + insumos + merma + gastos combinados (la misma suma que resta
 * del margen en `FinanceService.series()`), así que acá nunca se recalcula
 * a partir de sub-campos.
 */
export function TrendChart({ days }: TrendChartProps) {
  if (days.length === 0) {
    return (
      <div className={`rounded-[var(--radius-lg)] p-4 ${SURFACE_GLASS_CARD}`}>
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
          Todavía no hay datos para mostrar la tendencia.
        </p>
      </div>
    );
  }

  // Una sola escala para las dos series y para todos los días: si todo el
  // período está en cero (por ejemplo, un local recién abierto sin ventas
  // cargadas todavía), `maxValue` es 0 — `Math.max(1, maxValue)` evita
  // dividir por cero al calcular cada altura (0/0 = NaN).
  const maxValue = days.reduce((max, day) => Math.max(max, day.ventasCents, day.costosCents), 0);
  const scale = Math.max(1, maxValue);
  const chartWidth = days.length * (COLUMN_WIDTH + COLUMN_GAP);

  return (
    <div className={`flex flex-col gap-2 rounded-[var(--radius-lg)] p-4 ${SURFACE_GLASS_CARD}`}>
      <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
        Ventas y costos · últimos {days.length} días
      </span>

      <div className="flex gap-3 text-[length:var(--font-size-xs)] text-[color:var(--color-text-muted)]">
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-[2px] bg-[color:var(--color-series-1)]" />
          Ventas
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-[2px] bg-[color:var(--color-data-accent)]" />
          Costos + gastos
        </span>
      </div>

      {/*
        `aria-hidden`: la info real de cada barra (fecha y montos formateados)
        vive en la lista `sr-only` de abajo, no acá — un lector de pantalla no
        necesita leer geometría SVG dos veces.
      */}
      <svg
        viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-28 w-full"
        aria-hidden="true"
      >
        <defs>
          {/*
            Patrón hatcheado para la barra de costos de un día sin gastos
            cargados: ese costo está artificialmente bajo (los gastos todavía
            no se cargaron, no es que hayan sido cero) y por lo tanto el
            margen que se lee de esa barra está inflado — mismo principio de
            "dato faltante nunca es cero" que ya aplican Tasks 8 y 10, acá en
            versión visual en vez de textual.
          */}
          <pattern
            id={INCOMPLETE_PATTERN_ID}
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="4" height="4" fill="var(--color-data-accent)" />
            <line x1="0" y1="0" x2="0" y2="4" stroke="var(--color-text-primary)" strokeWidth="2" />
          </pattern>
        </defs>

        {days.map((day, index) => {
          const x = index * (COLUMN_WIDTH + COLUMN_GAP);
          const ventasHeight = barHeight(day.ventasCents, scale);
          const costosHeight = barHeight(day.costosCents, scale);
          const incompleto = day.tieneGastos === false;

          return (
            <g key={day.date} data-testid="trend-chart-day" data-incomplete={incompleto}>
              <rect
                data-testid="ventas-bar"
                x={x}
                y={CHART_HEIGHT - ventasHeight}
                width={BAR_WIDTH}
                height={ventasHeight}
                fill="var(--color-series-1)"
              />
              <rect
                data-testid="costos-bar"
                x={x + BAR_WIDTH + BAR_GAP}
                y={CHART_HEIGHT - costosHeight}
                width={BAR_WIDTH}
                height={costosHeight}
                fill={incompleto ? `url(#${INCOMPLETE_PATTERN_ID})` : 'var(--color-data-accent)'}
              />
            </g>
          );
        })}
      </svg>

      <div className="flex">
        {days.map((day) => (
          <span
            key={day.date}
            className="flex-1 text-center text-[length:var(--font-size-xs)] text-[color:var(--color-text-muted)]"
          >
            {dayLabel(day.date)}
          </span>
        ))}
      </div>

      {/*
        Texto accesible real por día — no sólo geometría SVG. Cada `<li>`
        lleva la fecha completa y los montos formateados con
        `formatMoneyFromCents` (nunca centavos a mano), más una aclaración
        textual del mismo hecho que marca el patrón hatcheado para un día sin
        gastos cargados.
      */}
      <ul className="sr-only">
        {days.map((day) => (
          <li key={day.date}>
            {day.date}: ventas {formatMoneyFromCents(day.ventasCents)}, costos{' '}
            {formatMoneyFromCents(day.costosCents)}
            {day.tieneGastos === false
              ? ' — incompleto: sin gastos cargados todavía, el costo mostrado está subestimado'
              : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
