'use client';

import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchOrder } from '../../lib/orders/api';
import { formatMoneyFromCents } from '../../lib/format/money';
import { OrderStatusChip } from './order-status-chip';
import type { PricedHalf, PricedItem } from '../../lib/orders/types';
import { SURFACE_RAISED } from '../../lib/ui/surface';

interface OrderDetailProps {
  orderId: string;
  token: string;
  onClose: () => void;
  /** Botonera que arma quien usa este componente (Task 10/11) — acá solo se reserva el lugar, nunca se construye. */
  actions: ReactNode;
}

/**
 * Orden de visualización de una mitad — nunca el orden en que llegó en el
 * array. El backend (`loadOrderDtos` en
 * `backend/src/modules/orders/orders.service.ts`) ordena
 * `order_item_halves` por `order by id asc`, y `id` es un UUID v4 aleatorio
 * (ver la migración `1795898950700-orders-and-payments.ts`) que no
 * correlaciona con `half` ni con el orden de inserción: en producción puede
 * llegar `right` antes que `left` más o menos la mitad de las veces. Por
 * eso cada lugar que necesita "left antes que right" ordena explícitamente
 * con este mapa en vez de confiar en la posición del array.
 */
const HALF_ORDER: Record<PricedHalf['half'], number> = { full: 0, left: 0, right: 1 };

/** Copia de `halves` ordenada para mostrar: `left` (o la única `full`) antes que `right`. */
function orderedHalves(halves: PricedHalf[]): PricedHalf[] {
  return [...halves].sort((a, b) => HALF_ORDER[a.half] - HALF_ORDER[b.half]);
}

/**
 * Nombre(s) de producto de un ítem, listos para mostrar. Una pizza entera
 * (una sola mitad `'full'`) muestra solo su nombre, sin la etiqueta
 * "Mitad:" — esa etiqueta solo tiene sentido cuando hay dos productos
 * distintos que distinguir. Una pizza partida siempre junta sus dos mitades
 * en el orden `left` → `right`, ya ordenadas por quien llama con
 * `orderedHalves` — nunca el orden posicional del array que llegó.
 */
function productSummary(halves: PricedHalf[]): string {
  if (halves.length === 1) {
    return halves[0].productNameSnapshot;
  }
  return `Mitad: ${halves.map((half) => half.productNameSnapshot).join(' / ')}`;
}

/** "Sin {ingrediente}" para un `remove`, "Extra: {ingrediente}" para un `add". */
function modifierLabel(modifier: PricedHalf['modifiers'][number]): string {
  return modifier.kind === 'remove' ? `Sin ${modifier.nameSnapshot}` : `Extra: ${modifier.nameSnapshot}`;
}

function OrderItemRow({ item }: { item: PricedItem }) {
  const halves = orderedHalves(item.halves);

  return (
    <li className="flex flex-col gap-2 border-b border-[color:var(--color-line)] py-3 last:border-b-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          {item.sizeNameSnapshot} · {item.crustNameSnapshot}
        </span>
        <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          x{item.quantity} — {formatMoneyFromCents(item.lineTotalCents)}
        </span>
      </div>

      <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]">
        {productSummary(halves)}
      </span>

      <ul className="flex flex-col gap-1 pl-3">
        {halves.map((half) => (
          <li key={half.half} className="flex flex-col gap-0.5">
            {item.halves.length > 1 && (
              <span className="text-[length:var(--font-size-xs)] font-semibold text-[color:var(--color-text-secondary)]">
                {half.productNameSnapshot}
              </span>
            )}
            {half.modifiers.map((modifier, index) => (
              <span
                key={`${half.half}-${modifier.optionId ?? modifier.ingredientId ?? index}`}
                className="text-[length:var(--font-size-xs)] text-[color:var(--color-text-secondary)]"
              >
                {modifierLabel(modifier)}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </li>
  );
}

/**
 * Pantalla completa con todo lo que hay que saber de un pedido: cada
 * pizza (tamaño, masa, mitades, modificadores), la dirección de entrega,
 * los descuentos aplicados y el total. Solo lee y muestra — no construye
 * sus propios botones de acción, `actions` es un slot que llena quien lo
 * usa (Task 10/11, con `<OrderActions>`).
 *
 * Sin nota por ítem: el backend no tiene ese campo (ver "Huecos y
 * supuestos" del plan). La única nota que existe en todo el pedido es
 * `address.referenceNote`, y no se renderiza nada cuando es `null`.
 */
export function OrderDetail({ orderId, token, onClose, actions }: OrderDetailProps) {
  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => fetchOrder(token, orderId),
  });

  const order = orderQuery.data;

  return (
    // Revisión final (Important 2): antes este `<div>` era, él solo, tanto
    // el telón a pantalla completa COMO la superficie de lectura — el texto
    // se leía directamente contra `--surface-scrim` (70% de opacidad, sin
    // blur), con el tablero moviéndose detrás a través suyo. Medido por la
    // revisión, eso daba un contraste de ~2.3–3.7:1, por debajo del 4.5:1
    // que pide el proyecto y por debajo del "85–90% de opacidad para
    // superficies de vidrio sobre contenido en movimiento" del spec global.
    // Ahora hay dos capas: este `<div>` externo es SOLO el telón (mismo
    // `--surface-scrim`, deliberadamente SIN `backdrop-blur-*`) y el panel
    // interior de abajo es la superficie de lectura real, con
    // `SURFACE_RAISED` — nunca `SURFACE_CHROME`. No es una preferencia de
    // estilo: `SURFACE_CHROME` trae su propio `backdrop-blur-*`, y
    // `AssignRiderDialog` (z-60, su propio telón `SURFACE_SCRIM` con blur)
    // puede abrirse ENCIMA de este detalle (z-50) a la vez. Si el panel de
    // acá también blureara, con los dos diálogos abiertos habría dos capas
    // de blur apiladas — exactamente lo que una decisión de diseño anterior
    // de este plan prohibió (sobre-blureo visual + costo de GPU
    // desperdiciado en una tablet). `SURFACE_RAISED` da el mismo look de
    // vidrio a 85–90% de opacidad sin blur, así que esa invariante queda
    // intacta con los dos diálogos montados a la vez.
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[color:var(--surface-scrim)] p-4">
      <div
        className={`flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-[var(--radius-lg)] ${SURFACE_RAISED}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 py-3">
          <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
            {order ? `Pedido #${order.orderNumber}` : 'Pedido'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
          >
            Cerrar
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {orderQuery.isLoading && (
            <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
              Cargando pedido…
            </p>
          )}

          {orderQuery.isError && (
            <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-danger)]">
              No se pudo cargar el pedido.
            </p>
          )}

          {order && (
            <div className="flex flex-col gap-4">
              <OrderStatusChip status={order.status} />

              <ul className="flex flex-col">
                {order.items.map((item, index) => (
                  <OrderItemRow key={`${item.sizeId}-${item.crustId}-${index}`} item={item} />
                ))}
              </ul>

              <div className="flex flex-col gap-1 border-t border-[color:var(--color-line)] pt-3">
                <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
                  {order.address.formattedAddress}
                </span>
                {order.address.referenceNote && (
                  <span
                    data-testid="order-detail-reference-note"
                    className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]"
                  >
                    {order.address.referenceNote}
                  </span>
                )}
              </div>

              {order.discounts.length > 0 && (
                <div className="flex flex-col gap-1 border-t border-[color:var(--color-line)] pt-3">
                  {order.discounts.map((discount, index) => (
                    <div key={`${discount.origin}-${index}`} className="flex items-center justify-between gap-2">
                      <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
                        {discount.labelSnapshot}
                      </span>
                      <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
                        {formatMoneyFromCents(-discount.amountCents)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-[color:var(--color-line)] pt-3">
                <span className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
                  Total
                </span>
                <span className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
                  {formatMoneyFromCents(order.totalCents)}
                </span>
              </div>
            </div>
          )}
        </div>

        {actions && (
          <div className="flex flex-col gap-2 border-t border-[color:var(--color-line)] px-4 py-3">{actions}</div>
        )}
      </div>
    </div>
  );
}
