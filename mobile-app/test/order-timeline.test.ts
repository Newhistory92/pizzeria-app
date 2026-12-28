import {
  estimatedWindow,
  isLiveOrder,
  isRunningLate,
  statusHeadline,
  trackingSteps,
} from '@/lib/orders/timeline';
import type { OrderDto, OrderStatus } from '@/types/api';

/**
 * Task 4 de la rebanada 3 (seguimiento): pasos de tracking, ventana de
 * tiempo estimado y titulares de estado a partir del `OrderDto` con
 * `statusHistory` (Task 1/2 de esta misma rebanada, ya mergeadas).
 *
 * `createdAt` 19:00, `accepted` 19:45, zona 10–20 min — los valores exactos
 * que usa el brief para la ventana estimada.
 */
const BASE_ORDER: OrderDto = {
  id: 'ord-1',
  orderNumber: 1043,
  status: 'pending_acceptance',
  paymentMethod: 'cash',
  paymentStatus: 'approved',
  subtotalCents: 572000,
  deliveryFeeCents: 160000,
  discountTotalCents: 0,
  totalCents: 632000,
  etaMinMinutes: 10,
  etaMaxMinutes: 20,
  address: { formattedAddress: 'Av. Siempre Viva 742', referenceNote: null },
  discounts: [],
  createdAt: '2026-12-28T19:00:00-03:00',
  deliveryCode: 'AB12',
  statusHistory: [],
  rating: null,
};

/** Hora `at` de cada estado cuando aparece en el historial armado a mano. */
const STATUS_AT: Partial<Record<OrderStatus, string>> = {
  pending_acceptance: '2026-12-28T19:00:00-03:00',
  accepted: '2026-12-28T19:45:00-03:00',
  ready: '2026-12-28T19:50:00-03:00',
  on_the_way: '2026-12-28T20:00:00-03:00',
  delivered: '2026-12-28T20:20:00-03:00',
};

function order(statuses: OrderStatus[]): OrderDto {
  return {
    ...BASE_ORDER,
    status: statuses[statuses.length - 1],
    statusHistory: statuses.map((status) => ({ status, at: STATUS_AT[status]! })),
  };
}

/** Review Focus 3: la fila de `accepted` tiene una hora que no se puede parsear. */
function orderConHoraRota(): OrderDto {
  return {
    ...BASE_ORDER,
    status: 'accepted',
    statusHistory: [
      { status: 'pending_acceptance', at: STATUS_AT.pending_acceptance! },
      { status: 'accepted', at: 'no-es-una-fecha' },
    ],
  };
}

describe('trackingSteps', () => {
  it('prende confirmado y en camino, y deja entregado apagado', () => {
    const steps = trackingSteps(order(['pending_acceptance', 'accepted', 'ready', 'on_the_way']));
    expect(steps.map((s) => [s.key, s.done])).toEqual([
      ['confirmado', true],
      ['en_camino', true],
      ['entregado', false],
    ]);
  });

  it('no muestra ready como paso propio', () => {
    expect(trackingSteps(order(['pending_acceptance', 'accepted', 'ready'])).map((s) => s.key)).toEqual([
      'confirmado',
      'en_camino',
      'entregado',
    ]);
    expect(trackingSteps(order(['pending_acceptance', 'accepted', 'ready']))[1].done).toBe(false);
  });

  it('un paso prendido por un estado posterior no se cuelga la hora de otro', () => {
    // Review Focus 2: pedido entregado al que le falta la fila on_the_way.
    const steps = trackingSteps(order(['pending_acceptance', 'accepted', 'delivered']));
    expect(steps[1]).toMatchObject({ key: 'en_camino', done: true, at: null });
    expect(steps[2].done).toBe(true);
  });

  it('una hora que no se puede parsear no rompe: el paso queda sin hora', () => {
    // Review Focus 3.
    const steps = trackingSteps(orderConHoraRota());
    expect(steps[0].done).toBe(true);
    expect(steps[0].at).toBeNull();
  });
});

describe('estimatedWindow', () => {
  it('no hay ventana de tiempo estimado antes de que el local confirme', () => {
    expect(estimatedWindow(order(['pending_acceptance']))).toBeNull();
  });

  it('la ventana se cuenta desde la confirmación, no desde que el cliente pidió', () => {
    // created_at 19:00, accepted 19:45, zona 10–20 min.
    expect(estimatedWindow(order(['pending_acceptance', 'accepted']))).toEqual({
      fromLabel: '19:55',
      toLabel: '20:05',
    });
  });

  it('sin fila accepted no se inventa un ancla', () => {
    expect(estimatedWindow(order(['pending_acceptance', 'on_the_way']))).toBeNull();
  });
});

describe('isRunningLate', () => {
  it('está demorado una vez pasada la hora de arriba, y no antes', () => {
    const o = order(['pending_acceptance', 'accepted']);
    expect(isRunningLate(o, new Date('2026-12-28T20:04:00-03:00'))).toBe(false);
    expect(isRunningLate(o, new Date('2026-12-28T20:06:00-03:00'))).toBe(true);
  });

  it('un pedido entregado nunca está demorado', () => {
    expect(
      isRunningLate(
        order(['pending_acceptance', 'accepted', 'on_the_way', 'delivered']),
        new Date('2026-12-28T23:00:00-03:00'),
      ),
    ).toBe(false);
  });
});

describe('statusHeadline', () => {
  it('el titular de ready es el mismo que el de accepted', () => {
    expect(statusHeadline('ready')).toBe('El local está preparando tu pedido.');
    expect(statusHeadline('ready')).toBe(statusHeadline('accepted'));
  });
});

describe('isLiveOrder', () => {
  it('sólo están vivos los estados entre pending_acceptance y on_the_way', () => {
    expect(
      (['pending_acceptance', 'accepted', 'ready', 'on_the_way'] satisfies OrderStatus[]).every(isLiveOrder),
    ).toBe(true);
    expect(
      (['pending_payment', 'delivered', 'rejected', 'cancelled', 'expired'] satisfies OrderStatus[]).some(
        isLiveOrder,
      ),
    ).toBe(false);
  });
});
