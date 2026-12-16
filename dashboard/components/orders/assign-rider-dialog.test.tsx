import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { AssignRiderDialog } from './assign-rider-dialog';
import { OrderDetail } from './order-detail';
import type { OrderDto, RiderDto } from '../../lib/orders/types';

const TOKEN = 't0k3n';

function buildOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'order-1',
    orderNumber: 1043,
    status: 'ready',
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

function buildRider(overrides: Partial<RiderDto> = {}): RiderDto {
  return {
    userId: 'rider-1',
    name: 'Juan Pérez',
    email: 'juan@example.com',
    vehicleType: 'moto',
    available: true,
    ...overrides,
  };
}

function mockRiders(riders: RiderDto[]) {
  server.use(http.get('*/admin/riders', () => HttpResponse.json(riders)));
}

function renderDialog(order: OrderDto, onClose = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AssignRiderDialog order={order} token={TOKEN} open onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose, queryClient };
}

describe('AssignRiderDialog', () => {
  it('lista los repartidores disponibles', async () => {
    mockRiders([
      buildRider({ userId: 'rider-1', name: 'Juan Pérez' }),
      buildRider({ userId: 'rider-2', name: 'Ana Gómez' }),
    ]);
    renderDialog(buildOrder());

    expect(await screen.findByRole('radio', { name: /Juan Pérez/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Ana Gómez/ })).toBeInTheDocument();
  });

  it('muestra los no disponibles y no los deja elegir', async () => {
    mockRiders([
      buildRider({ userId: 'rider-1', name: 'Juan Pérez', available: true }),
      buildRider({ userId: 'rider-2', name: 'Carla Ruiz', available: false }),
    ]);
    renderDialog(buildOrder());

    const unavailable = await screen.findByRole('radio', { name: /Carla Ruiz/ });
    expect(unavailable).toBeDisabled();
    expect(screen.getByText(/no disponible/i)).toBeInTheDocument();

    const available = screen.getByRole('radio', { name: /Juan Pérez/ });
    expect(available).not.toBeDisabled();
  });

  it('avisa cuando no hay ningún repartidor cargado', async () => {
    mockRiders([]);
    renderDialog(buildOrder());

    expect(await screen.findByText(/no hay repartidores/i)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('asigna y manda en camino en ese orden, y cierra el diálogo', async () => {
    mockRiders([buildRider({ userId: 'rider-1', name: 'Juan Pérez' })]);
    const calls: string[] = [];
    server.use(
      http.post('*/admin/orders/order-1/assign-rider', async ({ request }) => {
        calls.push('assign-rider');
        const body = (await request.json()) as { riderUserId: string };
        expect(body).toEqual({ riderUserId: 'rider-1' });
        return HttpResponse.json({ ok: true });
      }),
      http.post('*/admin/orders/order-1/on-the-way', () => {
        calls.push('on-the-way');
        return HttpResponse.json({ ...buildOrder(), status: 'on_the_way' });
      }),
    );
    const { onClose } = renderDialog(buildOrder());

    fireEvent.click(await screen.findByRole('radio', { name: /Juan Pérez/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar/i }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['assign-rider', 'on-the-way']);
  });

  it('muestra el mensaje del backend si el repartidor dejó de estar disponible, sin mandar on-the-way ni cerrar', async () => {
    mockRiders([buildRider({ userId: 'rider-1', name: 'Juan Pérez' })]);
    const message = 'El repartidor Juan Pérez no está disponible';
    let onTheWayCalls = 0;
    server.use(
      http.post('*/admin/orders/order-1/assign-rider', () =>
        HttpResponse.json({ message }, { status: 409 }),
      ),
      http.post('*/admin/orders/order-1/on-the-way', () => {
        onTheWayCalls += 1;
        return HttpResponse.json({ ...buildOrder(), status: 'on_the_way' });
      }),
      http.get('*/admin/orders', () => HttpResponse.json([buildOrder()])),
    );
    const { onClose } = renderDialog(buildOrder());

    fireEvent.click(await screen.findByRole('radio', { name: /Juan Pérez/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar/i }));

    await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument());
    expect(onTheWayCalls).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('muestra el mensaje del backend si el repartidor fue dado de baja, sin mandar on-the-way ni cerrar', async () => {
    mockRiders([buildRider({ userId: 'rider-1', name: 'Juan Pérez' })]);
    const message = 'El repartidor Juan Pérez ya no está habilitado para repartir';
    let onTheWayCalls = 0;
    server.use(
      http.post('*/admin/orders/order-1/assign-rider', () =>
        HttpResponse.json({ message }, { status: 409 }),
      ),
      http.post('*/admin/orders/order-1/on-the-way', () => {
        onTheWayCalls += 1;
        return HttpResponse.json({ ...buildOrder(), status: 'on_the_way' });
      }),
      http.get('*/admin/orders', () => HttpResponse.json([buildOrder()])),
    );
    const { onClose } = renderDialog(buildOrder());

    fireEvent.click(await screen.findByRole('radio', { name: /Juan Pérez/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar/i }));

    await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument());
    expect(onTheWayCalls).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('si assign-rider sale bien pero on-the-way falla, el pedido queda con el repartidor asignado y el diálogo abierto con el error', async () => {
    // Nota de diseño del brief: "Si la asignación anda y la transición
    // falla, el pedido queda en LISTOS con el repartidor ya asignado y el
    // error a la vista". A diferencia de los tests de 409 de arriba (que
    // fallan en `assign-rider` y nunca llegan a `on-the-way`), este test
    // deja que `assign-rider` salga bien y hace fallar `on-the-way` después
    // — el otro camino de falla que describe la nota de diseño, y que
    // ningún test cubría todavía.
    mockRiders([buildRider({ userId: 'rider-1', name: 'Juan Pérez' })]);
    const message = 'Error de servidor';
    let assignCalls = 0;
    server.use(
      http.post('*/admin/orders/order-1/assign-rider', () => {
        assignCalls += 1;
        return HttpResponse.json({ ok: true });
      }),
      http.post('*/admin/orders/order-1/on-the-way', () =>
        HttpResponse.json({ message }, { status: 500 }),
      ),
    );
    const { onClose } = renderDialog(buildOrder());

    fireEvent.click(await screen.findByRole('radio', { name: /Juan Pérez/ }));
    fireEvent.click(screen.getByRole('button', { name: /confirmar/i }));

    await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument());
    // `assign-rider` sí se llegó a llamar (y salió bien) — es la diferencia
    // con los tests de 409 de arriba.
    expect(assignCalls).toBe(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('no renderiza nada si no está abierto', () => {
    mockRiders([buildRider()]);
    const { container } = (() => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <QueryClientProvider client={queryClient}>
          <AssignRiderDialog order={buildOrder()} token={TOKEN} open={false} onClose={vi.fn()} />
        </QueryClientProvider>,
      );
    })();
    expect(container).toBeEmptyDOMElement();
  });

  it('el botón de confirmar está deshabilitado hasta elegir un repartidor', async () => {
    mockRiders([buildRider({ userId: 'rider-1', name: 'Juan Pérez' })]);
    renderDialog(buildOrder());

    await screen.findByRole('radio', { name: /Juan Pérez/ });
    expect(screen.getByRole('button', { name: /confirmar/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: /Juan Pérez/ }));
    expect(screen.getByRole('button', { name: /confirmar/i })).not.toBeDisabled();
  });

  /**
   * Revisión final (Important, finding 3): `AssignRiderDialog` y
   * `OrderDetail` son los dos `fixed inset-0` a pantalla completa de esta
   * pantalla, y pueden estar montados a la vez (abrir "Asignar repartidor"
   * desde dentro del detalle abierto). Con los dos en el mismo z-index, el
   * que pinta encima depende solo del orden en el árbol JSX — este test no
   * puede simular el stacking visual real bajo jsdom, pero sí puede
   * verificar la causa estructural: el diálogo tiene que declarar un
   * z-index numéricamente mayor al de `OrderDetail`, sin importar cuál de
   * los dos aparece antes en el árbol.
   */
  it('declara un z-index mayor al de OrderDetail para no quedar tapado cuando los dos están montados', async () => {
    mockRiders([buildRider({ userId: 'rider-1', name: 'Juan Pérez' })]);
    const order = buildOrder();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <OrderDetail orderId={order.id} token={TOKEN} onClose={vi.fn()} actions={null} />
        <AssignRiderDialog order={order} token={TOKEN} open onClose={vi.fn()} />
      </QueryClientProvider>,
    );

    const detailNode = container.querySelector('.z-50');
    const dialogNode = screen.getByRole('dialog');

    expect(detailNode).not.toBeNull();
    expect(dialogNode.className).toMatch(/z-\[60\]/);

    function zIndexOf(className: string): number {
      const bracketMatch = className.match(/z-\[(\d+)\]/);
      if (bracketMatch) {
        return Number(bracketMatch[1]);
      }
      const plainMatch = className.match(/z-(\d+)/);
      return plainMatch ? Number(plainMatch[1]) : -Infinity;
    }

    expect(zIndexOf(dialogNode.className)).toBeGreaterThan(zIndexOf(detailNode!.className));
  });
});
