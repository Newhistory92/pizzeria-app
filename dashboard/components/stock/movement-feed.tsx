'use client';

import { useQuery } from '@tanstack/react-query';
import { formatHistoryDate } from '../../lib/format/date';
import { formatMoneyFromCents } from '../../lib/format/money';
import { fetchMovements } from '../../lib/stock/api';
import { formatStockQuantity } from '../../lib/stock/quantity';
import type { StockMovement } from '../../lib/stock/types';

export interface MovementFeedProps {
  token: string;
  /**
   * Por defecto `true` — se expone para que el host (pantalla de Stock,
   * Task 11) pueda aplicarle el mismo patrón `enabled: isAdmin` que usa
   * `/productos` con sus queries admin-only (ver brief Task 11), aunque acá
   * sea cinturón y tiradores: este componente sólo llega a montarse dentro
   * de una pantalla ya restringida a `admin` por `SessionGate`.
   */
  enabled?: boolean;
}

/**
 * Tope del historial GLOBAL — más alto que el límite por insumo de
 * `IngredientPanel` (Task 8: 50) porque acá se mezclan los movimientos de
 * TODOS los insumos en una sola lista, no los de uno solo.
 */
const MOVEMENT_FEED_LIMIT = 100;

/**
 * Clave de React Query propia de este feed — nunca `stockMovementsQueryKey`
 * (Task 6), que identifica el historial de UN insumo puntual. Este feed no
 * manda `ingredientId` a `fetchMovements`, así que necesita una clave propia
 * que nunca podría confundirse con la de `IngredientPanel`.
 */
export const MOVEMENT_FEED_QUERY_KEY = ['stock-movements-feed'] as const;

/** Mismas etiquetas que `IngredientPanel` (Task 8) para los cuatro tipos posibles. */
const MOVEMENT_TYPE_LABEL: Record<string, string> = {
  purchase: 'Compra',
  waste: 'Merma',
  adjustment: 'Ajuste',
  consumption: 'Consumo',
};

/**
 * Historial de movimientos de TODOS los insumos ("Movimientos", Task 11) —
 * a diferencia de `IngredientPanel` (Task 8), que pide
 * `fetchMovements(token, { ingredientId, limit })` para UN insumo puntual,
 * acá el mismo `fetchMovements` viaja SIN `ingredientId`: es justo esa
 * omisión la que el backend (`GET /admin/inventory/movements/detailed`,
 * Task 5) interpreta como "todos los insumos".
 *
 * Mismas convenciones visuales de fila que `IngredientPanel.MovementRow`
 * (fecha, motivo de una merma, número de pedido de un consumo, quién lo
 * cargó, costo unitario si viene) — acá se le suma el nombre del insumo, que
 * acá sí hace falta porque la lista mezcla insumos distintos.
 *
 * Fecha + precio pagado (Finding 3, ronda final): el propósito declarado de
 * este feed es "auditar el día" — sin fecha eso no tiene sentido, y el
 * diseño pide el precio pagado como uno de los cuatro datos de esta fila.
 * `unitCostCents` sigue siendo `null` para un consumo o cualquier movimiento
 * sin precio registrado — eso NO se fuerza acá, se sigue mostrando sólo
 * cuando viene.
 */
export function MovementFeed({ token, enabled = true }: MovementFeedProps) {
  const query = useQuery({
    queryKey: MOVEMENT_FEED_QUERY_KEY,
    queryFn: () => fetchMovements(token, { limit: MOVEMENT_FEED_LIMIT }),
    enabled,
  });

  return (
    <div className="flex flex-col gap-2">
      {query.isLoading && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
          Cargando movimientos…
        </p>
      )}

      {query.isError && (
        <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
          No se pudo cargar el historial.
        </p>
      )}

      {query.data && query.data.length === 0 && (
        <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
          Todavía no hay movimientos.
        </p>
      )}

      {query.data && query.data.length > 0 && (
        // Orden tal cual lo manda el backend (`created_at desc, id desc`,
        // Task 5) — nunca un re-sort acá, mismo criterio que
        // `IngredientPanel`.
        <ul aria-label="Historial de movimientos" className="flex flex-col gap-2">
          {query.data.map((movement) => (
            <MovementFeedRow key={movement.id} movement={movement} />
          ))}
        </ul>
      )}
    </div>
  );
}

function MovementFeedRow({ movement }: { movement: StockMovement }) {
  const label = MOVEMENT_TYPE_LABEL[movement.type] ?? movement.type;

  return (
    <li className="flex flex-col gap-0.5 border-b border-[color:var(--color-line)] pb-2 text-[length:var(--font-size-sm)]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[color:var(--color-text-primary)]">{movement.ingredientName}</span>
        <span className="font-medium text-[color:var(--color-text-secondary)]">{label}</span>
        <span className="font-semibold text-[color:var(--color-text-primary)]">
          {formatStockQuantity(movement.quantity)}
        </span>
      </div>
      {/* Finding 3 (ronda final): fecha del movimiento — sin esto, "auditar el día" (propósito declarado de este feed) no tenía forma de cumplirse. */}
      <span className="font-medium text-[color:var(--color-text-secondary)]">
        {formatHistoryDate(movement.createdAt)}
      </span>
      {/* `orderNumber` es el entero legible del pedido — nunca el uuid (Task 6). */}
      {movement.orderNumber !== null && (
        <span className="font-medium text-[color:var(--color-text-secondary)]">
          Pedido #{movement.orderNumber}
        </span>
      )}
      {movement.reason && (
        <span className="font-medium text-[color:var(--color-text-secondary)]">{movement.reason}</span>
      )}
      {movement.createdByName && (
        <span className="font-medium text-[color:var(--color-text-muted)]">{movement.createdByName}</span>
      )}
      {/* Finding 3 (ronda final): precio pagado — el diseño lo pide como uno de los cuatro datos de esta fila, y antes se omitía pese al comentario que decía lo contrario. */}
      {movement.unitCostCents !== null && (
        <span className="font-medium text-[color:var(--color-text-muted)]">
          {formatMoneyFromCents(movement.unitCostCents)}
        </span>
      )}
    </li>
  );
}
