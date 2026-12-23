import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TrendChart } from './trend-chart';
import type { FinanceSeriesDay } from '../../lib/finance/types';
import { formatMoneyFromCents } from '../../lib/format/money';

/** Día de serie de prueba, con valores por defecto razonables, todo sobreescribible. */
function diaSerie(overrides: Partial<FinanceSeriesDay> = {}): FinanceSeriesDay {
  return {
    date: '2026-12-22',
    ventasCents: 184_250_00,
    costosCents: 78_900_00,
    margenCents: 62_400_00,
    tieneGastos: true,
    ...overrides,
  };
}

describe('TrendChart', () => {
  it('dibuja una barra de ventas y una de costos por día', () => {
    const { container } = render(
      <TrendChart days={[diaSerie({ date: '2026-12-21' }), diaSerie({ date: '2026-12-22' })]} />,
    );

    expect(container.querySelectorAll('[data-testid="ventas-bar"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-testid="costos-bar"]')).toHaveLength(2);
  });

  it('marca los días sin gastos cargados como incompletos', () => {
    const { container } = render(
      <TrendChart
        days={[
          diaSerie({ date: '2026-12-21', tieneGastos: false }),
          diaSerie({ date: '2026-12-22', tieneGastos: true }),
        ]}
      />,
    );

    const grupos = container.querySelectorAll('[data-testid="trend-chart-day"]');
    expect(grupos).toHaveLength(2);
    expect(grupos[0]).toHaveAttribute('data-incomplete', 'true');
    expect(grupos[1]).toHaveAttribute('data-incomplete', 'false');

    // La barra de costos del día incompleto usa un patrón hatcheado, no el
    // color plano de un día normal — la inflación del margen se ve, no sólo
    // se infiere del atributo.
    const costosBars = container.querySelectorAll('[data-testid="costos-bar"]');
    expect(costosBars[0].getAttribute('fill')).toContain('url(');
    expect(costosBars[1].getAttribute('fill')).not.toContain('url(');

    // El patrón tiene que leerse como rayas, no como un bloque sólido: el
    // trazo necesita contraste de luminancia real contra el relleno base
    // (naranja de datos), no un color casi isoluminante con él.
    const stroke = container.querySelector(`#${CSS.escape('trend-chart-incompleto')} line`);
    expect(stroke).toHaveAttribute('stroke', 'var(--color-text-primary)');
    expect(stroke).not.toHaveAttribute('stroke', 'var(--color-warning)');
  });

  it('expone los valores de cada día como texto accesible', () => {
    render(
      <TrendChart days={[diaSerie({ date: '2026-12-22', ventasCents: 184_250_00, costosCents: 78_900_00 })]} />,
    );

    const ventasTexto = formatMoneyFromCents(184_250_00);
    const costosTexto = formatMoneyFromCents(78_900_00);

    // No sólo geometría SVG: el texto formateado tiene que estar accesible
    // para un lector de pantalla, fuera de cualquier atributo de forma.
    const textoAccesible = screen.getByText((_, element) => {
      const texto = element?.textContent ?? '';
      return (
        element?.tagName.toLowerCase() === 'li' && texto.includes(ventasTexto) && texto.includes(costosTexto)
      );
    });
    expect(textoAccesible).toBeInTheDocument();
  });

  it('una serie vacía muestra un mensaje, no un gráfico en blanco', () => {
    const { container } = render(<TrendChart days={[]} />);

    expect(container.querySelector('svg')).not.toBeInTheDocument();
    expect(screen.getByText(/no hay datos/i)).toBeInTheDocument();
  });

  it('una serie con todos los días en cero no rompe la escala', () => {
    const { container } = render(
      <TrendChart
        days={[
          diaSerie({ date: '2026-12-21', ventasCents: 0, costosCents: 0 }),
          diaSerie({ date: '2026-12-22', ventasCents: 0, costosCents: 0 }),
        ]}
      />,
    );

    const barras = container.querySelectorAll('[data-testid="ventas-bar"], [data-testid="costos-bar"]');
    expect(barras.length).toBeGreaterThan(0);
    barras.forEach((barra) => {
      const height = barra.getAttribute('height');
      expect(height).not.toBeNull();
      expect(height).not.toMatch(/NaN|Infinity/);
      expect(Number.isFinite(Number(height))).toBe(true);
    });
  });
});
