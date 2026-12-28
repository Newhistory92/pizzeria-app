import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExpenseList } from './expense-list';
import type { Expense } from '../../lib/finance/types';

function buildExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'expense-1',
    category: 'alquiler',
    amountCents: 50000,
    description: 'Alquiler de enero',
    date: '2026-01-05',
    ...overrides,
  };
}

describe('ExpenseList', () => {
  it('pide confirmación antes de borrar: no llama a onDelete hasta confirmar', () => {
    const onDelete = vi.fn();
    const expense = buildExpense();
    render(<ExpenseList expenses={[expense]} onEdit={vi.fn()} onDelete={onDelete} />);

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(screen.getByText(/no se puede deshacer/i)).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminación' }));
    expect(onDelete).toHaveBeenCalledWith(expense.id);
  });

  it('el botón "Volver" cancela la confirmación sin llamar a onDelete', () => {
    const onDelete = vi.fn();
    const expense = buildExpense();
    render(<ExpenseList expenses={[expense]} onEdit={vi.fn()} onDelete={onDelete} />);

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(screen.getByText(/no se puede deshacer/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(screen.queryByText(/no se puede deshacer/i)).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    // El botón "Eliminar" vuelve a estar disponible.
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeInTheDocument();
  });

  it('cada fila tiene su propio estado de confirmación, independiente de las demás', () => {
    const onDelete = vi.fn();
    const expenseA = buildExpense({ id: 'expense-a', description: 'Gasto A' });
    const expenseB = buildExpense({ id: 'expense-b', description: 'Gasto B' });
    render(<ExpenseList expenses={[expenseA, expenseB]} onEdit={vi.fn()} onDelete={onDelete} />);

    // Confirma el borrado de la fila A.
    const eliminarButtons = screen.getAllByRole('button', { name: 'Eliminar' });
    fireEvent.click(eliminarButtons[0]);

    // La fila A muestra el panel de aviso; la fila B sigue mostrando su
    // propio botón "Eliminar" sin confirmar nada.
    expect(screen.getByText(/no se puede deshacer/i)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Eliminar' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminación' }));
    expect(onDelete).toHaveBeenCalledWith('expense-a');
    expect(onDelete).not.toHaveBeenCalledWith('expense-b');
  });

  it('llama a onEdit con el gasto completo al tocar "Editar"', () => {
    const onEdit = vi.fn();
    const expense = buildExpense();
    render(<ExpenseList expenses={[expense]} onEdit={onEdit} onDelete={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    expect(onEdit).toHaveBeenCalledWith(expense);
  });

  it('muestra un mensaje cuando no hay gastos cargados', () => {
    render(<ExpenseList expenses={[]} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText(/no hay gastos cargados/i)).toBeInTheDocument();
  });
});
