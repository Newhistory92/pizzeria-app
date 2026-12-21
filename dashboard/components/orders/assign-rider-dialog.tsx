'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { assignRider, fetchRiders, markOnTheWay } from '../../lib/orders/api';
import { useOrderAction } from '../../lib/orders/use-order-action';
import type { OrderDto } from '../../lib/orders/types';
import { SURFACE_CHROME, SURFACE_SCRIM } from '../../lib/ui/surface';

interface AssignRiderDialogProps {
  order: OrderDto;
  token: string;
  open: boolean;
  onClose: () => void;
}

/**
 * Diálogo que arma, con dos llamadas separadas del backend, la única acción
 * que el mockup promete en la columna LISTOS: elegir repartidor y pasar el
 * pedido a EN CAMINO. Ver la nota de diseño del brief de la Task 8 —
 * `assign-rider` no cambia el estado del pedido por sí solo, así que acá se
 * encadena con `markOnTheWay` a través de `useOrderAction.run()`, que ya
 * maneja la falta de estado optimista, la reconciliación de caché y el 409.
 *
 * Si `assignRider` tira (p. ej. 409 porque el repartidor dejó de estar
 * disponible o fue dado de baja), el `await` adentro de la función que le
 * pasamos a `run()` corta ahí mismo: `markOnTheWay` nunca se llama, y el
 * pedido queda en `ready` con el error a la vista. Reintentar con el mismo
 * repartidor es inofensivo (`assign-rider` es idempotente del lado del
 * backend), así que el diálogo se queda abierto para permitir justamente
 * eso.
 *
 * Cierre "solo si las dos salieron bien": `useOrderAction.run()` nunca le
 * tira el error de vuelta a quien lo llama (lo guarda en su propio estado
 * interno, consultable con `errorFor(orderId)`), así que no alcanza con
 * cerrar después de un `await run(...)` — eso cerraría también cuando
 * falló. En cambio, un efecto mira la transición de `isPending(order.id)`
 * de "esta orden está en vuelo" a "ya no", y cierra sólo si en ESE momento
 * `errorFor(order.id)` sigue en `null`. Es carrera-segura porque, dentro de
 * `run()`, el `catch` (incluido cualquier `await` adentro, como el refetch
 * ante un 409) siempre termina de ejecutarse — y por lo tanto el error de
 * ESTE pedido ya quedó registrado — antes de que el `finally` lo saque de
 * "en vuelo". No importa si React junta esos dos cambios de estado en el
 * mismo render o no: para cuando este efecto lee `isPending(order.id) ===
 * false`, el `error` que lee en ESE MISMO render ya refleja si hubo falla o
 * no. Un error de una tanda anterior no puede "colarse" en una tanda
 * posterior porque ambos estados viven en la misma instancia del hook y se
 * actualizan en el orden en que se encolaron.
 */
export function AssignRiderDialog({ order, token, open, onClose }: AssignRiderDialogProps) {
  // Instancia propia, no compartida (este diálogo no usa
  // `useSharedOrderAction`): la Task 4 cambió la superficie pública de
  // `useOrderAction` de campos escalares (`pendingOrderId`, `error`,
  // `dismissError()`) a consultas por pedido (`isPending(orderId)`,
  // `errorFor(orderId)`, `dismissError(orderId)`) para que un hook
  // COMPARTIDO entre varias tarjetas pueda tener más de un pedido en vuelo
  // a la vez sin que uno pise el estado del otro — acá, con una instancia
  // propia de un solo pedido, el comportamiento es idéntico al de antes.
  const { run, isPending: isActionPending, errorFor, dismissError } = useOrderAction(token);
  const [selectedRiderId, setSelectedRiderId] = useState<string | null>(null);
  const titleId = useId();
  const wasPendingRef = useRef(false);

  const ridersQuery = useQuery({
    queryKey: ['riders'],
    queryFn: () => fetchRiders(token),
    enabled: open,
  });

  const isPending = isActionPending(order.id);
  const error = errorFor(order.id);

  // Arranca cada apertura con la pizarra limpia: ningún repartidor elegido
  // de la vez anterior. Ajustar estado mientras se renderiza (no en un
  // efecto) es el patrón que React recomienda para "resetear estado cuando
  // cambia una prop" — ver https://react.dev/learn/you-might-not-need-an-effect.
  // Los refs no se tocan acá: el linter de hooks los considera "fuera de
  // React" y prohíbe escribirlos durante el render; por eso `wasPendingRef`
  // se resetea en el efecto de abajo, no en este bloque.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelectedRiderId(null);
    }
  }

  // Resetea el rastreo de "en vuelo" cada vez que el diálogo se reabre —
  // evita que un `wasPendingRef` que quedó en `true` por un cierre manual
  // (botón "Cancelar") dispare un `onClose()` fantasma la próxima vez que
  // la acción termine.
  useEffect(() => {
    if (open) {
      wasPendingRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (wasPendingRef.current && !isPending && error === null) {
      onClose();
    }
    wasPendingRef.current = isPending;
  }, [isPending, error, onClose]);

  if (!open) {
    return null;
  }

  async function handleConfirm() {
    if (!selectedRiderId) {
      return;
    }
    await run(async () => {
      await assignRider(token, order.id, selectedRiderId);
      return await markOnTheWay(token, order.id);
    }, order.id);
  }

  const riders = ridersQuery.data ?? [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      // `z-[60]`, no `z-50`: revisión final (Important, finding 3). Este
      // diálogo y `OrderDetail` son los dos `fixed inset-0` a pantalla
      // completa de esta pantalla, y ambos pueden estar montados a la vez
      // (abrir "Asignar repartidor" desde dentro del detalle abierto). Con
      // los dos en `z-50`, cuál pinta encima dependía del orden en el árbol
      // JSX — en las dos páginas que usan este diálogo (`/cocina` y
      // `/pedidos`) el diálogo se monta ANTES que el detalle, así que el
      // detalle (opaco) pintaba por encima y el diálogo quedaba invisible
      // debajo. Subir el z-index acá, en el componente que reusan las dos
      // páginas, arregla las dos de una vez sin depender del orden del JSX.
      className={`fixed inset-0 z-[60] flex items-center justify-center p-4 ${SURFACE_SCRIM}`}
    >
      <div className={`flex w-full max-w-md flex-col gap-4 rounded-[var(--radius-lg)] p-4 ${SURFACE_CHROME}`}>
        <h2 id={titleId} className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
          Asignar repartidor al pedido #{order.orderNumber}
        </h2>

        {ridersQuery.isLoading && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            Cargando repartidores…
          </p>
        )}

        {ridersQuery.isError && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-danger)]">
            No se pudieron cargar los repartidores.
          </p>
        )}

        {ridersQuery.isSuccess && riders.length === 0 && (
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            No hay repartidores cargados. Pedile a un admin que cargue repartidores antes de asignar este pedido.
          </p>
        )}

        {ridersQuery.isSuccess && riders.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">Repartidores</legend>
            {riders.map((rider) => (
              <label
                key={rider.userId}
                className="flex items-center gap-2 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
              >
                <input
                  type="radio"
                  name="riderId"
                  value={rider.userId}
                  checked={selectedRiderId === rider.userId}
                  disabled={!rider.available}
                  onChange={() => setSelectedRiderId(rider.userId)}
                />
                <span>
                  {rider.name} ({rider.vehicleType})
                  {!rider.available && (
                    <span className="ml-1 font-semibold text-[color:var(--color-danger)]">— no disponible</span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        )}

        {error && (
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
        )}

        <div className="flex justify-end gap-2">
          {/* `shadow-[var(--shadow-button)]` + `border-glass-strong`: mismo contorno/levante que `BUTTON_SECONDARY` en order-actions.tsx, para que los botones de este diálogo no se vean más planos que los de la tarjeta. */}
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="rounded-[var(--radius-md)] border border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)] shadow-[var(--shadow-button)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar
          </button>
          {/* `--color-accent-text`, no `--color-text-primary` — mismo motivo que `BUTTON_PRIMARY` en order-actions.tsx. */}
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!selectedRiderId || isPending}
            className="rounded-[var(--radius-md)] border border-[color:var(--color-accent-hover)] bg-[color:var(--color-accent)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-accent-text)] shadow-[var(--shadow-button)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Confirmar asignación
          </button>
        </div>
      </div>
    </div>
  );
}
