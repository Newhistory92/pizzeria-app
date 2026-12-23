'use client';

import type { MouseEvent } from 'react';
import { formatMoneyFromCents } from '../../lib/format/money';
import type { ProductListItem } from '../../lib/products/types';
import { SURFACE_RAISED, SURFACE_SUNKEN } from '../../lib/ui/surface';

interface ProductCardProps {
  product: ProductListItem;
  /** La request de disponibilidad de ESTE producto sigue en vuelo. */
  pending: boolean;
  /** Mensaje del último fallo de disponibilidad de ESTE producto, o null. */
  error: string | null;
  canEdit: boolean;
  onToggle(active: boolean): void;
  onOpen(): void;
}

/**
 * Texto del precio según la regla del spec: "desde $X" con más de un tamaño
 * activo, "$X" con uno solo, y "Sin precio" (con el color de aviso) cuando no
 * hay precio base — nunca "NaN", aunque `activeSizeCount` sea 0.
 */
function priceLabel(product: ProductListItem): { text: string; missing: boolean } {
  if (product.fromPriceCents === null) {
    return { text: 'Sin precio', missing: true };
  }
  const formatted = formatMoneyFromCents(product.fromPriceCents);
  if (product.activeSizeCount > 1) {
    return { text: `desde ${formatted}`, missing: false };
  }
  return { text: formatted, missing: false };
}

const SWITCH_BASE =
  'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-[color:var(--border-glass-strong)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Tarjeta de un producto del listado. Presentacional pura: sin hooks ni fetch.
 * El cuerpo abre el editor (`onOpen`) solo si `canEdit`; el interruptor de
 * disponibilidad vive fuera de ese cuerpo y frena la propagación para no
 * abrir el editor al tocarlo.
 */
export function ProductCard({ product, pending, error, canEdit, onToggle, onOpen }: ProductCardProps) {
  const price = priceLabel(product);
  const initial = product.name.trim().charAt(0).toUpperCase();

  function handleSwitchClick(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    onToggle(!product.active);
  }

  return (
    <article
      className={`flex flex-col gap-3 rounded-[var(--radius-lg)] ${SURFACE_RAISED} ${
        product.active ? '' : 'opacity-60'
      }`}
    >
      <button
        type="button"
        disabled={!canEdit}
        onClick={canEdit ? onOpen : undefined}
        aria-label={`Editar ${product.name}`}
        className="flex flex-col gap-3 px-4 pt-4 text-left disabled:cursor-default"
      >
        {product.imageThumbUrl ? (
          <img
            src={product.imageThumbUrl}
            alt=""
            className="aspect-square w-full rounded-[var(--radius-md)] object-cover"
          />
        ) : (
          <div
            aria-hidden="true"
            className={`flex aspect-square w-full items-center justify-center rounded-[var(--radius-md)] ${SURFACE_SUNKEN} text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-muted)]`}
          >
            {initial}
          </div>
        )}

        <div className="flex flex-col gap-1">
          <span className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
            {product.name}
          </span>
          <span className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
            {product.categoryName}
          </span>
          <span
            className={`text-[length:var(--font-size-sm)] font-semibold ${
              price.missing ? 'text-[color:var(--color-warning)]' : 'text-[color:var(--color-text-primary)]'
            }`}
          >
            {price.text}
          </span>
        </div>
      </button>

      <div className="flex items-center justify-between gap-2 px-4 pb-4">
        <span
          className={`text-[length:var(--font-size-sm)] font-semibold ${
            product.active ? 'text-[color:var(--color-success)]' : 'text-[color:var(--color-danger)]'
          }`}
        >
          {product.active ? 'Disponible' : 'Agotado'}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={product.active}
          aria-label={`Disponibilidad de ${product.name}`}
          disabled={pending}
          onClick={handleSwitchClick}
          className={`${SWITCH_BASE} ${
            product.active ? 'bg-[color:var(--color-accent)]' : 'bg-[color:var(--color-card-overlay-soft)]'
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-4 w-4 rounded-full bg-[color:var(--color-text-primary)] transition-transform ${
              product.active ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {error ? (
        <p role="alert" className="px-4 pb-4 text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          {error}
        </p>
      ) : null}
    </article>
  );
}
