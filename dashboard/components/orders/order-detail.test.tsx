import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse, delay } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { OrderDetail } from './order-detail';
import type { OrderDto, PricedItem } from '../../lib/orders/types';

const TOKEN = 't0k3n';
const ORDER_ID = 'order-1';

function buildHalf(overrides: Partial<PricedItem['halves'][number]> = {}) {
  return {
    half: 'full' as const,
    productId: 'product-1',
    productNameSnapshot: 'Muzzarella',
    priceCents: 1000,
    modifiers: [],
    ...overrides,
  };
}

function buildItem(overrides: Partial<PricedItem> = {}): PricedItem {
  return {
    sizeId: 'size-1',
    sizeNameSnapshot: 'Grande',
    crustId: 'crust-1',
    crustNameSnapshot: 'Masa a la piedra',
    quantity: 1,
    unitPriceCents: 1000,
    lineTotalCents: 1000,
    halves: [buildHalf()],
    ...overrides,
  };
}

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: ORDER_ID,
    orderNumber: 1043,
    status: 'accepted',
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    subtotalCents: 1000,
    deliveryFeeCents: 200,
    discountTotalCents: 0,
    totalCents: 1200,
    etaMinMinutes: 20,
    etaMaxMinutes: 40,
    address: { formattedAddress: 'Calle Falsa 123', referenceNote: null },
    items: [buildItem()],
    discounts: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function mockOrder(order: OrderDto) {
  server.use(http.get(`*/orders/${order.id}`, () => HttpResponse.json(order)));
}

function renderDetail(onClose = vi.fn(), actions: ReactNode = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <OrderDetail orderId={ORDER_ID} token={TOKEN} onClose={onClose} actions={actions} />
    </QueryClientProvider>,
  );
  return { onClose };
}

describe('OrderDetail', () => {
  it('muestra cada ítem con su tamaño y masa', async () => {
    mockOrder(buildOrder({ items: [buildItem({ sizeNameSnapshot: 'Grande', crustNameSnapshot: 'Masa a la piedra' })] }));
    renderDetail();

    expect(await screen.findByText('Grande · Masa a la piedra')).toBeInTheDocument();
  });

  it('muestra una pizza entera sin la etiqueta "Mitad:"', async () => {
    mockOrder(
      buildOrder({
        items: [
          buildItem({
            halves: [buildHalf({ half: 'full', productNameSnapshot: 'Muzzarella' })],
          }),
        ],
      }),
    );
    renderDetail();

    expect(await screen.findByText('Muzzarella')).toBeInTheDocument();
    expect(screen.queryByText(/Mitad:/)).not.toBeInTheDocument();
  });

  it('muestra las mitades con el nombre de cada producto', async () => {
    mockOrder(
      buildOrder({
        items: [
          buildItem({
            halves: [
              buildHalf({ half: 'left', productNameSnapshot: 'Muzzarella' }),
              buildHalf({ half: 'right', productNameSnapshot: 'Napolitana' }),
            ],
          }),
        ],
      }),
    );
    renderDetail();

    expect(await screen.findByText('Mitad: Muzzarella / Napolitana')).toBeInTheDocument();
  });

  it('ordena las mitades left-antes-que-right aunque el backend las mande al revés', async () => {
    // El backend ordena `order_item_halves` por `id asc` (un UUID v4
    // aleatorio, ver `orders.service.ts` / la migración de la tabla), que no
    // correlaciona con `half`: en producción puede llegar `right` antes que
    // `left`. Este fixture simula justamente ese caso — el array trae
    // primero la mitad derecha — para que el test deje de depender de que
    // el fixture ya venga "bien" ordenado.
    mockOrder(
      buildOrder({
        items: [
          buildItem({
            halves: [
              buildHalf({ half: 'right', productNameSnapshot: 'Napolitana' }),
              buildHalf({ half: 'left', productNameSnapshot: 'Muzzarella' }),
            ],
          }),
        ],
      }),
    );
    renderDetail();

    expect(await screen.findByText('Mitad: Muzzarella / Napolitana')).toBeInTheDocument();
  });

  it('muestra los ingredientes quitados y los extras, cada uno bajo la mitad que corresponde', async () => {
    mockOrder(
      buildOrder({
        items: [
          buildItem({
            halves: [
              buildHalf({
                half: 'left',
                productNameSnapshot: 'Muzzarella',
                modifiers: [
                  { kind: 'remove', optionId: null, ingredientId: 'ing-1', nameSnapshot: 'cebolla', priceCents: 0 },
                ],
              }),
              buildHalf({
                half: 'right',
                productNameSnapshot: 'Napolitana',
                modifiers: [
                  { kind: 'add', optionId: 'opt-1', ingredientId: null, nameSnapshot: 'Jamón', priceCents: 300 },
                ],
              }),
            ],
          }),
        ],
      }),
    );
    renderDetail();

    const leftHalf = (await screen.findByText('Muzzarella')).closest('li');
    const rightHalf = screen.getByText('Napolitana').closest('li');

    expect(leftHalf).toHaveTextContent('Sin cebolla');
    expect(leftHalf).not.toHaveTextContent('Extra: Jamón');
    expect(rightHalf).toHaveTextContent('Extra: Jamón');
    expect(rightHalf).not.toHaveTextContent('Sin cebolla');
  });

  it('muestra dirección y referencia', async () => {
    mockOrder(
      buildOrder({
        address: { formattedAddress: 'Calle Falsa 123', referenceNote: 'Portón negro' },
      }),
    );
    renderDetail();

    expect(await screen.findByText('Calle Falsa 123')).toBeInTheDocument();
    expect(screen.getByText('Portón negro')).toBeInTheDocument();
  });

  it('no muestra una línea de referencia vacía cuando referenceNote es null', async () => {
    mockOrder(buildOrder({ address: { formattedAddress: 'Calle Falsa 123', referenceNote: null } }));
    renderDetail();

    await screen.findByText('Calle Falsa 123');
    expect(screen.queryByTestId('order-detail-reference-note')).not.toBeInTheDocument();
  });

  it('muestra los descuentos aplicados y el total', async () => {
    mockOrder(
      buildOrder({
        discounts: [{ origin: 'coupon', labelSnapshot: 'Cupón BIENVENIDA', amountCents: 500 }],
        totalCents: 1700,
      }),
    );
    renderDetail();

    expect(await screen.findByText('Cupón BIENVENIDA')).toBeInTheDocument();
    expect(screen.getByText('$ -5')).toBeInTheDocument();
    expect(screen.getByText('$ 17')).toBeInTheDocument();
  });

  it('reusa OrderStatusChip para mostrar el estado', async () => {
    mockOrder(buildOrder({ status: 'ready' }));
    renderDetail();

    expect(await screen.findByText('Listo')).toBeInTheDocument();
  });

  it('muestra un estado de carga y después el detalle', async () => {
    server.use(
      http.get(`*/orders/${ORDER_ID}`, async () => {
        await delay(50);
        return HttpResponse.json(buildOrder());
      }),
    );
    renderDetail();

    expect(screen.getByText(/cargando/i)).toBeInTheDocument();
    expect(screen.queryByText('Calle Falsa 123')).not.toBeInTheDocument();

    expect(await screen.findByText('Calle Falsa 123')).toBeInTheDocument();
    expect(screen.queryByText(/cargando/i)).not.toBeInTheDocument();
  });

  it('renderiza las acciones recibidas en el slot de actions', async () => {
    mockOrder(buildOrder());
    renderDetail(vi.fn(), <button type="button">Aceptar</button>);

    await screen.findByText('Calle Falsa 123');
    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeInTheDocument();
  });

  it('llama a onClose al hacer click en cerrar', async () => {
    mockOrder(buildOrder());
    const { onClose } = renderDetail();

    const closeButton = await screen.findByRole('button', { name: /cerrar/i });
    closeButton.click();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
