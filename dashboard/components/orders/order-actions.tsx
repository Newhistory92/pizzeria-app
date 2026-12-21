'use client';

import { useId, useState, type ReactNode } from 'react';
import { acceptOrder, cancelOrder, markCashCollected, markDelivered, markReady, rejectOrder } from '../../lib/orders/api';
import { useOrderAction } from '../../lib/orders/use-order-action';
import { useSharedOrderAction } from '../../lib/orders/order-action-context';
import type { OrderDto, OrderStatus } from '../../lib/orders/types';
import type { Role } from '../../lib/auth/session';

/** Los cuatro estados vivos del tablero — los únicos en los que un admin puede cancelar. */
const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'pending_acceptance',
  'accepted',
  'ready',
  'on_the_way',
]);

type ConfirmKind = 'reject' | 'cancel' | null;

// `shadow-[var(--shadow-button)]`: un levante chico para que el botón no se
// vea pintado plano sobre la tarjeta — se apaga solo con `disabled`, vía la
// opacidad que ya baja (no hace falta un `disabled:shadow-none` aparte).
const BUTTON_BASE =
  'rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--font-size-sm)] font-semibold shadow-[var(--shadow-button)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';
// `--color-accent-text` (no `--color-text-primary`): el texto de un botón
// sólido de acento tiene que leerse sobre `--color-accent`, no sobre el
// fondo de la pantalla — en el tema claro de cocina (`theme-ops-light`) el
// acento es oscuro para servir de TEXTO en `OrderStatusChip`, así que
// `--color-text-primary` (casi negro ahí) quedaría ilegible encima.
const BUTTON_PRIMARY = `${BUTTON_BASE} border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] text-[color:var(--color-accent-text)] hover:bg-[color:var(--color-accent-hover)]`;
// Antes sin `border` y con `--color-card-overlay-soft` (8% negro sobre
// blanco): un botón prácticamente invisible, que no se leía como botón.
// `border-glass-strong` le da un contorno real sin meterle un color
// semántico que no le corresponde (es la acción "neutra": Rechazar/Volver).
const BUTTON_SECONDARY = `${BUTTON_BASE} border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`;
const BUTTON_DANGER = `${BUTTON_BASE} border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]`;

interface OrderActionsProps {
  order: OrderDto;
  role: Role;
  token: string;
  /**
   * Punto de enganche para la Task 8 (`AssignRiderDialog`), que todavía no
   * existe en este punto del plan: esta tarea solo deja el botón de
   * "Asignar repartidor" en su columna. Opcional — si no se pasa, el botón
   * no hace nada (no hay estado optimista que inventar acá tampoco).
   */
  onAssignRider?: (order: OrderDto) => void;
}

/**
 * Los botones de la columna que corresponde al estado actual del pedido,
 * más "Cancelar" (solo admin) en cualquier estado activo. Dueño de los
 * diálogos de confirmación de "Rechazar" (sin motivo) y "Cancelar" (con
 * motivo obligatorio) — el resto de las acciones no interrumpen (spec,
 * "Acciones").
 *
 * Sin estado optimista: `useOrderAction` ya se ocupa de no tocar la caché
 * hasta que el backend responda, de deshabilitar solo los botones de ESTE
 * pedido mientras su acción está en vuelo, y de refetchear la cola ante un
 * 409 (Review Focus 1: el estado real del servidor gana sobre lo que esta
 * tarjeta creía).
 */
export function OrderActions({ order, role, token, onAssignRider }: OrderActionsProps) {
  // SIEMPRE se llama (nunca condicionalmente, las reglas de hooks lo
  // exigen): `order-history.tsx` monta `OrderActions` sin un
  // `OrderActionProvider` alrededor, así que esta instancia propia es su
  // única fuente de estado. Donde SÍ hay un provider (los dos tableros),
  // `shared` gana y esta instancia propia queda sin usar.
  const own = useOrderAction(token);
  const shared = useSharedOrderAction();
  const { run, isPending: isOrderPending, errorFor, dismissError } = shared ?? own;
  const [confirm, setConfirm] = useState<ConfirmKind>(null);
  const [cancelReason, setCancelReason] = useState('');
  const reasonInputId = useId();

  const isPending = isOrderPending(order.id);
  const error = errorFor(order.id);
  const canCancel = role === 'admin' && CANCELLABLE_STATUSES.has(order.status);

  function closeConfirm() {
    setConfirm(null);
    setCancelReason('');
  }

  async function handleAccept() {
    await run(() => acceptOrder(token, order.id), order.id);
  }

  async function handleConfirmReject() {
    await run(() => rejectOrder(token, order.id), order.id);
    closeConfirm();
  }

  async function handleReady() {
    await run(() => markReady(token, order.id), order.id);
  }

  async function handleDelivered() {
    await run(() => markDelivered(token, order.id), order.id);
  }

  async function handleCashCollected() {
    await run(() => markCashCollected(token, order.id), order.id);
  }

  async function handleConfirmCancel() {
    const reason = cancelReason.trim();
    if (!reason) {
      return;
    }
    await run(() => cancelOrder(token, order.id, reason), order.id);
    closeConfirm();
  }

  // Con una instancia compartida entre varias tarjetas (Task 4), el error ya
  // no es un campo escalar: `errorFor(order.id)` solo devuelve el de ESTE
  // pedido puntual, así que nunca se muestra el error de otra tarjeta que
  // comparta el mismo `OrderActionProvider`.
  const errorBanner = error && (
    <div className="flex items-start justify-between gap-2 rounded-[var(--radius-sm)] bg-[color:var(--color-danger-soft)] px-2 py-1.5 text-[length:var(--font-size-xs)] text-[color:var(--color-danger)]">
      <span>{error.message}</span>
      <button
        type="button"
        onClick={() => dismissError(order.id)}
        aria-label="Descartar error"
        className="font-semibold leading-none"
      >
        ×
      </button>
    </div>
  );

  if (confirm === 'reject') {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          ¿Rechazar el pedido #{order.orderNumber}?
        </p>
        <div className="flex gap-2">
          <button type="button" className={BUTTON_DANGER} disabled={isPending} onClick={handleConfirmReject}>
            Confirmar rechazo
          </button>
          <button type="button" className={BUTTON_SECONDARY} disabled={isPending} onClick={closeConfirm}>
            Volver
          </button>
        </div>
        {errorBanner}
      </div>
    );
  }

  if (confirm === 'cancel') {
    const reasonTrimmed = cancelReason.trim();
    return (
      <div className="flex flex-col gap-2">
        <label
          htmlFor={reasonInputId}
          className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]"
        >
          Motivo de la cancelación
        </label>
        <textarea
          id={reasonInputId}
          value={cancelReason}
          onChange={(event) => setCancelReason(event.target.value)}
          className="rounded-[var(--radius-sm)] border border-[color:var(--color-line)] bg-[color:var(--color-card)] px-2 py-1 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
        />
        <div className="flex gap-2">
          <button
            type="button"
            className={BUTTON_DANGER}
            disabled={isPending || !reasonTrimmed}
            onClick={handleConfirmCancel}
          >
            Confirmar cancelación
          </button>
          <button type="button" className={BUTTON_SECONDARY} disabled={isPending} onClick={closeConfirm}>
            Volver
          </button>
        </div>
        {errorBanner}
      </div>
    );
  }

  let primaryActions: ReactNode = null;

  if (order.status === 'pending_acceptance') {
    primaryActions = (
      <>
        <button type="button" className={BUTTON_PRIMARY} disabled={isPending} onClick={handleAccept}>
          Aceptar
        </button>
        <button
          type="button"
          className={BUTTON_SECONDARY}
          disabled={isPending}
          onClick={() => setConfirm('reject')}
        >
          Rechazar
        </button>
      </>
    );
  } else if (order.status === 'accepted') {
    primaryActions = (
      <button type="button" className={BUTTON_PRIMARY} disabled={isPending} onClick={handleReady}>
        Listo
      </button>
    );
  } else if (order.status === 'ready') {
    primaryActions = (
      <button
        type="button"
        className={BUTTON_PRIMARY}
        disabled={isPending}
        onClick={() => onAssignRider?.(order)}
      >
        Asignar repartidor
      </button>
    );
  } else if (order.status === 'on_the_way') {
    primaryActions = (
      <>
        <button type="button" className={BUTTON_PRIMARY} disabled={isPending} onClick={handleDelivered}>
          Entregado
        </button>
        {order.paymentMethod === 'cash' && (
          <button
            type="button"
            className={BUTTON_SECONDARY}
            disabled={isPending}
            onClick={handleCashCollected}
          >
            Cobré el efectivo
          </button>
        )}
      </>
    );
  }

  if (!primaryActions && !canCancel) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">{primaryActions}</div>
      {canCancel && (
        <button
          type="button"
          className={BUTTON_DANGER}
          disabled={isPending}
          onClick={() => setConfirm('cancel')}
        >
          Cancelar
        </button>
      )}
      {errorBanner}
    </div>
  );
}
