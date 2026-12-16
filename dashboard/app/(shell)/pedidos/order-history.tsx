'use client';

import { useState, type ChangeEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchOrderHistory } from '../../../lib/orders/api';
import { OrderStatusChip } from '../../../components/orders/order-status-chip';
import { OrderActions } from '../../../components/orders/order-actions';
import { OrderDetail } from '../../../components/orders/order-detail';
import { AssignRiderDialog } from '../../../components/orders/assign-rider-dialog';
import { formatMoneyFromCents } from '../../../lib/format/money';
import type { Role } from '../../../lib/auth/session';
import type { OrderDto, OrderHistoryFilter, OrderStatus } from '../../../lib/orders/types';

/** Tamaño de página fijo — `OrderHistoryPage.total` es lo único que decide si "Siguiente" sigue habilitado. */
const PAGE_SIZE = 50;

/** Los 9 estados posibles, en el mismo orden en que el spec los documenta — todos quedan disponibles como filtro: el historial es justamente el lugar para buscar un pedido en cualquier estado, vivo o terminal. */
const STATUS_OPTIONS: OrderStatus[] = [
  'pending_payment',
  'pending_acceptance',
  'accepted',
  'ready',
  'on_the_way',
  'delivered',
  'rejected',
  'cancelled',
  'expired',
];

/**
 * Fecha y hora de un pedido para la columna "Fecha" del historial — a
 * diferencia de los campos `from`/`to` del filtro (Review Focus 5, nunca
 * recalculados), acá SÍ corresponde pasar por un `Date`: `createdAt` es un
 * instante real (ISO con hora, no un día comercial elegido a mano), y lo que
 * se quiere mostrar es la hora de pared local de ese instante.
 */
function formatHistoryDate(createdAt: string): string {
  const date = new Date(createdAt);
  return `${date.toLocaleDateString('es-AR')} ${date.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

interface OrderHistoryProps {
  token: string;
  role: Role;
}

/**
 * Pestaña "Historial" de `/pedidos`: tabla filtrable y paginada sobre
 * `fetchOrderHistory`. Sin estado optimista ni caché propia más allá de
 * React Query — cada cambio de filtro o de página arma un nuevo
 * `OrderHistoryFilter` y dispara un nuevo fetch; nunca se pagina ni filtra
 * en el cliente sobre una página ya traída.
 */
export function OrderHistory({ token, role }: OrderHistoryProps) {
  const [selectedStatuses, setSelectedStatuses] = useState<OrderStatus[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  // Revisión final (Important, finding 4a): mismo patrón de diálogo que
  // `PedidosBoard`/`CocinaBoard` — acá faltaba por completo, así que
  // "Asignar repartidor" desde el detalle abierto en esta pestaña no hacía
  // nada.
  const [assignRiderOrder, setAssignRiderOrder] = useState<OrderDto | null>(null);

  const filter: OrderHistoryFilter = {
    limit: PAGE_SIZE,
    offset,
    ...(selectedStatuses.length > 0 ? { statuses: selectedStatuses } : {}),
    // Los inputs `type="date"` ya entregan un string `YYYY-MM-DD` en `.value`
    // — se manda tal cual, nunca envuelto en `new Date(...)` (Review Focus
    // 5: eso arriesgaría un corrimiento de día según el huso del navegador).
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };

  const historyQuery = useQuery({
    queryKey: ['order-history', token, filter],
    queryFn: () => fetchOrderHistory(token, filter),
  });

  function toggleStatus(status: OrderStatus) {
    setSelectedStatuses((prev) => (prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]));
    setOffset(0);
  }

  function handleFromChange(event: ChangeEvent<HTMLInputElement>) {
    setFrom(event.target.value);
    setOffset(0);
  }

  function handleToChange(event: ChangeEvent<HTMLInputElement>) {
    setTo(event.target.value);
    setOffset(0);
  }

  const total = historyQuery.data?.total ?? 0;
  const orders = historyQuery.data?.orders ?? [];
  const openOrder = openOrderId ? orders.find((order) => order.id === openOrderId) ?? null : null;
  const canGoBack = offset > 0;
  const canGoForward = offset + PAGE_SIZE < total;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden px-4 py-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por estado">
        {STATUS_OPTIONS.map((status) => {
          const selected = selectedStatuses.includes(status);
          return (
            <button
              key={status}
              type="button"
              aria-pressed={selected}
              onClick={() => toggleStatus(status)}
              className={`rounded-[var(--radius-sm)] ${
                selected ? 'ring-2 ring-[color:var(--color-accent)]' : ''
              }`}
            >
              <OrderStatusChip status={status} />
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          Desde
          <input
            type="date"
            aria-label="Desde"
            value={from}
            onChange={handleFromChange}
            className="rounded-[var(--radius-sm)] border border-[color:var(--color-line)] bg-[color:var(--color-card)] px-2 py-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
          />
        </label>
        <label className="flex items-center gap-2 text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          Hasta
          <input
            type="date"
            aria-label="Hasta"
            value={to}
            onChange={handleToChange}
            className="rounded-[var(--radius-sm)] border border-[color:var(--color-line)] bg-[color:var(--color-card)] px-2 py-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
          />
        </label>
      </div>

      <div className="flex-1 overflow-y-auto">
        {historyQuery.isLoading && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            Cargando historial…
          </p>
        )}

        {historyQuery.isError && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-danger)]">
            No se pudo cargar el historial.
          </p>
        )}

        {historyQuery.isSuccess && orders.length === 0 && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
            No se encontraron pedidos con estos filtros.
          </p>
        )}

        {historyQuery.isSuccess && orders.length > 0 && (
          <table className="w-full text-left text-[length:var(--font-size-sm)]">
            <thead>
              <tr className="text-[color:var(--color-text-secondary)]">
                <th className="px-2 py-2 font-semibold">Pedido</th>
                <th className="px-2 py-2 font-semibold">Estado</th>
                <th className="px-2 py-2 font-semibold">Fecha</th>
                <th className="px-2 py-2 font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr
                  key={order.id}
                  onClick={() => setOpenOrderId(order.id)}
                  className="cursor-pointer border-t border-[color:var(--color-line)] text-[color:var(--color-text-primary)]"
                >
                  {/* Solo esta celda lleva el rol de botón: el `<tr>` conserva su semántica
                      nativa de fila para que un lector de pantalla pueda seguir navegando
                      la tabla por filas/columnas (revisión de código, hallazgo de a11y). */}
                  <td
                    role="button"
                    tabIndex={0}
                    aria-label={`Pedido #${order.orderNumber}`}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setOpenOrderId(order.id);
                      }
                    }}
                    className="px-2 py-2"
                  >
                    #{order.orderNumber}
                  </td>
                  <td className="px-2 py-2">
                    <OrderStatusChip status={order.status} />
                  </td>
                  <td className="px-2 py-2">{formatHistoryDate(order.createdAt)}</td>
                  <td className="px-2 py-2">{formatMoneyFromCents(order.totalCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          {total > 0 ? `Mostrando ${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} de ${total}` : null}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
            className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Anterior
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
            className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Siguiente
          </button>
        </div>
      </div>

      {assignRiderOrder && (
        <AssignRiderDialog
          order={assignRiderOrder}
          token={token}
          open={assignRiderOrder !== null}
          onClose={() => setAssignRiderOrder(null)}
        />
      )}

      {openOrderId && (
        <OrderDetail
          orderId={openOrderId}
          token={token}
          onClose={() => setOpenOrderId(null)}
          actions={
            openOrder ? (
              <OrderActions order={openOrder} role={role} token={token} onAssignRider={setAssignRiderOrder} />
            ) : null
          }
        />
      )}
    </div>
  );
}
