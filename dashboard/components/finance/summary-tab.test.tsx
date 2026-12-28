import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SummaryTab } from './summary-tab';
import type { FinanceReport, FinanceSeries, FinanceSeriesDay } from '../../lib/finance/types';

/** Línea de ventas de prueba, con `pedidos` configurable por separado del resto. */
function ventas(totalCents: number, pedidos: number) {
  return {
    subtotalCents: totalCents,
    deliveryFeeCents: 0,
    discountTotalCents: 0,
    totalCents,
    pedidos,
  };
}

/** Reporte de prueba con valores por defecto razonables, todo sobreescribible. */
function reporte(overrides: Partial<FinanceReport> = {}): FinanceReport {
  return {
    period: { kind: 'daily', from: '2026-12-22', to: '2026-12-22' },
    ventas: ventas(184_250_00, 47),
    comisionCents: 0,
    comisionSinDato: 0,
    reembolsosCents: 0,
    costoInsumosCents: 78_900_00,
    costoInsumosSinDato: 0,
    pedidosSinConsumo: 0,
    mermaCents: 0,
    gastosCents: 20_000_00,
    gastosPorCategoria: [{ category: 'servicios', amountCents: 20_000_00 }],
    descuentosPorCausa: [],
    comprasCents: 0,
    margenCents: 62_400_00,
    previous: {
      period: { kind: 'daily', from: '2026-12-21', to: '2026-12-21' },
      ventas: ventas(170_000_00, 42),
      comisionCents: 0,
      comisionSinDato: 0,
      reembolsosCents: 0,
      costoInsumosCents: 77_000_00,
      costoInsumosSinDato: 0,
      pedidosSinConsumo: 0,
      mermaCents: 0,
      gastosCents: 18_000_00,
      gastosPorCategoria: [{ category: 'servicios', amountCents: 18_000_00 }],
      descuentosPorCausa: [],
      comprasCents: 0,
      margenCents: 55_500_00,
    },
    ...overrides,
  };
}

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

function serie(days: FinanceSeriesDay[], currentBusinessDate = '2026-12-23'): FinanceSeries {
  return { days, currentBusinessDate };
}

describe('SummaryTab', () => {
  it('muestra el margen del período, grande, formateado en pesos', () => {
    render(
      <SummaryTab
        report={reporte()}
        series={serie([diaSerie()])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    expect(screen.getByText('$ 62.400')).toBeInTheDocument();
  });

  it('aclara que el día comercial corre de corte a corte, no de medianoche', () => {
    render(
      <SummaryTab
        report={reporte()}
        series={serie([diaSerie()])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    expect(screen.getByText(/día comercial 06:00 → 06:00/)).toBeInTheDocument();
  });

  it('avisa que el margen es provisional cuando hay días sin gastos cargados, y dice cuántos', () => {
    render(
      <SummaryTab
        report={reporte()}
        series={serie([diaSerie({ tieneGastos: false }), diaSerie({ date: '2026-12-21' })])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    expect(screen.getByText(/1 día sin gastos cargados/)).toBeInTheDocument();
  });

  it('el indicador de gastos en cero sin gastos cargados dice "sin cargar", no "$ 0"', () => {
    render(
      <SummaryTab
        report={reporte({
          gastosCents: 0,
          gastosPorCategoria: [],
          previous: { ...reporte().previous, gastosCents: 0, gastosPorCategoria: [] },
        })}
        series={serie([diaSerie({ tieneGastos: false })])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    expect(screen.getByText('sin cargar')).toBeInTheDocument();
    expect(screen.queryByText('$ 0')).not.toBeInTheDocument();
  });

  it('no muestra la variación cuando el período anterior fue cero', () => {
    const base = reporte();
    render(
      <SummaryTab
        report={reporte({ previous: { ...base.previous, margenCents: 0 } })}
        series={serie([diaSerie()])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    // Ningún porcentaje de variación del margen debería aparecer.
    expect(screen.queryByText(/vs\./)).not.toBeInTheDocument();
  });

  // Review Focus 1
  it('en un período en curso no muestra la comparación como si fuera pareja', () => {
    render(
      <SummaryTab
        report={reporte({
          // Ventana real de semana completa (lunes a domingo) que CONTIENE
          // a currentBusinessDate a mitad de semana — el backend nunca
          // corta la ventana en "hoy" (ver C1 en period.ts).
          period: { kind: 'weekly', from: '2026-12-21', to: '2026-12-27' },
        })}
        series={serie([diaSerie()], '2026-12-23')}
        choice="semana"
        onLoadExpense={vi.fn()}
      />,
    );

    // oculta la comparación o la rotula explícitamente como parcial
    expect(screen.queryByText(/vs\. anterior/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/parcial/).length).toBeGreaterThan(0);
  });

  // Important finding 1 (reviewer): las 4 tarjetas de KPI (Ventas, Costo de
  // insumos, Gastos, Pedidos), no sólo el margen principal, tienen que
  // avisar que están comparando contra un período parcial.
  it('en un período en curso, al menos una tarjeta de KPI muestra el sufijo de comparación parcial', () => {
    render(
      <SummaryTab
        report={reporte({
          period: { kind: 'weekly', from: '2026-12-21', to: '2026-12-27' },
        })}
        series={serie([diaSerie()], '2026-12-23')}
        choice="semana"
        onLoadExpense={vi.fn()}
      />,
    );

    // Ventas: 184.250 vs. 170.000 -> +8,4%, delta de KPI que marca "parcial".
    expect(screen.getByText(/\+8,4%.*comparación parcial/)).toBeInTheDocument();
  });

  // Review Focus 3
  it('un margen negativo se muestra con su signo y no se lee como ganancia', () => {
    const base = reporte();
    render(
      <SummaryTab
        report={reporte({
          margenCents: -50_000_00,
          previous: { ...base.previous, margenCents: -10_000_00 },
        })}
        series={serie([diaSerie()])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    const valor = screen.getByText('$ -50.000');
    expect(valor).toBeInTheDocument();
    expect(valor.className).not.toMatch(/success/);
  });

  it('un margen que pasó de -50.000 a -10.000 muestra la flecha hacia arriba', () => {
    const base = reporte();
    render(
      <SummaryTab
        report={reporte({
          margenCents: -10_000_00,
          previous: { ...base.previous, margenCents: -50_000_00 },
        })}
        series={serie([diaSerie()])}
        choice="ayer"
        onLoadExpense={vi.fn()}
      />,
    );

    expect(screen.getByText(/\+80%/)).toBeInTheDocument();
    expect(screen.getAllByText(/↗/).length).toBeGreaterThan(0);
  });

  // Important finding 1 (reviewer): una suba de costo es mala noticia, no buena.
  it('Costo de insumos subiendo se pinta en rojo, no en verde: la flecha sigue siendo ↗ pero subir el costo es malo', () => {
    render(
      <SummaryTab report={reporte()} series={serie([diaSerie()])} choice="ayer" onLoadExpense={vi.fn()} />,
    );

    // costoInsumosCents (78.900) subió vs. previous (77.000) -> +2,5%, único entre
    // los deltas de este reporte, así que identifica sin ambigüedad la tarjeta de Costo de insumos.
    const delta = screen.getByText(/\+2,5%/);
    expect(delta.className).toMatch(/danger/);
    expect(delta.className).not.toMatch(/success/);
  });

  // Important finding 2 (reviewer): el botón "Cargar gasto" vive junto al aviso
  // de provisional (spec: "el margen se marca como provisional con un aviso
  // visible y el botón de cargar gasto al lado"), no adentro de la tarjeta de
  // Gastos, y aparece cada vez que el aviso de provisional aparece — no sólo
  // cuando no hay NINGÚN gasto cargado.
  describe('botón "Cargar gasto" junto al aviso de provisional', () => {
    it('aparece cuando hay días sin gastos cargados, y lo dispara', () => {
      const onLoadExpense = vi.fn();
      render(
        <SummaryTab
          report={reporte()}
          series={serie([diaSerie({ tieneGastos: false })])}
          choice="ayer"
          onLoadExpense={onLoadExpense}
        />,
      );

      const boton = screen.getByRole('button', { name: 'Cargar gasto' });
      fireEvent.click(boton);
      expect(onLoadExpense).toHaveBeenCalledTimes(1);
    });

    it('aparece en un período en curso aunque los días que van corrido ya tengan gastos cargados', () => {
      render(
        <SummaryTab
          report={reporte({
            // Mismo motivo que arriba: ventana real de semana completa.
            period: { kind: 'weekly', from: '2026-12-21', to: '2026-12-27' },
          })}
          series={serie([diaSerie()], '2026-12-23')}
          choice="semana"
          onLoadExpense={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: 'Cargar gasto' })).toBeInTheDocument();
    });

    it('no aparece cuando el período no es provisional', () => {
      render(
        <SummaryTab report={reporte()} series={serie([diaSerie()])} choice="ayer" onLoadExpense={vi.fn()} />,
      );

      expect(screen.queryByRole('button', { name: 'Cargar gasto' })).not.toBeInTheDocument();
    });
  });
});
