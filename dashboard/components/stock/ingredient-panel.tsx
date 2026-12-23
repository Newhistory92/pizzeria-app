'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatHistoryDate } from '../../lib/format/date';
import { formatMoneyFromCents } from '../../lib/format/money';
import { fetchMovements, registerMovement, updateIngredient } from '../../lib/stock/api';
import { formatStockQuantity } from '../../lib/stock/quantity';
import type { StockIngredient, StockMovement } from '../../lib/stock/types';
import { STOCK_QUERY_KEY, stockMovementsQueryKey } from '../../lib/stock/use-stock';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_PRIMARY, MovementForm } from './movement-form';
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
 * Un aviso pendiente: la última compra exitosa de `ingredientId` pagó
 * `paidCents`, distinto del costo de referencia (`referenceCents`) que tenía
 * el insumo en ese momento. Nunca se guarda el insumo entero acá — sólo lo
 * que hace falta para el PATCH de "Actualizar" (brief Task 9: ese PATCH
 * manda ÚNICAMENTE `costPerUnitCents`, nunca `stockQuantity` ni ningún otro
 * campo del insumo).
 */
interface PendingCostNotice {
  ingredientId: string;
  paidCents: number;
  referenceCents: number;
}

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

  /**
   * Revisión (Important, revisor de Task 8): `ingredient.ingredientId`
   * actual, en un ref — así `onSuccess` (que corre en el momento en que la
   * mutación resuelve, no en el momento en que se la llamó) puede comparar
   * contra el insumo seleccionado AHORA, nunca contra el que estaba
   * seleccionado cuando se mandó el movimiento.
   */
  const selectedIngredientIdRef = useRef(ingredient.ingredientId);
  selectedIngredientIdRef.current = ingredient.ingredientId;

  /**
   * Aviso de costo de referencia (brief Task 9). Vive en este panel — no en
   * `MovementForm` ni en una pieza aparte — porque depende del resultado de
   * la MISMA mutación que ya es dueña de acá (`movementMutation`), igual que
   * `formResetToken`.
   */
  const [costNotice, setCostNotice] = useState<PendingCostNotice | null>(null);

  const movementMutation = useMutation({
    mutationFn: (input: MovementFormInput & { ingredientId: string }) => registerMovement(token, input),
    // Revisión: sólo bumpea `formResetToken` (y así remonta `MovementForm`,
    // vaciándolo) si la mutación que acaba de resolver sigue siendo la del
    // insumo ACTUALMENTE seleccionado. Sin este chequeo, un movimiento
    // todavía en vuelo cuando el usuario ya cambió de insumo (ver
    // `IngredientTable`/Task 10) llegaría tarde y forzaría el reset del
    // formulario de un insumo DISTINTO, en el que el usuario puede estar
    // tipeando algo nuevo sin ninguna relación con ese envío viejo.
    onSuccess: (_data, variables) => {
      if (variables.ingredientId === selectedIngredientIdRef.current) {
        setFormResetToken((token) => token + 1);

        // Mismo chequeo que arriba (`variables.ingredientId` sigue siendo el
        // insumo seleccionado): sólo entonces `ingredient.costPerUnitCents`
        // de este render es, sin dudas, el costo de referencia DE ESE
        // insumo — nunca el de uno distinto al que se cambió mientras la
        // mutación estaba en vuelo. El aviso dispara sólo tras una COMPRA
        // (`type === 'purchase'`) con precio provisto (`unitCostCents` no es
        // `undefined` — `0` es un precio real, ver `registerMovement`) que
        // difiere del costo de referencia actual; cualquier otro resultado
        // (otro tipo de movimiento, sin precio, o precio igual) descarta un
        // aviso previo en vez de dejarlo mostrando números ya viejos.
        if (
          variables.type === 'purchase' &&
          variables.unitCostCents !== undefined &&
          variables.unitCostCents !== ingredient.costPerUnitCents
        ) {
          setCostNotice({
            ingredientId: variables.ingredientId,
            paidCents: variables.unitCostCents,
            referenceCents: ingredient.costPerUnitCents,
          });
        } else {
          setCostNotice(null);
        }
      }
    },
    // Mismo motivo que `useStock` (Task 6): sin estado optimista, porque el
    // stock resultante depende del servidor. `onSettled` (no `onSuccess`)
    // para que tanto un envío exitoso como uno fallido dejen la lista de
    // insumos y el historial del insumo AL QUE CORRESPONDÍA ese movimiento
    // (`variables.ingredientId`, no el `ingredient` actual — pueden diferir
    // si ya se cambió de insumo) con una lectura fresca.
    onSettled: (_data, _error, variables) => {
      void queryClient.invalidateQueries({ queryKey: STOCK_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: stockMovementsQueryKey(variables.ingredientId) });
    },
  });

  /**
   * Revisión (Important): sin esto, un error (o un `isPending` que no
   * llegó a asentarse) del movimiento del insumo ANTERIOR seguía viviendo
   * en este mismo `movementMutation` —la misma instancia del hook persiste
   * mientras `IngredientPanel` no se desmonte— y se colaba en el
   * `MovementForm` del insumo RECIÉN seleccionado. Mismo patrón "ajustar
   * estado durante el render" que ya usa `MovementForm` para su propio
   * `loadedIngredientId` (ver su comentario, modelado sobre `ProductEditor`):
   * al detectar el cambio de insumo, se llama a `movementMutation.reset()`
   * una sola vez, antes de que este render pinte nada.
   */
  const [loadedIngredientId, setLoadedIngredientId] = useState(ingredient.ingredientId);
  if (loadedIngredientId !== ingredient.ingredientId) {
    setLoadedIngredientId(ingredient.ingredientId);
    movementMutation.reset();
    // Mismo motivo: un aviso de costo pendiente es del insumo ANTERIOR — no
    // tiene sentido (ni números correctos) una vez que se cambió de fila.
    setCostNotice(null);
  }

  const movementError = movementMutation.error instanceof Error ? movementMutation.error.message : null;

  /**
   * `updateIngredient` recibe `Partial<IngredientFormInput>` — acá se manda
   * ÚNICAMENTE `costPerUnitCents`, nunca `name`/`unit`/`minStock` (que ni
   * siquiera están en `costNotice`) y mucho menos `stockQuantity` (ese campo
   * ni existe en `IngredientFormInput`: el PATCH de catálogo lo acepta por
   * fuera de este tipo, y esta pantalla —auditoría de movimientos— no puede
   * usarlo nunca para tocar el stock por la puerta de atrás).
   */
  const updateCostMutation = useMutation({
    mutationFn: (notice: PendingCostNotice) =>
      updateIngredient(token, notice.ingredientId, { costPerUnitCents: notice.paidCents }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STOCK_QUERY_KEY });
    },
    onSettled: () => {
      setCostNotice(null);
    },
  });

  function handleUpdateCost() {
    if (costNotice) {
      updateCostMutation.mutate(costNotice);
    }
  }

  function handleDismissCostNotice() {
    setCostNotice(null);
  }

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
        onSubmit={(input) => movementMutation.mutate({ ...input, ingredientId: ingredient.ingredientId })}
        isPending={movementMutation.isPending}
        error={movementError}
      />

      {costNotice && costNotice.ingredientId === ingredient.ingredientId && (
        <div
          className={`flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] p-3 ${SURFACE_RAISED}`}
        >
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-primary)]">
            Pagaste {formatMoneyFromCents(costNotice.paidCents)}, pero el costo de referencia actual es{' '}
            {formatMoneyFromCents(costNotice.referenceCents)}. ¿Actualizar el costo de referencia? Ese costo es el
            que se usa para calcular cuánto sale cada pizza.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className={BUTTON_PRIMARY}
              disabled={updateCostMutation.isPending}
              onClick={handleUpdateCost}
            >
              Actualizar
            </button>
            <button
              type="button"
              className={BUTTON_SECONDARY}
              disabled={updateCostMutation.isPending}
              onClick={handleDismissCostNotice}
            >
              Dejar como está
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Historial
        </span>

        {movementsQuery.isLoading && (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
            Cargando historial…
          </p>
        )}

        {movementsQuery.isError && (
          <p role="alert" className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-danger)]">
            No se pudo cargar el historial.
          </p>
        )}

        {movementsQuery.data && movementsQuery.data.length === 0 && (
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-muted)]">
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
      {/* Finding 3 (ronda final): fecha y hora del movimiento — antes este historial no mostraba ninguna. */}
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
      {movement.unitCostCents !== null && (
        <span className="font-medium text-[color:var(--color-text-muted)]">
          {formatMoneyFromCents(movement.unitCostCents)}
        </span>
      )}
    </li>
  );
}
