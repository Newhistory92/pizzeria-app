import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ProductIngredientsSection, validateIngredientRows } from './product-ingredients-section';
import type { IngredientRowState, ProductIngredientsSectionProps } from './product-ingredients-section';
import type { IngredientOption } from '../../lib/products/types';

const ACTIVE_SIZES: ProductIngredientsSectionProps['activeSizes'] = [
  { sizeId: 'size-chica', sizeName: 'Chica' },
  { sizeId: 'size-grande', sizeName: 'Grande' },
];

function buildRow(overrides: Partial<IngredientRowState> = {}): IngredientRowState {
  return {
    ingredientId: 'ing-1',
    ingredientName: 'Muzzarella',
    unit: 'kg',
    visibleToCustomer: true,
    quantityTextBySizeId: {},
    errorBySizeId: {},
    ...overrides,
  };
}

/**
 * `ProductIngredientsSection` es controlado (`rows`/`onChange`), igual que
 * el resto del editor — este host sólo refleja `onChange` de vuelta en
 * `rows` para poder ejercitar el componente con eventos reales de usuario,
 * mismo patrón que `EditorHost` en `product-editor.test.tsx`.
 */
function Harness({
  initialRows,
  activeSizes = ACTIVE_SIZES,
  ingredientOptions = [],
  disabled = false,
  onRowsChange,
}: {
  initialRows: IngredientRowState[];
  activeSizes?: ProductIngredientsSectionProps['activeSizes'];
  ingredientOptions?: IngredientOption[];
  disabled?: boolean;
  onRowsChange?: (rows: IngredientRowState[]) => void;
}) {
  const [rows, setRows] = useState(initialRows);
  return (
    <ProductIngredientsSection
      rows={rows}
      activeSizes={activeSizes}
      ingredientOptions={ingredientOptions}
      disabled={disabled}
      onChange={(next) => {
        setRows(next);
        onRowsChange?.(next);
      }}
    />
  );
}

describe('ProductIngredientsSection', () => {
  it('muestra una columna de cantidad por tamaño activo, con la unidad del insumo', () => {
    render(
      <Harness
        initialRows={[buildRow({ quantityTextBySizeId: { 'size-chica': '0,2', 'size-grande': '0,4' } })]}
      />,
    );

    expect(screen.getByLabelText('Cantidad Muzzarella Chica')).toHaveValue('0,2');
    expect(screen.getByLabelText('Cantidad Muzzarella Grande')).toHaveValue('0,4');
    expect(screen.getAllByText('kg')).toHaveLength(2);
  });

  it('agregar un ingrediente desde el select suma una fila con celdas vacías', () => {
    const onRowsChange = vi.fn();
    render(
      <Harness
        initialRows={[]}
        ingredientOptions={[{ id: 'ing-1', name: 'Muzzarella', unit: 'kg' }]}
        onRowsChange={onRowsChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('+ agregar ingrediente'), { target: { value: 'ing-1' } });

    expect(onRowsChange).toHaveBeenCalledWith([
      {
        ingredientId: 'ing-1',
        ingredientName: 'Muzzarella',
        unit: 'kg',
        visibleToCustomer: true,
        quantityTextBySizeId: {},
        errorBySizeId: {},
      },
    ]);
    expect(screen.getByLabelText('Cantidad Muzzarella Chica')).toHaveValue('');
    expect(screen.getByLabelText('Cantidad Muzzarella Grande')).toHaveValue('');
  });

  it('el select no ofrece los ingredientes que ya están en la receta', () => {
    render(
      <Harness
        initialRows={[buildRow({ ingredientId: 'ing-1', ingredientName: 'Muzzarella' })]}
        ingredientOptions={[
          { id: 'ing-1', name: 'Muzzarella', unit: 'kg' },
          { id: 'ing-2', name: 'Jamón', unit: 'kg' },
        ]}
      />,
    );

    const select = screen.getByLabelText('+ agregar ingrediente') as HTMLSelectElement;
    const values = Array.from(select.options)
      .map((option) => option.value)
      .filter(Boolean);
    expect(values).toEqual(['ing-2']);
  });

  it('quitar una fila la saca de la receta', () => {
    const onRowsChange = vi.fn();
    render(
      <Harness
        initialRows={[
          buildRow({ ingredientId: 'ing-1', ingredientName: 'Muzzarella' }),
          buildRow({ ingredientId: 'ing-2', ingredientName: 'Jamón' }),
        ]}
        onRowsChange={onRowsChange}
      />,
    );

    fireEvent.click(screen.getByLabelText('Quitar Muzzarella de la receta'));

    expect(onRowsChange).toHaveBeenCalledWith([expect.objectContaining({ ingredientId: 'ing-2' })]);
    expect(screen.queryByText('Muzzarella')).not.toBeInTheDocument();
    expect(screen.getByText('Jamón')).toBeInTheDocument();
  });

  it('el checkbox de visibilidad es uno por ingrediente, no por tamaño', () => {
    render(<Harness initialRows={[buildRow()]} />);

    // Dos tamaños activos (`ACTIVE_SIZES`), un solo checkbox para la fila.
    expect(screen.getAllByLabelText('Visible para el cliente: Muzzarella')).toHaveLength(1);
  });

  it('marca error en la celda cuya cantidad no parsea', () => {
    render(<Harness initialRows={[buildRow()]} activeSizes={[ACTIVE_SIZES[0]]} />);

    fireEvent.change(screen.getByLabelText('Cantidad Muzzarella Chica'), { target: { value: '0.200' } });

    expect(screen.getByText('Cantidad inválida.')).toBeInTheDocument();
  });

  it('marca error en la celda vacía de un tamaño activo', () => {
    const row = buildRow({ quantityTextBySizeId: { 'size-chica': '' } });

    const { hasInvalid, rows } = validateIngredientRows([row], [{ sizeId: 'size-chica' }]);

    expect(hasInvalid).toBe(true);
    expect(rows[0].errorBySizeId['size-chica']).toBeTruthy();
  });

  it('no muestra ninguna fila cuando la receta está vacía', () => {
    render(<Harness initialRows={[]} />);

    expect(screen.queryByLabelText(/^Cantidad /)).not.toBeInTheDocument();
    expect(screen.queryByText(/Visible para el cliente/)).not.toBeInTheDocument();
  });
});
