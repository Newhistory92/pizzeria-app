import { KITCHEN_COLUMNS, type OrderStatus, type RiderDto } from './types';

export type DropOutcome =
  | { kind: 'accept' }
  | { kind: 'ready' }
  | { kind: 'rider' }
  | { kind: 'noop' }
  | { kind: 'invalid'; message: string };

export type RiderDecision =
  | { kind: 'auto'; riderId: string }
  | { kind: 'ask' }
  | { kind: 'none' }
  | { kind: 'unknown' };

/** Los tres avances permitidos en el tablero: cada par (desde, hasta) y su acción. */
const ALLOWED_DROPS: ReadonlyArray<{ from: OrderStatus; to: OrderStatus; outcome: DropOutcome }> = [
  { from: 'pending_acceptance', to: 'accepted', outcome: { kind: 'accept' } },
  { from: 'accepted', to: 'ready', outcome: { kind: 'ready' } },
  { from: 'ready', to: 'on_the_way', outcome: { kind: 'rider' } },
];

/** Etiquetas en español para los estados que no tienen columna en el tablero. */
const STATUS_LABELS: Partial<Record<OrderStatus, string>> = {
  pending_payment: 'PENDIENTE DE PAGO',
  delivered: 'ENTREGADO',
  rejected: 'RECHAZADO',
  cancelled: 'CANCELADO',
  expired: 'EXPIRADO',
};

function labelOf(status: OrderStatus): string {
  const column = KITCHEN_COLUMNS.find((c) => c.status === status);
  if (column) return column.label;
  return STATUS_LABELS[status] ?? status;
}

export function resolveDrop(from: OrderStatus, to: OrderStatus): DropOutcome {
  if (from === to) return { kind: 'noop' };
  const allowed = ALLOWED_DROPS.find((d) => d.from === from && d.to === to);
  if (allowed) return allowed.outcome;
  return {
    kind: 'invalid',
    message: `No se puede pasar de ${labelOf(from)} a ${labelOf(to)}.`,
  };
}

export function decideRider(riders: RiderDto[] | undefined): RiderDecision {
  if (riders === undefined) return { kind: 'unknown' };
  const available = riders.filter((r) => r.available);
  if (available.length === 0) return { kind: 'none' };
  if (available.length === 1) return { kind: 'auto', riderId: available[0].userId };
  return { kind: 'ask' };
}
