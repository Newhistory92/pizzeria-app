import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MovementForm } from './movement-form';
import type { MovementFormInput } from './movement-form';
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

function renderizar(overrides: {
  ingredient?: StockIngredient;
  isPending?: boolean;
  error?: string | null;
} = {}) {
  const onSubmit = vi.fn<(input: MovementFormInput) => void>();
  const { rerender } = render(
    <MovementForm
      ingredient={overrides.ingredient ?? insumo()}
      onSubmit={onSubmit}
      isPending={overrides.isPending ?? false}
      error={overrides.error ?? null}
    />,
  );
  return { onSubmit, rerender };
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Cargar movimiento' }));
}

describe('MovementForm', () => {
  it('explica qué significa cada tipo de movimiento, y cambia la explicación al cambiar el tipo', () => {
    // Feedback de usuario real: sin esto, "Merma" y "Ajuste" no tienen forma
    // de distinguirse para alguien que no viene del vocabulario de inventario.
    renderizar();
    expect(screen.getByText(/entrada de stock por una compra/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'waste' } });
    expect(screen.getByText(/se rompió, se venció o se tiró/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'adjustment' } });
    expect(screen.getByText(/contaste el insumo y no coincide/i)).toBeInTheDocument();
  });

  it('el campo de precio solo aparece cuando el tipo es compra', () => {
    renderizar();
    expect(screen.getByLabelText('Costo por unidad')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'waste' } });
    expect(screen.queryByLabelText('Costo por unidad')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'purchase' } });
    expect(screen.getByLabelText('Costo por unidad')).toBeInTheDocument();
  });

  it('no deja enviar una merma sin motivo', () => {
    const { onSubmit } = renderizar();
    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'waste' } });
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '2' } });

    submit();

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('El motivo es obligatorio.')).toBeInTheDocument();
  });

  it('no deja enviar una cantidad cero', () => {
    const { onSubmit } = renderizar();
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '0' } });

    submit();

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/inválida/i);
  });

  it('rechaza una cantidad con más de 3 decimales antes de enviar', () => {
    const { onSubmit } = renderizar();
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '1,2345' } });

    submit();

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/inválida/i);
  });

  it('acepta "1,5" y lo manda como 1.5', () => {
    const { onSubmit } = renderizar();
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '1,5' } });

    submit();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ type: 'purchase', quantity: 1.5 });
  });

  it('en merma manda la cantidad en negativo y en compra en positivo', () => {
    const { onSubmit } = renderizar();

    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'waste' } });
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'se rompió' } });
    submit();

    expect(onSubmit).toHaveBeenLastCalledWith({ type: 'waste', quantity: -3, reason: 'se rompió' });

    onSubmit.mockClear();

    fireEvent.change(screen.getByLabelText('Tipo de movimiento'), { target: { value: 'purchase' } });
    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '3' } });
    // El motivo tipeado para la merma anterior no se descarta al cambiar de
    // tipo (sólo el precio se descarta al SALIR de "compra", por brief) —
    // acá se lo vacía a mano para que este submit quede sin `reason`.
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: '' } });
    submit();

    expect(onSubmit).toHaveBeenLastCalledWith({ type: 'purchase', quantity: 3 });
  });

  it('Finding 2 (ronda final): una compra a precio "0" se manda con unitCostCents: 0, no omitido', () => {
    const { onSubmit } = renderizar();

    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Costo por unidad'), { target: { value: '0' } });
    submit();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const sent = onSubmit.mock.calls[0][0];
    expect(sent).toHaveProperty('unitCostCents', 0);
    expect(sent.unitCostCents).not.toBeUndefined();
  });

  it('muestra el mensaje de error del backend sin vaciar el formulario', () => {
    const { rerender } = renderizar({ error: null });

    fireEvent.change(screen.getByLabelText('Cantidad'), { target: { value: '5' } });

    rerender(
      <MovementForm
        ingredient={insumo()}
        onSubmit={vi.fn()}
        isPending={false}
        error="quantity admite hasta 3 decimales como máximo"
      />,
    );

    expect(screen.getByText('quantity admite hasta 3 decimales como máximo')).toBeInTheDocument();
    expect(screen.getByLabelText('Cantidad')).toHaveValue('5');
  });
});
