import { describe, expect, it } from 'vitest';
import { applyOrderEvent } from './queue';
import type { OrderDto } from './types';

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'order-1',
    orderNumber: 1043,
    status: 'pending_acceptance',
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    subtotalCents: 1000,
    deliveryFeeCents: 200,
    discountTotalCents: 0,
    totalCents: 1200,
    etaMinMinutes: 20,
    etaMaxMinutes: 40,
    address: { formattedAddress: 'Calle Falsa 123', referenceNote: null },
    items: [],
    discounts: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('applyOrderEvent', () => {
  it('reemplaza el pedido existente conservando la posición', () => {
    const a = buildOrder({ id: 'a', status: 'pending_acceptance' });
    const b = buildOrder({ id: 'b', status: 'accepted' });
    const updatedB = { ...b, status: 'ready' as const };

    expect(applyOrderEvent([a, b], updatedB)).toEqual([a, updatedB]);
  });

  it('agrega un pedido nuevo al final', () => {
    const a = buildOrder({ id: 'a' });
    const c = buildOrder({ id: 'c', status: 'pending_acceptance' });

    expect(applyOrderEvent([a], c)).toEqual([a, c]);
  });

  it('saca del tablero un pedido que pasó a un estado terminal', () => {
    const a = buildOrder({ id: 'a' });
    const b = buildOrder({ id: 'b', status: 'accepted' });

    // Review Focus 2: delivered / rejected / cancelled / expired
    expect(applyOrderEvent([a, b], { ...b, status: 'delivered' })).toEqual([a]);
  });

  it.each(['rejected', 'cancelled', 'expired'] as const)(
    'también saca el pedido para el estado terminal "%s"',
    (status) => {
      const a = buildOrder({ id: 'a' });
      const b = buildOrder({ id: 'b', status: 'accepted' });

      expect(applyOrderEvent([a, b], { ...b, status })).toEqual([a]);
    },
  );

  it('saca del tablero un pedido que pasó a un estado que no es de cocina (pending_payment)', () => {
    const a = buildOrder({ id: 'a' });
    const b = buildOrder({ id: 'b', status: 'accepted' });

    expect(applyOrderEvent([a, b], { ...b, status: 'pending_payment' })).toEqual([a]);
  });

  it('ignora un evento terminal de un pedido que no estaba en la cola', () => {
    const a = buildOrder({ id: 'a' });
    const ghost = buildOrder({ id: 'ghost', status: 'delivered' });

    expect(applyOrderEvent([a], ghost)).toEqual([a]);
  });

  it('devuelve la misma referencia cuando ignora un evento terminal de un pedido ajeno', () => {
    const queue = [buildOrder({ id: 'a' })];
    const ghost = buildOrder({ id: 'ghost', status: 'rejected' });

    expect(applyOrderEvent(queue, ghost)).toBe(queue);
  });
});
