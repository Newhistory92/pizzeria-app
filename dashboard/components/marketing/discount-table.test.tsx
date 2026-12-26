import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DiscountTable } from './discount-table';
import type { MarketingSummaryRow } from '../../lib/marketing/types';

/** Construye una `MarketingSummaryRow` de prueba, con overrides puntuales. */
function fila(overrides: Partial<MarketingSummaryRow> = {}): MarketingSummaryRow {
  return {
    kind: 'promotion',
    sourceId: 'promo-1',
    name: 'Promo verano',
    active: true,
    resignedCents: 10_000,
    orderCount: 3,
    lifetimeUsed: null,
    usageLimitTotal: null,
    ...overrides,
  };
}

describe('DiscountTable', () => {
  it('muestra el consumido de vida sólo en los cupones', () => {
    render(
      <DiscountTable
        rows={[
          fila({ kind: 'coupon', sourceId: 'cup-1', name: 'DESC10', lifetimeUsed: 5, usageLimitTotal: 10 }),
          fila({ kind: 'promotion', sourceId: 'promo-1', name: 'Promo verano' }),
        ]}
        onEdit={vi.fn()}
      />,
    );

    const filaCupon = screen.getByText('DESC10').closest('tr');
    const filaPromo = screen.getByText('Promo verano').closest('tr');

    expect(filaCupon?.cells[4].textContent).toBe('5 de 10');
    // La columna de vida no aplica fuera de cupones — vacía, no un guion ni un cero.
    expect(filaPromo?.cells[4].textContent).toBe('');
  });

  it('etiqueta la fila de cotización respetada y no la hace clickeable', () => {
    const onEdit = vi.fn();
    render(
      <DiscountTable
        rows={[
          fila({
            kind: 'quote_honor',
            sourceId: null,
            name: '',
            active: null,
            lifetimeUsed: null,
            usageLimitTotal: null,
          }),
        ]}
        onEdit={onEdit}
      />,
    );

    const texto = screen.getByText('Cotización respetada');
    const tr = texto.closest('tr');

    fireEvent.click(texto);

    expect(onEdit).not.toHaveBeenCalled();
    expect(tr).not.toHaveAttribute('tabindex');
    // Sin indicador de activo/inactivo: esta fila no es una entidad.
    expect(tr?.cells[1].textContent).toBe('');
  });

  it('llama onEdit con la fila al tocar una promo', () => {
    const onEdit = vi.fn();
    const row = fila({ kind: 'promotion', sourceId: 'promo-9', name: 'Promo verano' });
    render(<DiscountTable rows={[row]} onEdit={onEdit} />);

    fireEvent.click(screen.getByText('Promo verano'));

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(row);
  });

  it('distingue visualmente promo, cupón y premio', () => {
    render(
      <DiscountTable
        rows={[
          fila({ kind: 'promotion', sourceId: 'promo-1', name: 'Promo verano' }),
          fila({ kind: 'coupon', sourceId: 'cup-1', name: 'DESC10' }),
          fila({ kind: 'loyalty_reward', sourceId: 'reward-1', name: 'Premio 10 sellos' }),
        ]}
        onEdit={vi.fn()}
      />,
    );

    const claseP = screen.getByText('Promo').className;
    const claseC = screen.getByText('Cupón').className;
    const claseR = screen.getByText('Premio').className;

    expect(claseP).not.toBe(claseC);
    expect(claseP).not.toBe(claseR);
    expect(claseC).not.toBe(claseR);
  });

  it('muestra un estado vacío cuando no hay filas', () => {
    render(<DiscountTable rows={[]} onEdit={vi.fn()} />);

    expect(screen.getByText(/no hay descuentos/i)).toBeInTheDocument();
  });

  it('formatea la plata resignada con formatMoneyFromCents', () => {
    render(
      <DiscountTable
        rows={[fila({ kind: 'promotion', sourceId: 'promo-1', name: 'Promo verano', resignedCents: 123_456 })]}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByText('$ 1.234,56')).toBeInTheDocument();
  });

  it('avisa a onEdit al activar una fila clickeable con el teclado', () => {
    const onEdit = vi.fn();
    const row = fila({ kind: 'coupon', sourceId: 'cup-1', name: 'DESC10' });
    render(<DiscountTable rows={[row]} onEdit={onEdit} />);

    const tr = screen.getByText('DESC10').closest('tr')!;
    fireEvent.keyDown(tr, { key: 'Enter' });

    expect(onEdit).toHaveBeenCalledWith(row);
  });
});
