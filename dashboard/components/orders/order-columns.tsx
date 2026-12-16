'use client';

import type { ReactNode } from 'react';
import { KITCHEN_COLUMNS, type OrderDto, type OrderStatus } from '../../lib/orders/types';
import { OrderCard } from './order-card';
import { SURFACE_SUNKEN } from '../../lib/ui/surface';

/** Solo estas dos columnas muestran la dirección — decisión de esta componente, no de la pantalla que la monta (ver mockup del spec). */
const COLUMNS_WITH_ADDRESS: ReadonlySet<OrderStatus> = new Set(['ready', 'on_the_way']);

/** Texto del vacío, uno por columna — nunca un cartel genérico compartido. */
const EMPTY_COLUMN_TEXT: Record<OrderStatus, string> = {
  pending_payment: 'Sin pedidos',
  pending_acceptance: 'No hay pedidos nuevos',
  accepted: 'Nada en cocina',
  ready: 'Nada listo',
  on_the_way: 'Nadie en camino',
  delivered: 'Sin pedidos',
  rejected: 'Sin pedidos',
  cancelled: 'Sin pedidos',
  expired: 'Sin pedidos',
};

interface OrderColumnsProps {
  orders: OrderDto[];
  /** Reloj de quien renderiza, propagado a cada `OrderCard` — ningún timer propio acá. */
  now: Date;
  renderActions: (order: OrderDto) => ReactNode;
  onOpen: (id: string) => void;
  /** Columna que pulsa por tener un pedido nuevo sin acusar (alerta sonora de la Task 6); `null` si ninguna. */
  pulsingColumn: OrderStatus | null;
}

/** Las cuatro columnas del tablero de cocina, en el orden fijo de `KITCHEN_COLUMNS`. */
export function OrderColumns({ orders, now, renderActions, onOpen, pulsingColumn }: OrderColumnsProps) {
  return (
    <div className="grid h-full grid-cols-4 gap-[var(--layout-gap)]">
      {KITCHEN_COLUMNS.map((column) => {
        const columnOrders = orders.filter((order) => order.status === column.status);
        const isPulsing = pulsingColumn === column.status;

        return (
          <section
            key={column.status}
            data-testid={`kitchen-column-${column.status}`}
            className={`flex flex-col gap-3 rounded-[var(--radius-lg)] p-2 ${SURFACE_SUNKEN} ${isPulsing ? 'animate-pulse' : ''}`}
          >
            <header className="flex items-center justify-between gap-2 px-1">
              <span className="text-[length:var(--font-size-sm)] font-semibold uppercase tracking-[0.08em] text-[color:var(--color-text-secondary)]">
                {column.label}
              </span>
              <span
                data-column-count={column.status}
                className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-2 py-0.5 text-[length:var(--font-size-xs)] font-semibold text-[color:var(--color-text-primary)]"
              >
                {columnOrders.length}
              </span>
            </header>

            <div className="flex flex-1 flex-col gap-3 overflow-y-auto">
              {columnOrders.length === 0 ? (
                <p className="px-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
                  {EMPTY_COLUMN_TEXT[column.status]}
                </p>
              ) : (
                columnOrders.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    now={now}
                    showAddress={COLUMNS_WITH_ADDRESS.has(column.status)}
                    onOpen={onOpen}
                    actions={renderActions(order)}
                  />
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
