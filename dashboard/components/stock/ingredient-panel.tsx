'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatMoneyFromCents } from '../../lib/format/money';
import { fetchMovements, registerMovement } from '../../lib/stock/api';
import { formatStockQuantity } from '../../lib/stock/quantity';
import type { StockIngredient, StockMovement } from '../../lib/stock/types';
import { STOCK_QUERY_KEY, stockMovementsQueryKey } from '../../lib/stock/use-stock';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { MovementForm } from './movement-form';
import type { MovementFormInput } from './movement-form';

export interface IngredientPanelProps {
  token: string;
  ingredient: StockIngredient;
  onEdit(): void;
}

/** Mismo límite que pide el brief Task 8 para `fetchMovements`. */
const MOVEMENT_HISTORY_LIMIT = 50;

const BUTTON_SECONDARY =
  'rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)] shadow-[var(--shadow-button)] transition-colors';

/**
 * Etiqueta de cada tipo de movimiento. `consumption` sólo lo escribe el
 * backend al aceptar un pedido (ver comentario de `StockMovement['type']`,
 * `lib/stock/types.ts`) — nunca algo que este form pueda mandar, pero sigue
 * apareciendo en el historial.
 */
const MOVEMENT_TYPE_LABEL: Record<string, string> = {
  purchase: 'Compra',
  waste: 'Merma',
  adjustment: 'Ajuste',
  consumption: 'Consumo',
};

/**
 * Panel de detalle de UN insumo: el formulario de carga de movimientos
 * (`MovementForm`) y, debajo, su historial. Archivar/reactivar NO vive
 * acá — igual que `ProductEditor` es el único dueño de eliminar un
 * producto, el editor del insumo (Task 10) es el único dueño de archivarlo;
 * este panel sólo abre ese editor con `onEdit`, nunca un botón de archivar
 * propio.
 *
 * Dueño de la mutación de `registerMovement`: `MovementForm` es puramente
 * controlado (recibe `onSubmit`/`isPending`/`error`) y nunca llama a la API
 * por su cuenta.
 */
export function IngredientPanel({ token, ingredient, onEdit }: IngredientPanelProps) {
  const queryClient = useQueryClient();

  const movementsQuery = useQuery({
    queryKey: stockMovementsQueryKey(ingredient.ingredientId),
    queryFn: () =>
      fetchMovements(token, { ingredientId: ingredient.ingredientId, limit: MOVEMENT_HISTORY_LIMIT }),
  });

  /**
   * Fuerza un remount de `MovementForm` tras un envío exitoso — es la única
   * forma confiable de vaciarlo (ver el comentario grande de
   * `MovementForm`): mirar sólo `isPending`/`error` desde ADENTRO de ese
   * componente no alcanza, porque React puede nunca llegar a pintar un
   * render intermedio con `isPending === true` si la mutación resuelve
   * rápido (como en los tests, con MSW). Combina el `ingredientId` para que
   * cambiar de insumo también dé un formulario en blanco, sin depender de
   * que este contador en particular haya cambiado.
   */
  const [formResetToken, setFormResetToken] = useState(0);

  const movementMutation = useMutation({
    mutationFn: (input: MovementFormInput) =>
      registerMovement(token, { ingredientId: ingredient.ingredientId, ...input }),
    // Sólo en éxito — nunca en error, que es justo cuando el formulario
    // tiene que seguir mostrando lo tipeado para que el usuario lo corrija.
    onSuccess: () => {
      setFormResetToken((token) => token + 1);
    },
    // Mismo motivo que `useStock` (Task 6): sin estado optimista, porque el
    // stock resultante depende del servidor. `onSettled` (no `onSuccess`)
    // para que tanto un envío exitoso como uno fallido dejen la lista de
    // insumos y este historial con una lectura fresca.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: STOCK_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: stockMovementsQueryKey(ingredient.ingredientId) });
    },
  });

  const movementError = movementMutation.error instanceof Error ? movementMutation.error.message : null;

  return (
    <div className={`flex flex-col gap-4 rounded-[var(--radius-lg)] p-4 ${SURFACE_RAISED}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
          {ingredient.name}
        </span>
        <button type="button" className={BUTTON_SECONDARY} onClick={onEdit}>
          Editar
        </button>
      </div>

      <MovementForm
        key={`${ingredient.ingredientId}:${formResetToken}`}
        ingredient={ingredient}
        onSubmit={(input) => movementMutation.mutate(input)}
        isPending={movementMutation.isPending}
        error={movementError}
      />

      <div className="flex flex-col gap-2">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Historial
        </span>

        {movementsQuery.isLoading && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            Cargando historial…
          </p>
        )}

        {movementsQuery.isError && (
          <p role="alert" className="text-[length:var(--font-size-sm)] text-[color:var(--color-danger)]">
            No se pudo cargar el historial.
          </p>
        )}

        {movementsQuery.data && movementsQuery.data.length === 0 && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
            Todavía no hay movimientos.
          </p>
        )}

        {movementsQuery.data && movementsQuery.data.length > 0 && (
          // Orden tal cual lo manda `fetchMovements` (el backend ya ordena
          // `created_at desc, id desc`, Task 5) — nunca un re-sort acá.
          <ul aria-label="Historial de movimientos" className="flex flex-col gap-2">
            {movementsQuery.data.map((movement) => (
              <MovementRow key={movement.id} movement={movement} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function MovementRow({ movement }: { movement: StockMovement }) {
  const label = MOVEMENT_TYPE_LABEL[movement.type] ?? movement.type;

  return (
    <li className="flex flex-col gap-0.5 border-b border-[color:var(--color-line)] pb-2 text-[length:var(--font-size-sm)]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[color:var(--color-text-primary)]">{label}</span>
        <span className="font-semibold text-[color:var(--color-text-primary)]">
          {formatStockQuantity(movement.quantity)}
        </span>
      </div>
      {/* `orderNumber` es el entero legible del pedido — nunca el uuid (Task 6). */}
      {movement.orderNumber !== null && (
        <span className="text-[color:var(--color-text-secondary)]">Pedido #{movement.orderNumber}</span>
      )}
      {movement.reason && <span className="text-[color:var(--color-text-secondary)]">{movement.reason}</span>}
      {movement.createdByName && (
        <span className="text-[color:var(--color-text-muted)]">{movement.createdByName}</span>
      )}
      {movement.unitCostCents !== null && (
        <span className="text-[color:var(--color-text-muted)]">
          {formatMoneyFromCents(movement.unitCostCents)}
        </span>
      )}
    </li>
  );
}
