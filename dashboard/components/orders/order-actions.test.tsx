import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { useEffect } from 'react';
import { server } from '../../test/msw/server';
import { OrderActions } from './order-actions';
import { OrderActionProvider, useSharedOrderAction } from '../../lib/orders/order-action-context';
import type { OrderDto } from '../../lib/orders/types';
import type { Role } from '../../lib/auth/session';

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

function renderActions(order: OrderDto, role: Role = 'staff') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <OrderActions order={order} role={role} token={TOKEN} />
    </QueryClientProvider>,
  );
  return queryClient;
}

describe('OrderActions', () => {
  it('ofrece aceptar y rechazar en pending_acceptance', () => {
    renderActions(buildOrder({ status: 'pending_acceptance' }));

    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Listo' })).not.toBeInTheDocument();
  });

  it('ofrece "Listo" en accepted, asignar en ready, entregado y cobré en on_the_way', () => {
    renderActions(buildOrder({ status: 'accepted' }));
    expect(screen.getByRole('button', { name: 'Listo' })).toBeInTheDocument();
  });

  it('ofrece "Asignar repartidor" en ready', () => {
    renderActions(buildOrder({ status: 'ready' }));
    expect(screen.getByRole('button', { name: 'Asignar repartidor' })).toBeInTheDocument();
  });

  it('ofrece entregado y cobré el efectivo en on_the_way cuando el pago es en efectivo', () => {
    renderActions(buildOrder({ status: 'on_the_way', paymentMethod: 'cash' }));
    expect(screen.getByRole('button', { name: 'Entregado' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cobré el efectivo' })).toBeInTheDocument();
  });

  it('no ofrece "Cobré el efectivo" cuando el pago no es en efectivo', () => {
    renderActions(buildOrder({ status: 'on_the_way', paymentMethod: 'mercadopago' }));
    expect(screen.getByRole('button', { name: 'Entregado' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cobré el efectivo' })).not.toBeInTheDocument();
  });

  it('pide confirmación antes de rechazar, sin pedir motivo, y rechazar no manda cuerpo', async () => {
    const order = buildOrder({ status: 'pending_acceptance' });
    let rejectCalled = false;
    let sentBody = 'no-leído';
    server.use(
      http.post('*/admin/orders/order-1/reject', async ({ request }) => {
        rejectCalled = true;
        sentBody = await request.text();
        return HttpResponse.json({ ...order, status: 'rejected' });
      }),
    );
    renderActions(order);

    fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    const confirmButton = screen.getByRole('button', { name: 'Confirmar rechazo' });
    expect(confirmButton).toBeInTheDocument();

    fireEvent.click(confirmButton);

    await waitFor(() => expect(rejectCalled).toBe(true));
    expect(sentBody).toBe('');
  });

  it('se puede volver atrás de la confirmación de rechazo sin mandar nada', () => {
    const order = buildOrder({ status: 'pending_acceptance' });
    let rejectCalled = false;
    server.use(
      http.post('*/admin/orders/order-1/reject', () => {
        rejectCalled = true;
        return HttpResponse.json({ ...order, status: 'rejected' });
      }),
    );
    renderActions(order);

    fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));

    expect(screen.getByRole('button', { name: 'Rechazar' })).toBeInTheDocument();
    expect(rejectCalled).toBe(false);
  });

  it('exige un motivo no vacío para cancelar', () => {
    const order = buildOrder({ status: 'accepted' });
    renderActions(order, 'admin');

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    const confirmButton = screen.getByRole('button', { name: 'Confirmar cancelación' });
    expect(confirmButton).toBeDisabled();

    const textbox = screen.getByRole('textbox', { name: /motivo/i });
    fireEvent.change(textbox, { target: { value: 'Cliente se arrepintió' } });
    expect(confirmButton).not.toBeDisabled();

    fireEvent.change(textbox, { target: { value: '   ' } });
    expect(confirmButton).toBeDisabled();
  });

  it('cancelar manda el motivo tal cual se escribió', async () => {
    const order = buildOrder({ status: 'accepted' });
    let sentBody: unknown = null;
    server.use(
      http.post('*/admin/orders/order-1/cancel', async ({ request }) => {
        sentBody = await request.json();
        return HttpResponse.json({ ...order, status: 'cancelled' });
      }),
    );
    renderActions(order, 'admin');

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.change(screen.getByRole('textbox', { name: /motivo/i }), {
      target: { value: 'Cliente se arrepintió' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));

    await waitFor(() => expect(sentBody).toEqual({ reason: 'Cliente se arrepintió' }));
  });

  it('no ofrece cancelar a staff', () => {
    renderActions(buildOrder({ status: 'accepted' }), 'staff');
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument();
  });

  it('ofrece cancelar a admin en cualquier estado activo', () => {
    renderActions(buildOrder({ status: 'pending_acceptance' }), 'admin');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
  });

  it('muestra el error del backend sin tapar la tarjeta', async () => {
    const order = buildOrder({ status: 'accepted' });
    const message = 'No se puede pasar de "accepted" a "ready"';
    server.use(
      http.post('*/admin/orders/order-1/ready', () => HttpResponse.json({ message }, { status: 409 })),
      http.get('*/admin/orders', () => HttpResponse.json([order])),
    );
    renderActions(order, 'staff');

    fireEvent.click(screen.getByRole('button', { name: 'Listo' }));

    await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument());
    // El botón de la acción sigue a la vista — el error no cubre la tarjeta.
    expect(screen.getByRole('button', { name: 'Listo' })).toBeInTheDocument();
  });

  it('deshabilita los botones de la acción mientras está en vuelo, y los libera al terminar', async () => {
    const order = buildOrder({ status: 'accepted' });
    let releaseResponse: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    server.use(
      http.post('*/admin/orders/order-1/ready', async () => {
        await gate;
        return HttpResponse.json({ ...order, status: 'ready' });
      }),
    );
    renderActions(order, 'staff');

    const readyButton = screen.getByRole('button', { name: 'Listo' });
    fireEvent.click(readyButton);

    await waitFor(() => expect(readyButton).toBeDisabled());
    releaseResponse();
    // El prop `order` de este test aislado no se actualiza solo (eso lo hace
    // quien compone `OrderActions` con la cola en vivo — p. ej. `OrderColumns`
    // leyendo `KITCHEN_QUEUE_KEY`), pero el botón vuelve a habilitarse en
    // cuanto la acción deja de estar en vuelo.
    await waitFor(() => expect(readyButton).not.toBeDisabled());
  });

  it('no renderiza nada para un pedido en un estado terminal', () => {
    const queryClient = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <OrderActions order={buildOrder({ status: 'delivered' })} role="admin" token={TOKEN} />
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  /** Dispara `showError` sobre el pedido indicado apenas se monta, usando la instancia compartida del `OrderActionProvider` que lo envuelve. */
  function ErrorInjector({ orderId, message }: { orderId: string; message: string }) {
    const shared = useSharedOrderAction();
    useEffect(() => {
      shared?.showError(orderId, message);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  }

  it('con provider, el error solo aparece en la tarjeta a la que pertenece', () => {
    const orderA = buildOrder({ id: 'a', status: 'accepted' });
    const orderB = buildOrder({ id: 'b', status: 'accepted' });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <OrderActionProvider token={TOKEN}>
          <ErrorInjector orderId="a" message="No se puede pasar de LISTOS a EN COCINA." />
          <OrderActions order={orderA} role="staff" token={TOKEN} />
          <OrderActions order={orderB} role="staff" token={TOKEN} />
        </OrderActionProvider>
      </QueryClientProvider>,
    );

    expect(screen.getAllByLabelText('Descartar error')).toHaveLength(1);
    expect(screen.getByText('No se puede pasar de LISTOS a EN COCINA.')).toBeInTheDocument();
  });

  it('sin provider sigue funcionando con su propia instancia', async () => {
    const order = buildOrder({ status: 'pending_acceptance' });
    let acceptCalled = false;
    server.use(
      http.post('*/admin/orders/order-1/accept', () => {
        acceptCalled = true;
        return HttpResponse.json({ ...order, status: 'accepted' });
      }),
    );
    renderActions(order);

    fireEvent.click(screen.getByRole('button', { name: 'Aceptar' }));

    await waitFor(() => expect(acceptCalled).toBe(true));
  });
});
