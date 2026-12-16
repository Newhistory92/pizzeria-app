import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderColumns } from './order-columns';
import type { OrderDto, OrderStatus } from '../../lib/orders/types';

const AHORA = new Date('2026-12-14T20:00:00.000Z');

function pedido(id: string, status: OrderStatus, overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id,
    orderNumber: 1000,
    status,
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    subtotalCents: 1_000_000,
    deliveryFeeCents: 0,
    discountTotalCents: 0,
    totalCents: 1_000_000,
    etaMinMinutes: 15,
    etaMaxMinutes: 25,
    address: { formattedAddress: 'Calle Falsa 123', referenceNote: null },
    items: [],
    discounts: [],
    createdAt: AHORA.toISOString(),
    ...overrides,
  };
}

describe('OrderColumns', () => {
  it('reparte los pedidos en las cuatro columnas con su contador', () => {
    const orders = [
      pedido('a', 'pending_acceptance'),
      pedido('b', 'pending_acceptance'),
      pedido('c', 'accepted'),
      pedido('d', 'ready'),
      pedido('e', 'on_the_way'),
    ];

    render(
      <OrderColumns orders={orders} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn={null} />,
    );

    expect(screen.getByText('NUEVOS')).toBeInTheDocument();
    expect(screen.getByText('2', { selector: '[data-column-count="pending_acceptance"]' })).toBeInTheDocument();
    expect(screen.getByText('1', { selector: '[data-column-count="accepted"]' })).toBeInTheDocument();
    expect(screen.getByText('1', { selector: '[data-column-count="ready"]' })).toBeInTheDocument();
    expect(screen.getByText('1', { selector: '[data-column-count="on_the_way"]' })).toBeInTheDocument();
  });

  it('muestra la dirección solo en LISTOS y EN CAMINO', () => {
    const orders = [
      pedido('a', 'pending_acceptance'),
      pedido('b', 'accepted'),
      pedido('c', 'ready'),
      pedido('d', 'on_the_way'),
    ];

    render(
      <OrderColumns orders={orders} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn={null} />,
    );

    const direcciones = screen.getAllByText('Calle Falsa 123');
    expect(direcciones).toHaveLength(2);
  });

  it('muestra el vacío de cada columna sin pedidos', () => {
    render(<OrderColumns orders={[]} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn={null} />);

    const nuevos = screen.getByTestId('kitchen-column-pending_acceptance');
    const enCocina = screen.getByTestId('kitchen-column-accepted');
    const listos = screen.getByTestId('kitchen-column-ready');
    const enCamino = screen.getByTestId('kitchen-column-on_the_way');

    expect(within(nuevos).getByText('No hay pedidos nuevos')).toBeInTheDocument();
    expect(within(enCocina).getByText('Nada en cocina')).toBeInTheDocument();
    expect(within(listos).getByText('Nada listo')).toBeInTheDocument();
    expect(within(enCamino).getByText('Nadie en camino')).toBeInTheDocument();
  });

  it('pulsa la columna indicada', () => {
    render(
      <OrderColumns orders={[]} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn="pending_acceptance" />,
    );

    const nuevos = screen.getByTestId('kitchen-column-pending_acceptance');
    expect(nuevos.className).toMatch(/animate-pulse/);

    const enCocina = screen.getByTestId('kitchen-column-accepted');
    expect(enCocina.className).not.toMatch(/animate-pulse/);
  });

  it('cada columna se lee como un carril hundido', () => {
    render(<OrderColumns orders={[]} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn={null} />);

    const nuevos = screen.getByTestId('kitchen-column-pending_acceptance');
    expect(nuevos.className).toContain('var(--surface-sunken)');
  });

  it('la marca de viaje gana sobre el estado que trae la cola', () => {
    // Review Focus 2: el pedido sigue en `accepted` según el servidor (un
    // evento de socket o un refetch puede confirmarlo en pleno viaje) y aun
    // así se muestra en LISTOS hasta que la acción termine.
    const orders = [pedido('a', 'accepted')];
    render(
      <OrderColumns
        orders={orders} now={AHORA} renderActions={() => null} onOpen={vi.fn()}
        pulsingColumn={null} draggable={false} pendingMove={{ orderId: 'a', toStatus: 'ready' }}
      />,
    );

    const listos = screen.getByTestId('kitchen-column-ready');
    expect(within(listos).getByText('#1000')).toBeInTheDocument();
    expect(screen.getByText('1', { selector: '[data-column-count="ready"]' })).toBeInTheDocument();
    expect(within(screen.getByTestId('kitchen-column-accepted')).getByText('Nada en cocina')).toBeInTheDocument();
  });

  /**
   * Revisión (Important 1): el tratamiento visual de "viajando" (opacidad
   * baja + borde fuerte) tiene que durar mientras la ACCIÓN sigue en vuelo,
   * no sólo mientras dura el gesto de arrastre (`isDragging`, que se apaga
   * apenas se suelta el dedo/mouse). Este test no puede simular el gesto
   * real (jsdom no da la geometría que dnd-kit necesita), pero sí puede
   * demostrar que la marca `pendingMove` por sí sola — sin ningún
   * `isDragging` activo, porque acá nunca empezó ningún gesto — ya alcanza
   * para que la tarjeta se vea viajando.
   */
  it('la tarjeta se ve viajando mientras la acción sigue en vuelo, no sólo durante el gesto', () => {
    const orders = [pedido('a', 'accepted')];
    render(
      <OrderColumns
        orders={orders} now={AHORA} renderActions={() => null} onOpen={vi.fn()}
        pulsingColumn={null} draggable pendingMove={{ orderId: 'a', toStatus: 'ready' }}
      />,
    );

    const article = screen.getByRole('article');
    expect(article.className).toContain('var(--border-glass-strong)');
    expect(article.className).toContain('opacity-50');
  });

  it('cada columna también es una zona de soltado identificada por su estado', () => {
    render(<OrderColumns orders={[]} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn={null} />);

    const listos = screen.getByTestId('kitchen-column-ready');
    expect(listos.getAttribute('data-droppable-id')).toBe('ready');
  });
});
