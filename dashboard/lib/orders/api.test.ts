import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../test/msw/server';
import {
  assignRider,
  cancelOrder,
  fetchKitchenQueue,
  fetchOrderHistory,
  markReady,
} from './api';
import type { OrderDto } from './types';

const TOKEN = 't0k3n';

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

describe('fetchKitchenQueue', () => {
  it('pide la cola de cocina con el token', async () => {
    let authHeader: string | null = null;
    const order = buildOrder();
    server.use(
      http.get('*/admin/orders', ({ request }) => {
        authHeader = request.headers.get('authorization');
        return HttpResponse.json([order]);
      }),
    );

    await expect(fetchKitchenQueue(TOKEN)).resolves.toEqual([order]);
    expect(authHeader).toBe(`Bearer ${TOKEN}`);
  });
});

describe('fetchOrderHistory', () => {
  it('arma el query string del historial solo con los filtros presentes', async () => {
    let capturedUrl = '';
    server.use(
      http.get('*/admin/orders/history', ({ request }) => {
        capturedUrl = request.url;
        return HttpResponse.json({ orders: [], total: 0 });
      }),
    );

    await fetchOrderHistory(TOKEN, {
      statuses: ['delivered', 'rejected'],
      from: '2026-12-01',
      limit: 20,
      offset: 40,
    });

    expect(capturedUrl).toContain(
      '/admin/orders/history?status=delivered%2Crejected&from=2026-12-01&limit=20&offset=40',
    );
  });
});

describe('cancelOrder', () => {
  it('manda el motivo al cancelar', async () => {
    let capturedBody: unknown = null;
    const order = buildOrder({ status: 'cancelled' });
    server.use(
      http.post('*/admin/orders/:id/cancel', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(order);
      }),
    );

    await expect(cancelOrder(TOKEN, 'order-1', 'sin stock')).resolves.toEqual(order);
    expect(capturedBody).toEqual({ reason: 'sin stock' });
  });
});

describe('markReady', () => {
  it('propaga el mensaje del backend en un 409 de transición', async () => {
    server.use(
      http.post('*/admin/orders/:id/ready', () =>
        HttpResponse.json(
          { message: 'No se puede pasar de "ready" a "ready"' },
          { status: 409 },
        ),
      ),
    );

    await expect(markReady(TOKEN, 'order-1')).rejects.toMatchObject({
      status: 409,
      message: 'No se puede pasar de "ready" a "ready"',
    });
  });
});

describe('assignRider', () => {
  it('devuelve void en las acciones que responden { ok: true }', async () => {
    server.use(
      http.post('*/admin/orders/:id/assign-rider', () => HttpResponse.json({ ok: true })),
    );

    await expect(assignRider(TOKEN, 'order-1', 'rider-1')).resolves.toBeUndefined();
  });
});
