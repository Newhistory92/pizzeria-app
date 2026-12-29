import type { OrderDto, OrderStatus } from '@/types/api';

/**
 * Task 4 de la rebanada 3 (seguimiento), §7.6 del spec: convierte un
 * `OrderDto` en los tres pasos de tracking para el cliente, la ventana de
 * tiempo estimado, si el pedido está demorado y el titular de cada estado
 * interno. Módulo de lógica pura, sin React — las pantallas lo consumen en
 * tareas posteriores de este mismo plan.
 */

export type TrackingStepKey = 'confirmado' | 'en_camino' | 'entregado';

export interface TrackingStep {
  key: TrackingStepKey;
  label: string;
  at: string | null;
  done: boolean;
}

export interface EstimatedWindow {
  fromLabel: string;
  toLabel: string;
}

/**
 * Orden de progreso de un pedido en camino a entregarse. `rejected`,
 * `cancelled` y `expired` quedan fuera a propósito: son ramas terminales de
 * fracaso, no un paso más adelante en esta escalera.
 */
const STATUS_PROGRESSION: OrderStatus[] = [
  'pending_payment',
  'pending_acceptance',
  'accepted',
  'ready',
  'on_the_way',
  'delivered',
];

/**
 * Cada paso visible tiene un único estado "propio" (el que le da su hora).
 * `ready` no tiene paso propio: comparte titular con `accepted` (ver
 * `STATUS_HEADLINES`) y, para el progreso de los pasos, basta con que
 * `accepted` ya esté prendido.
 */
const STEP_DEFINITIONS: Array<{ key: TrackingStepKey; label: string; ownStatus: OrderStatus }> = [
  { key: 'confirmado', label: 'Confirmado', ownStatus: 'accepted' },
  { key: 'en_camino', label: 'En camino', ownStatus: 'on_the_way' },
  { key: 'entregado', label: 'Entregado', ownStatus: 'delivered' },
];

/** `Date.parse` inválido cuenta como ausente, nunca como "Invalid Date" en pantalla. */
function parseAt(at: string): number | null {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `HH:MM` en hora local a partir de un instante absoluto en ms. */
function formatLocalTime(ms: number): string {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function trackingSteps(order: OrderDto): TrackingStep[] {
  const maxRank = order.statusHistory.reduce((max, entry) => {
    const rank = STATUS_PROGRESSION.indexOf(entry.status);
    return rank > max ? rank : max;
  }, -1);

  return STEP_DEFINITIONS.map(({ key, label, ownStatus }) => {
    const ownEntry = order.statusHistory.find((entry) => entry.status === ownStatus);
    const ownRank = STATUS_PROGRESSION.indexOf(ownStatus);
    const done = ownEntry !== undefined || maxRank > ownRank;
    const ownMs = ownEntry ? parseAt(ownEntry.at) : null;
    const at = ownMs !== null ? formatLocalTime(ownMs) : null;
    return { key, label, at, done };
  });
}

export function estimatedWindow(order: OrderDto): EstimatedWindow | null {
  const acceptedEntry = order.statusHistory.find((entry) => entry.status === 'accepted');
  if (!acceptedEntry) return null;

  const acceptedMs = parseAt(acceptedEntry.at);
  if (acceptedMs === null) return null;

  const fromMs = acceptedMs + order.etaMinMinutes * 60_000;
  const toMs = acceptedMs + order.etaMaxMinutes * 60_000;
  return { fromLabel: formatLocalTime(fromMs), toLabel: formatLocalTime(toMs) };
}

export function isRunningLate(order: OrderDto, now: Date): boolean {
  if (!isLiveOrder(order.status)) return false;

  const acceptedEntry = order.statusHistory.find((entry) => entry.status === 'accepted');
  if (!acceptedEntry) return false;

  const acceptedMs = parseAt(acceptedEntry.at);
  if (acceptedMs === null) return false;

  const upperBoundMs = acceptedMs + order.etaMaxMinutes * 60_000;
  return now.getTime() > upperBoundMs;
}

export interface TrackingHeadline {
  /**
   * La ventana de ETA a mostrar, o `null` si no corresponde — ya sea porque
   * todavía no hay ancla (`estimatedWindow` ya resuelve ese caso) o porque el
   * pedido está demorado (`runningLate`, abajo): nunca las dos cosas juntas.
   */
  window: EstimatedWindow | null;
  /** `true` si pasó la hora de arriba del rango y el pedido sigue sin llegar. */
  runningLate: boolean;
}

/**
 * Hallazgo Important 2 de la revisión final: `order/[id].tsx` (Task 7, fix de
 * revisión) ya resolvía bien "la ventana, o el aviso de demora en su lugar,
 * nunca las dos" (§7.5 del spec) pero esa lógica vivía inline en la pantalla
 * y nunca se reusó en `active-order-banner.tsx` — la franja del inicio
 * seguía mostrando una ventana vencida. Este helper junta
 * `estimatedWindow`/`isRunningLate` en una sola decisión, para que ambos
 * lugares la llamen igual en vez de reimplementarla cada uno a su manera.
 */
export function trackingHeadline(order: OrderDto, now: Date): TrackingHeadline {
  const window = estimatedWindow(order);
  if (window === null) {
    return { window: null, runningLate: false };
  }
  const runningLate = isRunningLate(order, now);
  return { window: runningLate ? null : window, runningLate };
}

/**
 * Reemplazo del `STATUS_TEXT` que vivía en `app/(customer)/order/[id].tsx`:
 * mismos textos para `rejected`/`cancelled`/`expired`, y `accepted`/`ready`
 * ahora comparten uno solo. `pending_payment` no tiene titular propio —esa
 * rama la resuelve la pantalla con "Verificando pago…" y el caso de pago
 * rechazado— así que devuelve cadena vacía, igual que el lookup original.
 */
const STATUS_HEADLINES: Record<OrderStatus, string> = {
  pending_payment: '',
  pending_acceptance: 'Esperando que el local lo acepte.',
  accepted: 'El local está preparando tu pedido.',
  ready: 'El local está preparando tu pedido.',
  on_the_way: 'Tu pedido está en camino.',
  delivered: 'Pedido entregado.',
  rejected: 'El local rechazó tu pedido.',
  cancelled: 'Pedido cancelado.',
  expired: 'El pedido venció sin confirmarse.',
};

export function statusHeadline(status: OrderStatus): string {
  return STATUS_HEADLINES[status];
}

/**
 * Definición de "pedido vivo" de las Global Constraints: entre que el local
 * lo acepta y que sale en camino, todavía nada terminó. La usan las tareas
 * 6, 9 y 10 de este plan.
 */
const LIVE_STATUSES: OrderStatus[] = ['pending_acceptance', 'accepted', 'ready', 'on_the_way'];

export function isLiveOrder(status: OrderStatus): boolean {
  return LIVE_STATUSES.includes(status);
}
