import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ComboTable } from './combo-table';
import type { MarketingSummaryComboRow } from '../../lib/marketing/types';

/** Construye una `MarketingSummaryComboRow` de prueba, con overrides puntuales. */
function combo(overrides: Partial<MarketingSummaryComboRow> = {}): MarketingSummaryComboRow {
  return {
    comboId: 'combo-1',
    name: 'Combo familiar',
    active: true,
    unitsSold: 7,
    revenueCents: 123_456,
    ...overrides,
  };
}

describe('ComboTable', () => {
  it('muestra cantidad y facturación por combo', () => {
    render(
      <ComboTable
        combos={[combo({ comboId: 'combo-1', name: 'Combo familiar', unitsSold: 7, revenueCents: 123_456 })]}
      />,
    );

    const fila = screen.getByText('Combo familiar').closest('tr')!;

    expect(fila.cells[1].textContent).toBe('7');
    // La facturación es plata: siempre vía formatMoneyFromCents, nunca el número crudo.
    expect(fila.cells[2].textContent).toBe('$ 1.234,56');
  });

  it('no tiene columna de plata resignada y explica por qué', () => {
    render(<ComboTable combos={[combo()]} />);

    const encabezados = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(encabezados.some((texto) => /resignad/i.test(texto ?? ''))).toBe(false);

    // La sección sí explica, en texto corrido, por qué no tiene esa columna.
    expect(screen.getByText(/resignad/i)).toBeInTheDocument();
  });

  it('con combos en null dice que no hay dato, sin mostrar ceros', () => {
    render(<ComboTable combos={null} />);

    expect(screen.getByText(/no hay dato/i)).toBeInTheDocument();
    // Ningún cero literal en ningún lado del documento: ni tabla ni celdas.
    expect(screen.queryByText('0')).toBeNull();
    expect(document.body.textContent).not.toMatch(/(?<![.,\d])0(?![.,\d])/);
  });

  it('distingue un período sin combos vendidos (array vacío) de un período sin dato (null)', () => {
    const { rerender } = render(<ComboTable combos={[]} />);

    // Array vacío: sí hay dato, es cero combos vendidos — se pinta la tabla con su estado vacío,
    // no el mensaje de "no hay dato".
    expect(screen.queryByText(/no hay dato/i)).toBeNull();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText(/no hay combos/i)).toBeInTheDocument();

    rerender(<ComboTable combos={null} />);

    expect(screen.getByText(/no hay dato/i)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
