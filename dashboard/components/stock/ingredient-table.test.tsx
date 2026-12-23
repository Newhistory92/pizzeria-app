import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IngredientTable } from './ingredient-table';
import type { StockIngredient } from '../../lib/stock/types';

/** Construye un `StockIngredient` de prueba, con overrides puntuales. */
function insumo(overrides: Partial<StockIngredient> = {}): StockIngredient {
  return {
    ingredientId: 'ing-1',
    name: 'Harina',
    unit: 'kg',
    stockQuantity: '10.000',
    minStock: '2.000',
    belowMinimum: false,
    costPerUnitCents: 150_00,
    lastPurchaseCostCents: 150_00,
    archived: false,
    unitLocked: false,
    ...overrides,
  };
}

function renderizar(ingredients: StockIngredient[], selectedId: string | null = null) {
  const onSelect = vi.fn();
  render(<IngredientTable ingredients={ingredients} selectedId={selectedId} onSelect={onSelect} />);
  return { onSelect };
}

describe('IngredientTable', () => {
  it('marca la fila de un insumo por debajo del mínimo', () => {
    renderizar([insumo({ belowMinimum: true, stockQuantity: '1.000', minStock: '2.000' })]);

    const fila = screen.getByText('Harina').closest('tr');

    expect(fila?.className).toContain('color-warning');
    expect(fila?.className).not.toContain('color-danger');
  });

  it('marca distinto la fila de un insumo con existencia negativa y explica que hay que cargar un ajuste', () => {
    // Una existencia negativa implica estar por debajo del mínimo también —
    // el test fija que el estado NEGATIVO (el más grave) gana la pintura de
    // la fila, sin que belowMinimum alcance a aplicar el amarillo.
    renderizar([insumo({ belowMinimum: true, stockQuantity: '-3.000', minStock: '2.000' })]);

    const fila = screen.getByText('Harina').closest('tr');

    expect(fila?.className).toContain('color-danger');
    expect(fila?.className).not.toContain('color-warning');
    // Pasada de textos (feedback de usuario): el cartel tiene que decir QUÉ
    // hacer (cargar un ajuste), no sólo que "algo está desactualizado".
    expect(screen.getByText(/existencia negativa/i)).toBeInTheDocument();
    expect(screen.getByText(/cargá un ajuste/i)).toBeInTheDocument();
  });

  it('marca el insumo cuya última compra no coincide con el costo de referencia, mostrando ambos montos', () => {
    renderizar([insumo({ costPerUnitCents: 15_000, lastPurchaseCostCents: 18_000 })]);

    // Pasada de textos: el cartel tiene que mostrar los dos números en
    // disputa, no sólo decir "desactualizado" sin más contexto. Un solo
    // regex sobre todo el texto del cartel — "$ 150" sola también aparece en
    // la celda de costo de al lado, así que buscarla suelta encuentra dos
    // elementos.
    expect(screen.getByText(/costo desactualizado.*pagaste \$\s?180.*referencia \$\s?150/i)).toBeInTheDocument();
  });

  it('no marca diferencia de costo cuando lastPurchaseCostCents es null', () => {
    renderizar([
      insumo({ ingredientId: 'ing-1', name: 'Harina', costPerUnitCents: 15_000, lastPurchaseCostCents: null }),
      insumo({ ingredientId: 'ing-2', name: 'Muzzarella', costPerUnitCents: 20_000, lastPurchaseCostCents: 20_000 }),
    ]);

    // Ni el insumo que nunca tuvo compra (null) ni el que coincide con el
    // costo de referencia muestran la marca — null NUNCA se trata como "una
    // diferencia" por comparación directa.
    expect(screen.queryByText(/costo desactualizado/i)).not.toBeInTheDocument();
  });

  it('muestra cantidades y precios con formato es-AR', () => {
    renderizar([
      insumo({
        stockQuantity: '12.500',
        minStock: '2.000',
        costPerUnitCents: 123_456,
        lastPurchaseCostCents: 123_456,
      }),
    ]);

    expect(screen.getByText('12,5')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('$ 1.234,56')).toBeInTheDocument();
  });

  it('avisa a onSelect con el id al tocar una fila', () => {
    const { onSelect } = renderizar([insumo({ ingredientId: 'ing-42', name: 'Harina' })]);

    fireEvent.click(screen.getByText('Harina'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('ing-42');
  });
});
