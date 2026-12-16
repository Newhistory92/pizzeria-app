import { fireEvent, render, screen } from '@testing-library/react';
import { DndContext, KeyboardCode, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core';
import { describe, expect, it, vi } from 'vitest';
import { delayLevel, OrderCard } from './order-card';
import type { OrderDto } from '../../lib/orders/types';

const AHORA = new Date('2026-12-14T20:00:00.000Z');

/** Construye un `OrderDto` de prueba, creado `minutosAtras` antes de `AHORA`. */
function pedido(minutosAtras: number, overrides: Partial<OrderDto> = {}): OrderDto {
  return {
    id: 'order-1',
    orderNumber: 1043,
    status: 'pending_acceptance',
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    subtotalCents: 1_800_000,
    deliveryFeeCents: 40_000,
    discountTotalCents: 0,
    totalCents: 1_840_000,
    etaMinMinutes: 15,
    etaMaxMinutes: 25,
    address: { formattedAddress: 'Calle Falsa 123', referenceNote: null },
    items: [
      {
        sizeId: 'size-1',
        sizeNameSnapshot: 'Grande',
        crustId: 'crust-1',
        crustNameSnapshot: 'Tradicional',
        quantity: 1,
        unitPriceCents: 1_000_000,
        lineTotalCents: 1_000_000,
        halves: [],
      },
      {
        sizeId: 'size-2',
        sizeNameSnapshot: 'Mediana',
        crustId: 'crust-1',
        crustNameSnapshot: 'Tradicional',
        quantity: 1,
        unitPriceCents: 800_000,
        lineTotalCents: 800_000,
        halves: [],
      },
    ],
    discounts: [],
    createdAt: new Date(AHORA.getTime() - minutosAtras * 60_000).toISOString(),
    ...overrides,
  };
}

describe('OrderCard', () => {
  it('muestra número, antigüedad, cantidad de ítems, pago y total', () => {
    render(<OrderCard order={pedido(8)} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);

    expect(screen.getByText('#1043')).toBeInTheDocument();
    expect(screen.getByText("hace 8'")).toBeInTheDocument();
    expect(screen.getByText('2 ítems')).toBeInTheDocument();
    expect(screen.getByText('Efectivo')).toBeInTheDocument();
    expect(screen.getByText('$ 18.400')).toBeInTheDocument();
  });

  it('pluraliza un solo ítem', () => {
    const unico = pedido(8, {
      items: [
        {
          sizeId: 'size-1',
          sizeNameSnapshot: 'Grande',
          crustId: 'crust-1',
          crustNameSnapshot: 'Tradicional',
          quantity: 1,
          unitPriceCents: 1_000_000,
          lineTotalCents: 1_000_000,
          halves: [],
        },
      ],
    });
    render(<OrderCard order={unico} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);
    expect(screen.getByText('1 ítem')).toBeInTheDocument();
  });

  it('suma las cantidades de cada línea, no la cantidad de líneas', () => {
    // Una línea con `quantity: 2` son dos pizzas idénticas, no un ítem más
    // chico — el conteo tiene que reflejar cuántas pizzas arma cocina.
    const conVariasUnidades = pedido(8, {
      items: [
        {
          sizeId: 'size-1',
          sizeNameSnapshot: 'Grande',
          crustId: 'crust-1',
          crustNameSnapshot: 'Tradicional',
          quantity: 1,
          unitPriceCents: 1_000_000,
          lineTotalCents: 1_000_000,
          halves: [],
        },
        {
          sizeId: 'size-2',
          sizeNameSnapshot: 'Mediana',
          crustId: 'crust-1',
          crustNameSnapshot: 'Tradicional',
          quantity: 2,
          unitPriceCents: 800_000,
          lineTotalCents: 1_600_000,
          halves: [],
        },
      ],
    });
    render(<OrderCard order={conVariasUnidades} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);
    expect(screen.getByText('3 ítems')).toBeInTheDocument();
  });

  it('muestra la dirección solo cuando se le pide', () => {
    const { rerender } = render(
      <OrderCard order={pedido(8)} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />,
    );
    expect(screen.queryByText('Calle Falsa 123')).not.toBeInTheDocument();

    rerender(<OrderCard order={pedido(8)} now={AHORA} showAddress onOpen={vi.fn()} actions={null} />);
    expect(screen.getByText('Calle Falsa 123')).toBeInTheDocument();
  });

  it('marca la demora al pasar el ETA máximo y el doble', () => {
    expect(delayLevel(pedido(10, { etaMaxMinutes: 25 }), AHORA)).toBe('ok');
    expect(delayLevel(pedido(30, { etaMaxMinutes: 25 }), AHORA)).toBe('warn');
    expect(delayLevel(pedido(60, { etaMaxMinutes: 25 }), AHORA)).toBe('late');
  });

  it('dice "Pagado" cuando el pago está aprobado y el método cuando no', () => {
    const { rerender } = render(
      <OrderCard
        order={pedido(8, { paymentStatus: 'pending', paymentMethod: 'cash' })}
        now={AHORA}
        showAddress={false}
        onOpen={vi.fn()}
        actions={null}
      />,
    );
    expect(screen.getByText('Efectivo')).toBeInTheDocument();
    expect(screen.queryByText('Pagado')).not.toBeInTheDocument();

    rerender(
      <OrderCard
        order={pedido(8, { paymentStatus: 'approved', paymentMethod: 'mercadopago' })}
        now={AHORA}
        showAddress={false}
        onOpen={vi.fn()}
        actions={null}
      />,
    );
    expect(screen.getByText('Pagado')).toBeInTheDocument();
    expect(screen.queryByText('Mercado Pago')).not.toBeInTheDocument();
  });

  it('abre el detalle al tocar la tarjeta', () => {
    const onOpen = vi.fn();
    render(<OrderCard order={pedido(8)} now={AHORA} showAddress={false} onOpen={onOpen} actions={null} />);

    screen.getByRole('button', { name: /Pedido #1043/ }).click();

    expect(onOpen).toHaveBeenCalledWith('order-1');
  });

  it('muestra las acciones que se le pasan sin que abran el detalle', () => {
    const onOpen = vi.fn();
    render(
      <OrderCard
        order={pedido(8)}
        now={AHORA}
        showAddress={false}
        onOpen={onOpen}
        actions={<button type="button">Aceptar</button>}
      />,
    );

    screen.getByRole('button', { name: 'Aceptar' }).click();

    expect(onOpen).not.toHaveBeenCalled();
  });

  it('la tarjeta usa la superficie elevada, sin blur', () => {
    render(<OrderCard order={pedido(8)} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);

    const article = screen.getByRole('article');
    expect(article.className).toContain('var(--surface-raised)');
    expect(article.className).toContain('var(--shadow-raised)');
    expect(article.className).not.toMatch(/backdrop-blur/);
  });

  it('un pedido demorado conserva su borde de aviso sobre el de vidrio', () => {
    const demorado = pedido(30, { etaMaxMinutes: 25 });
    render(<OrderCard order={demorado} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);

    const article = screen.getByRole('article');
    expect(article.className).toContain('var(--color-warning)');
    expect(article.className).not.toContain('var(--border-glass)');
  });

  /**
   * Revisión final (Minor 6): antes, Enter abría el detalle SIEMPRE que la
   * tarjeta tuviera el foco, sin mirar si ya había un arrastre por teclado
   * en curso sobre ella misma (levantado con Espacio — ver `KEYBOARD_CODES`
   * en `use-order-drag.ts`). Abrir un modal encima de un gesto todavía sin
   * confirmar ni cancelar es el bug: este test monta la tarjeta dentro de un
   * `DndContext` real con el `KeyboardSensor` de dnd-kit, levanta el
   * arrastre de verdad con Espacio, y comprueba que Enter ya no dispara
   * `onOpen` mientras ese arrastre sigue activo.
   */
  it('Enter no abre el detalle mientras hay un arrastre por teclado en curso', () => {
    const onOpen = vi.fn();

    function DraggableBoard() {
      const sensors = useSensors(useSensor(KeyboardSensor));
      return (
        <DndContext sensors={sensors}>
          <OrderCard order={pedido(8)} now={AHORA} showAddress={false} onOpen={onOpen} actions={null} draggable />
        </DndContext>
      );
    }

    render(<DraggableBoard />);

    const tarjeta = screen.getByRole('button', { name: /Pedido #1043/ });
    tarjeta.focus();

    fireEvent.keyDown(tarjeta, { key: ' ', code: KeyboardCode.Space });
    expect(tarjeta).toHaveAttribute('aria-pressed', 'true');

    fireEvent.keyDown(tarjeta, { key: 'Enter', code: 'Enter' });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('Enter sigue abriendo el detalle cuando no hay ningún arrastre en curso', () => {
    const onOpen = vi.fn();

    function DraggableBoard() {
      const sensors = useSensors(useSensor(KeyboardSensor));
      return (
        <DndContext sensors={sensors}>
          <OrderCard order={pedido(8)} now={AHORA} showAddress={false} onOpen={onOpen} actions={null} draggable />
        </DndContext>
      );
    }

    render(<DraggableBoard />);

    const tarjeta = screen.getByRole('button', { name: /Pedido #1043/ });
    tarjeta.focus();

    fireEvent.keyDown(tarjeta, { key: 'Enter', code: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith('order-1');
  });
});
