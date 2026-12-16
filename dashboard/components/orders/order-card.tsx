'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { formatMoneyFromCents } from '../../lib/format/money';
import { formatRelativeMinutes } from '../../lib/format/time';
import type { OrderDto, PaymentMethod } from '../../lib/orders/types';
import { SURFACE_RAISED } from '../../lib/ui/surface';

export type DelayLevel = 'ok' | 'warn' | 'late';

const MS_PER_MINUTE = 60_000;

/**
 * Nivel de demora de un pedido, calculado contra su propio `etaMaxMinutes`
 * (cada pedido tiene el suyo, no hay un umbral global): `warn` al pasar ese
 * máximo desde `createdAt`, `late` al doblarlo. `now` llega siempre por
 * parámetro — nunca `Date.now()` acá adentro — para que el reloj lo controle
 * quien llama y el resultado sea determinista en los tests.
 */
export function delayLevel(order: OrderDto, now: Date): DelayLevel {
  const elapsedMinutes = (now.getTime() - new Date(order.createdAt).getTime()) / MS_PER_MINUTE;

  if (elapsedMinutes >= order.etaMaxMinutes * 2) {
    return 'late';
  }
  if (elapsedMinutes >= order.etaMaxMinutes) {
    return 'warn';
  }
  return 'ok';
}

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Efectivo',
  mercadopago: 'Mercado Pago',
};

const DELAY_LABEL: Record<'warn' | 'late', string> = {
  warn: 'Demorado',
  late: 'Muy demorado',
};

const DELAY_BORDER_CLASS: Record<DelayLevel, string> = {
  ok: 'border-[color:var(--border-glass)]',
  warn: 'border-[color:var(--color-warning)]',
  late: 'border-[color:var(--color-danger)]',
};

/**
 * `SURFACE_RAISED` sin su propio `border border-[var(--border-glass)]`: el
 * borde de la tarjeta lo decide siempre `DELAY_BORDER_CLASS` (vidrio en
 * `ok`, aviso en `warn`/`late`), nunca los dos a la vez — si no, el borde de
 * vidrio de `SURFACE_RAISED` quedaría en el DOM aunque el de aviso lo tape
 * visualmente, y un pedido demorado "conservaría" el de vidrio en el
 * className aunque no se vea.
 */
const SURFACE_RAISED_FILL = SURFACE_RAISED.split(' ')
  .filter((className) => !className.includes('border'))
  .join(' ');

const DELAY_BADGE_CLASS: Record<'warn' | 'late', string> = {
  warn: 'bg-[color:var(--color-warning-soft)] text-[color:var(--color-warning)]',
  late: 'bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]',
};

interface OrderCardProps {
  order: OrderDto;
  /** Reloj de quien renderiza — ninguna lógica de acá llama `Date.now()`. */
  now: Date;
  /** El spec solo pide la dirección en las dos últimas columnas; lo decide `OrderColumns`, esta tarjeta solo obedece. */
  showAddress: boolean;
  onOpen: (id: string) => void;
  /** Botonera de la columna (aceptar/rechazar, listo, asignar repartidor, etc.), provista por quien la usa. */
  actions: ReactNode;
  /** Si esta tarjeta se puede arrastrar (tablero de cocina, Task 6) — `false` por defecto en las otras vistas que reusan esta tarjeta (detalle, historial). */
  draggable?: boolean;
}

/**
 * Tarjeta de pedido del tablero de cocina. Presentacional pura: sin fetch,
 * sin timers propios. Tocar el cuerpo abre el detalle (`onOpen`); las
 * acciones viven en una zona separada, debajo de una línea divisoria, igual
 * que en el mockup del spec — así un toque sobre un botón de acción nunca
 * dispara también `onOpen` (no son el mismo elemento ni están anidados).
 */
export function OrderCard({ order, now, showAddress, onOpen, actions, draggable = false }: OrderCardProps) {
  const delay = delayLevel(order, now);
  // Suma de `quantity` de cada línea, no la cantidad de líneas: una sola
  // línea puede representar varias pizzas idénticas
  // (`lineTotalCents = unitPriceCents * quantity` en el backend). Cocina
  // necesita saber cuántas pizzas arma, no cuántas líneas distintas hay.
  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const isPaid = order.paymentStatus === 'approved';

  // Llamado siempre (las reglas de hooks no admiten condicionarlo a
  // `draggable`); sus `attributes`/`listeners` sólo se aplican al cuerpo
  // clickeable más abajo cuando `draggable` es `true` — sin eso, una tarjeta
  // no arrastrable (detalle, historial) queda igual que antes.
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: order.id });
  const travelling = draggable && isDragging;

  function handleOpen() {
    onOpen(order.id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleOpen();
    }
  }

  return (
    <article
      ref={draggable ? setNodeRef : undefined}
      className={`flex flex-col gap-3 rounded-[var(--radius-lg)] border ${SURFACE_RAISED_FILL} ${
        travelling ? 'border-[color:var(--border-glass-strong)] opacity-50' : DELAY_BORDER_CLASS[delay]
      }`}
    >
      <div
        {...(draggable ? { ...attributes, ...listeners } : {})}
        role="button"
        tabIndex={0}
        aria-label={`Pedido #${order.orderNumber}`}
        onClick={handleOpen}
        onKeyDown={handleKeyDown}
        className="flex cursor-pointer flex-col gap-2 px-4 py-4 text-[length:var(--font-size-base)]"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            #{order.orderNumber}
          </span>
          <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
            {formatRelativeMinutes(new Date(order.createdAt), now)}
          </span>
        </div>

        {delay !== 'ok' && (
          <span
            className={`self-start rounded-[var(--radius-sm)] px-2 py-0.5 text-[length:var(--font-size-2xs)] font-semibold ${DELAY_BADGE_CLASS[delay]}`}
          >
            {DELAY_LABEL[delay]}
          </span>
        )}

        <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          {itemCount} {itemCount === 1 ? 'ítem' : 'ítems'}
        </span>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            {isPaid ? 'Pagado' : PAYMENT_METHOD_LABEL[order.paymentMethod]}
          </span>
          <span className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
            {formatMoneyFromCents(order.totalCents)}
          </span>
        </div>

        {showAddress && (
          <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
            {order.address.formattedAddress}
          </span>
        )}
      </div>

      {actions && (
        <div className="flex flex-col gap-2 border-t border-[color:var(--color-line)] px-4 py-3">{actions}</div>
      )}
    </article>
  );
}
