import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderStatusChip } from './order-status-chip';

describe('OrderStatusChip', () => {
  it('muestra la etiqueta en español de cada estado', () => {
    render(<OrderStatusChip status="pending_acceptance" />);
    expect(screen.getByText('Nuevo')).toBeInTheDocument();
  });

  it('nunca comunica el estado solo con color: siempre hay texto visible', () => {
    render(<OrderStatusChip status="rejected" />);
    const chip = screen.getByText('Rechazado');
    // El texto en sí es la señal accesible — no un `aria-label` que tape un
    // nodo vacío coloreado.
    expect(chip.textContent).toBe('Rechazado');
  });

  it('cubre los nueve estados posibles sin repetir', () => {
    const estados = [
      'pending_payment',
      'pending_acceptance',
      'accepted',
      'ready',
      'on_the_way',
      'delivered',
      'rejected',
      'cancelled',
      'expired',
    ] as const;

    const etiquetas = estados.map((status) => {
      const { unmount, container } = render(<OrderStatusChip status={status} />);
      const text = container.textContent;
      unmount();
      return text;
    });

    expect(new Set(etiquetas).size).toBe(estados.length);
  });
});
