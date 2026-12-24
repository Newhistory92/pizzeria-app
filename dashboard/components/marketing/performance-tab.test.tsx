import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PerformanceTab, PeriodSelector } from './performance-tab';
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
        onEdit={vi.fn()}
        onEditCombo={vi.fn()}
      />,
    );

    // La plata siempre viaja formateada vía formatMoneyFromCents, nunca el número crudo.
    expect(screen.getByText('$ 18.400')).toBeInTheDocument();
  });

  it('renderiza las dos secciones con sus encabezados propios', () => {
    render(<PerformanceTab summary={summary()} onEdit={vi.fn()} onEditCombo={vi.fn()} />);

    // DiscountTable: su propia tabla con nombre accesible "Descuentos".
    expect(screen.getByRole('table', { name: /descuentos/i })).toBeInTheDocument();
    // ComboTable: su propia tabla con nombre accesible "Combos".
    expect(screen.getByRole('table', { name: /combos/i })).toBeInTheDocument();

    // Datos de cada fila realmente pintados, no solo las tablas vacías.
    expect(screen.getByText('2x1 martes')).toBeInTheDocument();
    expect(screen.getByText('Combo familiar')).toBeInTheDocument();
  });

  // Finding 5 (revisión final del branch completo): `ComboTable` había
  // perdido `onEdit` durante la Task 10 — las filas de la sección de
  // combos tienen que ser clickeables, igual que las de `DiscountTable`.
  it('clickear una fila de la sección de combos llama a onEditCombo con esa fila', () => {
    const onEditCombo = vi.fn();
    render(<PerformanceTab summary={summary()} onEdit={vi.fn()} onEditCombo={onEditCombo} />);

    fireEvent.click(screen.getByText('Combo familiar'));

    expect(onEditCombo).toHaveBeenCalledTimes(1);
    expect(onEditCombo).toHaveBeenCalledWith(
      expect.objectContaining({ comboId: 'combo-1', name: 'Combo familiar' }),
    );
  });
});

/**
 * Finding 3 (revisión final del branch completo): el selector de período
 * se movió afuera de `PerformanceTab` — ver el comentario grande de
 * `PeriodSelector` en `performance-tab.tsx` sobre por qué (una consulta de
 * resumen fallida no puede dejarlo inalcanzable). Estos tests prueban el
 * componente solo, como lo monta `page.tsx`: como hermano, sin depender de
 * que la consulta de resumen haya resuelto.
 */
describe('PeriodSelector', () => {
  it('cambia de período al tocar el selector', () => {
    const onChoiceChange = vi.fn();

    render(<PeriodSelector choice="ayer" onChoiceChange={onChoiceChange} />);

    fireEvent.click(screen.getByRole('button', { name: /semana/i }));

    // El callback se llama con el período NUEVO que se tocó, no el que ya estaba activo.
    expect(onChoiceChange).toHaveBeenCalledTimes(1);
    expect(onChoiceChange).toHaveBeenCalledWith('semana');
  });

  it('marca como seleccionada la opción activa del selector', () => {
    render(<PeriodSelector choice="mes" onChoiceChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: /^mes$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^ayer$/i })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^semana$/i })).toHaveAttribute('aria-pressed', 'false');
  });
});
