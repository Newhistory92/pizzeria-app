import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PerformanceTab } from './performance-tab';
import type { MarketingSummary } from '../../lib/marketing/types';

/** Construye un `MarketingSummary` de prueba, con overrides puntuales. */
function summary(overrides: Partial<MarketingSummary> = {}): MarketingSummary {
  return {
    period: { kind: 'daily', from: '2026-12-22', to: '2026-12-22' },
    currentBusinessDate: '2026-12-22',
    rows: [
      {
        kind: 'promotion',
        sourceId: 'promo-1',
        name: '2x1 martes',
        active: true,
        resignedCents: 123_456,
        orderCount: 3,
        lifetimeUsed: null,
        usageLimitTotal: null,
      },
    ],
    combos: [
      {
        comboId: 'combo-1',
        name: 'Combo familiar',
        active: true,
        unitsSold: 7,
        revenueCents: 654_321,
      },
    ],
    totalResignedCents: 123_456,
    ...overrides,
  };
}

describe('PerformanceTab', () => {
  it('muestra el total de plata resignada del período', () => {
    render(
      <PerformanceTab
        summary={summary({ totalResignedCents: 1_840_000 })}
        choice="ayer"
        onChoiceChange={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    // La plata siempre viaja formateada vía formatMoneyFromCents, nunca el número crudo.
    expect(screen.getByText('$ 18.400')).toBeInTheDocument();
  });

  it('cambia de período al tocar el selector', () => {
    const onChoiceChange = vi.fn();

    render(<PerformanceTab summary={summary()} choice="ayer" onChoiceChange={onChoiceChange} onEdit={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /semana/i }));

    // El callback se llama con el período NUEVO que se tocó, no el que ya estaba activo.
    expect(onChoiceChange).toHaveBeenCalledTimes(1);
    expect(onChoiceChange).toHaveBeenCalledWith('semana');
  });

  it('marca como seleccionada la opción activa del selector', () => {
    render(<PerformanceTab summary={summary()} choice="mes" onChoiceChange={vi.fn()} onEdit={vi.fn()} />);

    expect(screen.getByRole('button', { name: /^mes$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^ayer$/i })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^semana$/i })).toHaveAttribute('aria-pressed', 'false');
  });

  it('renderiza las dos secciones con sus encabezados propios', () => {
    render(<PerformanceTab summary={summary()} choice="ayer" onChoiceChange={vi.fn()} onEdit={vi.fn()} />);

    // DiscountTable: su propia tabla con nombre accesible "Descuentos".
    expect(screen.getByRole('table', { name: /descuentos/i })).toBeInTheDocument();
    // ComboTable: su propia tabla con nombre accesible "Combos".
    expect(screen.getByRole('table', { name: /combos/i })).toBeInTheDocument();

    // Datos de cada fila realmente pintados, no solo las tablas vacías.
    expect(screen.getByText('2x1 martes')).toBeInTheDocument();
    expect(screen.getByText('Combo familiar')).toBeInTheDocument();
  });
});
