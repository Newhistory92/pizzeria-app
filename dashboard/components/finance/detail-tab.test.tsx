import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DetailTab } from './detail-tab';
import type { FinanceReport } from '../../lib/finance/types';

/** Línea de ventas de prueba. */
function ventas(overrides: Partial<FinanceReport['ventas']> = {}) {
  return {
    subtotalCents: 171_800_00,
    deliveryFeeCents: 19_450_00,
    discountTotalCents: 7_000_00,
    totalCents: 184_250_00,
    pedidos: 47,
    ...overrides,
  };
}

/** Reporte de prueba con valores por defecto razonables, todo sobreescribible. */
function reporte(overrides: Partial<FinanceReport> = {}): FinanceReport {
  return {
    period: { kind: 'daily', from: '2026-12-22', to: '2026-12-22' },
    ventas: ventas(),
    comisionCents: 9_120_00,
    comisionSinDato: 0,
    reembolsosCents: 4_200_00,
    costoInsumosCents: 78_900_00,
    costoInsumosSinDato: 0,
    pedidosSinConsumo: 0,
    mermaCents: 3_400_00,
    gastosCents: 30_430_00,
    gastosPorCategoria: [
      { category: 'sueldos', amountCents: 18_000_00 },
      { category: 'repartidores', amountCents: 7_430_00 },
      { category: 'servicios', amountCents: 3_500_00 },
      { category: 'otros', amountCents: 1_500_00 },
    ],
    descuentosPorCausa: [
      { origin: 'coupon', labelSnapshot: 'Cupón BIENVENIDO', amountCents: 4_200_00 },
      { origin: 'promo', labelSnapshot: 'Promo 2x1 martes', amountCents: 2_800_00 },
    ],
    comprasCents: 52_000_00,
    margenCents: 62_400_00,
    previous: {
      period: { kind: 'daily', from: '2026-12-21', to: '2026-12-21' },
      ventas: ventas({ totalCents: 170_000_00, pedidos: 42 }),
      comisionCents: 8_000_00,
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

describe('DetailTab', () => {
  it('arma el margen línea por línea: ventas, comisión, insumos, merma, gastos', () => {
    render(<DetailTab report={reporte()} />);

    expect(screen.getByText('Ventas')).toBeInTheDocument();
    expect(screen.getByText('Comisión Mercado Pago')).toBeInTheDocument();
    expect(screen.getByText('Costo de insumos')).toBeInTheDocument();
    expect(screen.getByText('Merma')).toBeInTheDocument();
    expect(screen.getByText('Gastos')).toBeInTheDocument();
    expect(screen.getByText('Margen')).toBeInTheDocument();

    // El total de margen renderizado es EXACTAMENTE report.margenCents.
    const margenLinea = screen.getByText('Margen').closest('div');
    expect(margenLinea?.textContent).toContain('$ 62.400');
  });

  // Review Focus: un margen negativo es una pérdida, no una ganancia —
  // mismo campo, mismo cuidado que ya tiene `SummaryTab` (Task 10).
  it('un margen negativo en la línea de Margen no se pinta en verde de ganancia', () => {
    render(<DetailTab report={reporte({ margenCents: -50_000_00 })} />);

    const margenLinea = screen.getByText('Margen').closest('div');
    expect(margenLinea?.textContent).toContain('$ -50.000');
    const valor = screen.getByText('$ -50.000');
    expect(valor.className).not.toMatch(/success/);
    expect(valor.className).toMatch(/danger/);
  });

  it('desglosa ventas en subtotal, envíos y descuentos', () => {
    render(<DetailTab report={reporte()} />);

    expect(screen.getByText('Subtotal productos')).toBeInTheDocument();
    expect(screen.getByText('$ 171.800')).toBeInTheDocument();
    expect(screen.getByText('Envíos cobrados')).toBeInTheDocument();
    expect(screen.getByText('$ 19.450')).toBeInTheDocument();
    expect(screen.getByText('Descuentos aplicados')).toBeInTheDocument();
    // El total de ventas también aparece ($184.250).
    expect(screen.getAllByText('$ 184.250').length).toBeGreaterThan(0);
  });

  it('el aviso de comisión sin dato aparece junto a la línea de comisión', () => {
    render(<DetailTab report={reporte({ comisionSinDato: 2 })} />);

    const comisionLinea = screen.getByText('Comisión Mercado Pago').closest('div');
    expect(comisionLinea?.textContent).toMatch(/2 pagos sin dato/);

    // No al pie de la página: no hay un segundo aviso genérico suelto.
    const avisos = screen.getAllByText(/sin dato/);
    expect(avisos).toHaveLength(1);
  });

  it('el aviso de pedidos sin consumo aparece junto a la línea de costo de insumos', () => {
    render(<DetailTab report={reporte({ pedidosSinConsumo: 1 })} />);

    const insumosLinea = screen.getByText('Costo de insumos').closest('div');
    expect(insumosLinea?.textContent).toMatch(/1 pedido sin consumo/);
  });

  // Important finding 2 (reviewer): costoInsumosSinDato (movimientos sin
  // costo cargado: pedidos, mermas y compras) no aparecía en ningún lado de
  // la pantalla, así que un insumo sin costo inflaba el margen en silencio.
  it('el aviso de movimientos sin costo aparece junto a la línea de costo de insumos', () => {
    render(<DetailTab report={reporte({ costoInsumosSinDato: 3 })} />);

    const insumosLinea = screen.getByText('Costo de insumos').closest('div');
    expect(insumosLinea?.textContent).toMatch(/3 movimientos sin costo/);
  });

  it('un único movimiento sin costo usa el singular', () => {
    render(<DetailTab report={reporte({ costoInsumosSinDato: 1 })} />);

    const insumosLinea = screen.getByText('Costo de insumos').closest('div');
    expect(insumosLinea?.textContent).toMatch(/1 movimiento sin costo/);
  });

  it('cuando pedidosSinConsumo y costoInsumosSinDato son ambos > 0, aparecen los dos avisos juntos', () => {
    render(<DetailTab report={reporte({ pedidosSinConsumo: 1, costoInsumosSinDato: 2 })} />);

    const insumosLinea = screen.getByText('Costo de insumos').closest('div');
    expect(insumosLinea?.textContent).toMatch(/1 pedido sin consumo · 2 movimientos sin costo/);
  });

  it('no muestra aviso cuando no falta ningún dato', () => {
    render(
      <DetailTab report={reporte({ comisionSinDato: 0, pedidosSinConsumo: 0, costoInsumosSinDato: 0 })} />,
    );

    expect(screen.queryByText(/sin dato/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sin consumo/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sin costo/)).not.toBeInTheDocument();
    expect(screen.queryByText('0 pagos sin dato')).not.toBeInTheDocument();
    expect(screen.queryByText('0 pedidos sin consumo')).not.toBeInTheDocument();
    expect(screen.queryByText('0 movimientos sin costo')).not.toBeInTheDocument();
  });

  it('marca reembolsos y compras como informativos, fuera del margen', () => {
    render(<DetailTab report={reporte()} />);

    expect(screen.getByText('Reembolsos')).toBeInTheDocument();
    expect(screen.getByText('Compras de insumos')).toBeInTheDocument();
    expect(screen.getAllByText('informativo').length).toBe(2);

    // El margen sigue siendo exactamente report.margenCents (62.400), no
    // afectado por reembolsosCents (4.200) ni comprasCents (52.000).
    const margenLinea = screen.getByText('Margen').closest('div');
    expect(margenLinea?.textContent).toContain('$ 62.400');
    expect(margenLinea?.textContent).not.toContain('118.600'); // 62.400 + 4.200 + 52.000
  });

  it('lista los gastos por categoría y los descuentos por causa', () => {
    render(<DetailTab report={reporte()} />);

    expect(screen.getByText('Gastos por categoría')).toBeInTheDocument();
    expect(screen.getByText('Sueldos')).toBeInTheDocument();
    expect(screen.getByText('$ 18.000')).toBeInTheDocument();
    expect(screen.getByText('Repartidores')).toBeInTheDocument();
    expect(screen.getByText('Servicios')).toBeInTheDocument();
    expect(screen.getByText('Otros')).toBeInTheDocument();

    expect(screen.getByText('Descuentos por causa')).toBeInTheDocument();
    expect(screen.getByText('Cupón BIENVENIDO')).toBeInTheDocument();
    expect(screen.getByText('Promo 2x1 martes')).toBeInTheDocument();
    expect(screen.getByText('$ 2.800')).toBeInTheDocument();
  });

  it('un período sin gastos por categoría no muestra una tabla vacía', () => {
    render(<DetailTab report={reporte({ gastosPorCategoria: [] })} />);

    // Un mensaje explícito, nunca un panel con cabecera y cero filas.
    expect(screen.getByText(/no hay gastos/i)).toBeInTheDocument();

    // Pero el panel de descuentos, que sí tiene datos, se sigue mostrando normalmente.
    expect(screen.getByText('Descuentos por causa')).toBeInTheDocument();
    expect(screen.getByText('Cupón BIENVENIDO')).toBeInTheDocument();
  });

  it('un período sin descuentos por causa no muestra una tabla vacía', () => {
    render(<DetailTab report={reporte({ descuentosPorCausa: [] })} />);

    expect(screen.getByText(/no hay descuentos/i)).toBeInTheDocument();

    // Pero el panel de gastos, que sí tiene datos, se sigue mostrando normalmente.
    expect(screen.getByText('Gastos por categoría')).toBeInTheDocument();
    expect(screen.getByText('Sueldos')).toBeInTheDocument();
  });
});
