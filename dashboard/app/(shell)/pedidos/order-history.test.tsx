import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { server } from '../../../test/msw/server';
import type { OrderDto, OrderHistoryPage } from '../../../lib/orders/types';
import { OrderHistory } from './order-history';

const TOKEN = 't0k3n';

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'order-1',
    orderNumber: 1043,
    status: 'delivered',
    paymentMethod: 'cash',
    paymentStatus: 'approved',
    subtotalCents: 1000,
    deliveryFeeCents: 200,
    discountTotalCents: 0,
    totalCents: 1200,
    etaMinMinutes: 20,
    etaMaxMinutes: 40,
    address: { formattedAddress: 'Calle Falsa 123', referenceNote: null },
    items: [],
    discounts: [],
    createdAt: '2026-12-14T15:30:00.000Z',
    ...overrides,
  };
}

/** Última URL real que recibió `/admin/orders/history`, para inspeccionar su query string tal cual viajó. */
let lastRequestUrl: URL | null = null;

function mockHistory(page: OrderHistoryPage) {
  server.use(
    http.get('*/admin/orders/history', ({ request }) => {
      lastRequestUrl = new URL(request.url);
      return HttpResponse.json(page);
    }),
  );
}

function mockOrder(order: OrderDto) {
  server.use(http.get(`*/orders/${order.id}`, () => HttpResponse.json(order)));
}

function renderHistory() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <OrderHistory token={TOKEN} role="admin" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  lastRequestUrl = null;
});

afterEach(() => {
  server.resetHandlers();
});

describe('OrderHistory', () => {
  it('lista los pedidos con su estado, fecha y total', async () => {
    mockHistory({
      orders: [buildOrder({ id: 'a', orderNumber: 1043, status: 'delivered', totalCents: 1200 })],
      total: 1,
    });
    renderHistory();

    expect(await screen.findByText('#1043')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('Entregado')).toBeInTheDocument();
    expect(within(table).getByText('$ 12')).toBeInTheDocument();
    expect(screen.queryByText(/no se encontraron pedidos/i)).not.toBeInTheDocument();
  });

  it('filtra por estado con los chips', async () => {
    mockHistory({ orders: [], total: 0 });
    renderHistory();

    await waitFor(() => expect(lastRequestUrl).not.toBeNull());
    expect(lastRequestUrl!.searchParams.get('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Entregado' }));

    await waitFor(() => expect(lastRequestUrl!.searchParams.get('status')).toBe('delivered'));
  });

  it('manda las fechas como días comerciales sin recalcularlas', async () => {
    mockHistory({ orders: [], total: 0 });
    renderHistory();
    await waitFor(() => expect(lastRequestUrl).not.toBeNull());

    const desde = screen.getByLabelText('Desde');
    const hasta = screen.getByLabelText('Hasta');

    fireEvent.change(desde, { target: { value: '2026-12-14' } });
    await waitFor(() => expect(lastRequestUrl!.searchParams.get('from')).toBe('2026-12-14'));

    fireEvent.change(hasta, { target: { value: '2026-12-14' } });
    await waitFor(() => {
      expect(lastRequestUrl!.searchParams.get('from')).toBe('2026-12-14');
      expect(lastRequestUrl!.searchParams.get('to')).toBe('2026-12-14');
    });

    // Review Focus 5: nunca un ISO con hora, nunca corrido por el huso del navegador.
    expect(lastRequestUrl!.search).toContain('from=2026-12-14');
    expect(lastRequestUrl!.search).toContain('to=2026-12-14');
  });

  it('pagina con limit y offset', async () => {
    mockHistory({
      orders: Array.from({ length: 50 }, (_, i) => buildOrder({ id: `o${i}`, orderNumber: 1000 + i })),
      total: 120,
    });
    renderHistory();

    await waitFor(() => expect(lastRequestUrl!.searchParams.get('offset')).toBe('0'));
    expect(lastRequestUrl!.searchParams.get('limit')).toBe('50');

    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));

    await waitFor(() => expect(lastRequestUrl!.searchParams.get('offset')).toBe('50'));
  });

  it('muestra un vacío explicativo cuando no hay resultados', async () => {
    mockHistory({ orders: [], total: 0 });
    renderHistory();

    expect(await screen.findByText(/no se encontraron pedidos/i)).toBeInTheDocument();
  });

  it('abre el detalle desde una fila', async () => {
    const order = buildOrder({ id: 'a', orderNumber: 1043 });
    mockHistory({ orders: [order], total: 1 });
    mockOrder(order);
    renderHistory();

    const fila = await screen.findByRole('button', { name: 'Pedido #1043' });
    fireEvent.click(fila);

    expect(await screen.findByText('Pedido #1043')).toBeInTheDocument();
    expect(await screen.findByText('Calle Falsa 123')).toBeInTheDocument();
  });

  /**
   * Revisión final (Important, finding 4a): `OrderActions` dentro del
   * detalle de esta pestaña no tenía `onAssignRider` — el mismo agujero que
   * la Task 11 ya había cerrado para el tablero embebido, solo que acá se
   * pasó por alto. Mismo test que `pedidos.test.tsx`: el botón de la fila
   * correcta tiene que abrir el diálogo para SU pedido.
   */
  it('"Asignar repartidor" desde el detalle del historial abre el diálogo para el pedido correcto', async () => {
    const order = buildOrder({ id: 'r1', orderNumber: 3001, status: 'ready' });
    mockHistory({ orders: [order], total: 1 });
    mockOrder(order);
    server.use(http.get('*/admin/riders', () => HttpResponse.json([])));
    renderHistory();

    const fila = await screen.findByRole('button', { name: 'Pedido #3001' });
    fireEvent.click(fila);

    const asignar = await screen.findByRole('button', { name: 'Asignar repartidor' });
    fireEvent.click(asignar);

    expect(await screen.findByText('Asignar repartidor al pedido #3001')).toBeInTheDocument();
  });

  /**
   * Revisión final (Important, finding 4b): antes de que `useOrderAction`
   * invalidara `['order', orderId]`/`['order-history']`, una acción
   * tomada desde el detalle del historial (p. ej. "Aceptar") dejaba la
   * propia fila y los botones del detalle obsoletos — parecía que la
   * acción había fallado en silencio. Este test prueba el efecto real
   * sobre lo renderizado: tras aceptar, el botón "Aceptar" (de
   * `pending_acceptance`) desaparece del detalle y la fila muestra el
   * nuevo estado.
   */
  it('una acción tomada desde el detalle del historial actualiza lo renderizado después de resolver', async () => {
    const order = buildOrder({ id: 'p1', orderNumber: 4001, status: 'pending_acceptance' });
    const accepted = { ...order, status: 'accepted' as const };
    mockHistory({ orders: [order], total: 1 });
    mockOrder(order);
    server.use(http.post('*/admin/orders/p1/accept', () => HttpResponse.json(accepted)));
    renderHistory();

    const fila = await screen.findByRole('button', { name: 'Pedido #4001' });
    fireEvent.click(fila);

    const aceptar = await screen.findByRole('button', { name: 'Aceptar' });

    // Tras aceptar, las consultas invalidadas por `useOrderAction`
    // (`['order', 'p1']` Y, por prefijo, `['order-history', ...]`) tienen
    // que devolver el pedido ya aceptado: `OrderActions`, acá, recibe su
    // `order` desde la LISTA del historial (`openOrder`), no desde la
    // consulta propia de `OrderDetail` — así que, sin invalidar también
    // `order-history`, el botón "Aceptar" seguiría mostrándose aunque el
    // detalle se hubiera refrescado.
    server.use(
      http.get('*/orders/p1', () => HttpResponse.json(accepted)),
      http.get('*/admin/orders/history', () => HttpResponse.json({ orders: [accepted], total: 1 })),
    );
    fireEvent.click(aceptar);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Aceptar' })).not.toBeInTheDocument());
    // El chip de estado del detalle (no el de la tabla, por las dudas)
    // refleja el nuevo estado — en su propia `waitFor`, porque las dos
    // consultas invalidadas (`['order', orderId]` y `['order-history']`)
    // se refrescan de forma independiente y pueden resolver en ticks
    // distintos.
    const detailPanel = screen.getByRole('button', { name: 'Cerrar' }).closest('div')!.parentElement!;
    await waitFor(() => expect(within(detailPanel).getByText('En cocina')).toBeInTheDocument());
  });
});
