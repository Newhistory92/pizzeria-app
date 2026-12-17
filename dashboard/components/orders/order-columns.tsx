'use client';

import type { ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { KITCHEN_COLUMNS, type KitchenColumn, type OrderDto, type OrderStatus } from '../../lib/orders/types';
import type { PendingMoveMap } from '../../lib/orders/use-order-drag';
import { OrderCard } from './order-card';
import { SURFACE_SUNKEN } from '../../lib/ui/surface';

/**
 * Solo estas dos columnas muestran la dirección — decisión de esta
 * componente, no de la pantalla que la monta (ver mockup del spec).
 * Exportada para que el `<DragOverlay>` de cada página (revisión final,
 * Important 1) decida lo mismo para la copia flotante de la tarjeta activa,
 * sin duplicar el criterio.
 */
export const COLUMNS_WITH_ADDRESS: ReadonlySet<OrderStatus> = new Set(['ready', 'on_the_way']);

/** Default estable de `pendingMove` cuando quien monta este componente no pasa por `useOrderDrag` — nunca se muta, así que no hace falta recrearlo en cada render. */
const EMPTY_PENDING_MOVE: PendingMoveMap = new Map();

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

/**
 * El estado "efectivo" de un pedido para decidir en qué columna se muestra
 * (Task 6): el destino de `pendingMove` mientras SU acción sigue en vuelo,
 * el que trae la cola del servidor en cualquier otro caso — incluso si un
 * evento de socket o un refetch confirman mientras tanto el estado viejo, la
 * marca local gana (ver el test "la marca de viaje gana sobre el estado que
 * trae la cola"). `pendingMove` es un mapa por `orderId` (revisión final,
 * Important 3): cada pedido consulta SOLO su propia entrada, así que dos
 * pedidos distintos con una acción en vuelo a la vez nunca se pisan.
 */
function effectiveStatus(order: OrderDto, pendingMove: PendingMoveMap): OrderStatus {
  return pendingMove.get(order.id) ?? order.status;
}

interface OrderColumnsProps {
  orders: OrderDto[];
  /** Reloj de quien renderiza, propagado a cada `OrderCard` — ningún timer propio acá. */
  now: Date;
  renderActions: (order: OrderDto) => ReactNode;
  onOpen: (id: string) => void;
  /** Columna que pulsa por tener un pedido nuevo sin acusar (alerta sonora de la Task 6); `null` si ninguna. */
  pulsingColumn: OrderStatus | null;
  /**
   * Las tarjetas que están "viajando" entre columnas por un arrastre en
   * vuelo (Task 6, `useOrderDrag`), una entrada por pedido — opcional y por
   * defecto un mapa vacío a propósito: así los call sites que todavía no
   * pasan por `useOrderDrag` (y los tests existentes de este componente)
   * siguen compilando sin tocarlos.
   */
  pendingMove?: PendingMoveMap;
  /**
   * Si las tarjetas de este tablero se pueden arrastrar — opcional, `false`
   * por defecto: una tarjeta sólo se vuelve arrastrable donde la pantalla lo
   * pide (el tablero de cocina), nunca en otras vistas que reusan
   * `OrderCard` (detalle, historial).
   */
  draggable?: boolean;
}

/** Las cuatro columnas del tablero de cocina, en el orden fijo de `KITCHEN_COLUMNS`. */
export function OrderColumns({
  orders,
  now,
  renderActions,
  onOpen,
  pulsingColumn,
  pendingMove = EMPTY_PENDING_MOVE,
  draggable = false,
}: OrderColumnsProps) {
  return (
    <div className="grid h-full min-h-0 grid-cols-4 grid-rows-[minmax(0,1fr)] gap-[var(--layout-gap)]">
      {KITCHEN_COLUMNS.map((column) => {
        const columnOrders = orders.filter((order) => effectiveStatus(order, pendingMove) === column.status);
        const isPulsing = pulsingColumn === column.status;

        return (
          <KitchenColumnSection
            key={column.status}
            column={column}
            columnOrders={columnOrders}
            isPulsing={isPulsing}
            now={now}
            renderActions={renderActions}
            onOpen={onOpen}
            draggable={draggable}
            pendingMove={pendingMove}
          />
        );
      })}
    </div>
  );
}

interface KitchenColumnSectionProps {
  column: KitchenColumn;
  columnOrders: OrderDto[];
  isPulsing: boolean;
  now: Date;
  renderActions: (order: OrderDto) => ReactNode;
  onOpen: (id: string) => void;
  draggable: boolean;
  pendingMove: PendingMoveMap;
}

/**
 * Una columna del tablero, también zona de soltado (Task 6): `useDroppable`
 * vive en este subcomponente (uno por columna) y no en el `.map` de
 * `OrderColumns` porque las reglas de hooks no permiten invocarlo dentro de
 * un callback — `KITCHEN_COLUMNS` tiene longitud fija, así que en la
 * práctica sería inofensivo, pero separar el componente es la forma
 * ortodoxa de llegar al mismo resultado. El id droppable es el `OrderStatus`
 * de la columna, igual que espera `useOrderDrag` para leer el destino de un
 * soltado (`over.id`), y se expone también como `data-droppable-id` —
 * atributo DOM que no usa este componente pero que la Task 7 necesita para
 * sus propios tests.
 */
function KitchenColumnSection({
  column,
  columnOrders,
  isPulsing,
  now,
  renderActions,
  onOpen,
  draggable,
  pendingMove,
}: KitchenColumnSectionProps) {
  const { setNodeRef } = useDroppable({ id: column.status });

  return (
    <section
      ref={setNodeRef}
      data-testid={`kitchen-column-${column.status}`}
      data-droppable-id={column.status}
      className={`flex min-h-0 flex-col gap-3 rounded-[var(--radius-lg)] p-2 ${SURFACE_SUNKEN} ${isPulsing ? 'animate-pulse' : ''}`}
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

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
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
              draggable={draggable}
              pending={pendingMove.has(order.id)}
            />
          ))
        )}
      </div>
    </section>
  );
}
