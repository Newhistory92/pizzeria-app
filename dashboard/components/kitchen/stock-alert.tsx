import type { StockLowEvent } from '../../lib/realtime/socket';

interface StockAlertProps {
  /** Los `stock:low` acumulados del turno (`useKitchenQueue().stockAlerts`) — esta pieza no acumula nada por su cuenta. */
  alerts: StockLowEvent[];
  /** Descarta a mano (`useKitchenQueue().dismissStockAlerts`) — nunca se auto-descarta solo. */
  onDismiss: () => void;
}

/**
 * Aviso visual de ingredientes con poco stock. Spec ("La alerta de pedido
 * nuevo"): un `stock:low` es importante pero no urgente, a diferencia de un
 * pedido nuevo — por eso esta pieza es deliberadamente silenciosa y **nunca**
 * importa nada de `lib/audio/alert.ts` ni de `NewOrderAlert`. No tiene
 * timer propio: solo lista lo que ya llegó por el hook y se queda a la
 * espera de que alguien la cierre a mano.
 */
export function StockAlert({ alerts, onDismiss }: StockAlertProps) {
  if (alerts.length === 0) {
    return null;
  }

  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 border-b border-[color:var(--color-warning)] bg-[color:var(--color-warning-soft)] px-4 py-3"
    >
      <div className="flex flex-col gap-1">
        <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
          Queda poco stock
        </span>
        <ul className="flex flex-col gap-0.5">
          {alerts.map((alert, index) => (
            <li
              key={`${alert.ingredientId}-${index}`}
              className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
            >
              {alert.name}: quedan {alert.stockQuantity} (mínimo {alert.minStock})
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
      >
        Descartar
      </button>
    </div>
  );
}
