'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchStoreStatus, pauseOrders, resumeOrders } from '../../lib/orders/api';
import { clearSession } from '../../lib/auth/session';
import type { Role } from '../../lib/auth/session';
import type { ConnectionState } from '../../lib/realtime/socket';

/** Clave única de React Query para el estado de la tienda — la comparte este header con cualquier otra pantalla que la necesite. */
const STORE_STATUS_KEY = ['store-status'] as const;

/** Mismos dos roles que el backend deja pausar/reanudar (`@Roles(ADMIN, STAFF)` en `POST /admin/orders/pause`/`resume`) — ver "Huecos y supuestos" del plan: la UI sigue lo que el backend permite. */
const CAN_TOGGLE_ACCEPTING: ReadonlySet<Role> = new Set(['admin', 'staff']);

interface KitchenHeaderProps {
  token: string;
  role: Role;
  connection: ConnectionState;
}

function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Encabezado fijo de `/cocina`: estado de la tienda (con el pausado/reanudado
 * a mano), reloj de pared que se actualiza por segundo —no confundir con el
 * `now` de 30s que la página le pasa a `OrderColumns`/las tarjetas, que mide
 * la antigüedad de los pedidos; este es solo la hora actual, mostrada para
 * quien está parado frente a la pantalla—, el indicador de conexión en vivo,
 * y "Salir".
 */
export function KitchenHeader({ token, role, connection }: KitchenHeaderProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const interval = setInterval(() => setClock(new Date()), 1_000);
    return () => clearInterval(interval);
  }, []);

  const statusQuery = useQuery({
    queryKey: STORE_STATUS_KEY,
    queryFn: () => fetchStoreStatus(token),
    // Revisión final (Minor, finding 5): sin esto, una tablet que queda
    // abierta cruzando el límite del horario comercial, o un
    // pausado/reanudado hecho desde OTRO dispositivo, nunca se reflejaba
    // acá hasta un reload manual — se traía una sola vez y listo.
    refetchInterval: 60_000,
  });

  const status = statusQuery.data;
  const canToggle = CAN_TOGGLE_ACCEPTING.has(role);

  // Revisión final (Minor, finding 5): "la falla queda a la vista" — antes
  // una falla de `pauseOrders`/`resumeOrders` quedaba como una promesa
  // rechazada sin manejar, sin nada en pantalla y sin deshabilitar el botón
  // mientras el pedido está en vuelo. Estado local propio (no
  // `useOrderAction`, que es del dominio de acciones de PEDIDO, no de
  // estado de TIENDA): alcanza con un booleano y un mensaje acá.
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [togglePending, setTogglePending] = useState(false);

  async function handlePause() {
    setToggleError(null);
    setTogglePending(true);
    try {
      await pauseOrders(token);
      await queryClient.refetchQueries({ queryKey: STORE_STATUS_KEY });
    } catch (error) {
      setToggleError(error instanceof Error ? error.message : 'No se pudo pausar la toma de pedidos.');
    } finally {
      setTogglePending(false);
    }
  }

  async function handleResume() {
    setToggleError(null);
    setTogglePending(true);
    try {
      await resumeOrders(token);
      await queryClient.refetchQueries({ queryKey: STORE_STATUS_KEY });
    } catch (error) {
      setToggleError(error instanceof Error ? error.message : 'No se pudo reanudar la toma de pedidos.');
    } finally {
      setTogglePending(false);
    }
  }

  function handleExit() {
    clearSession();
    router.push('/login');
  }

  let statusLabel = '';
  if (status) {
    if (!status.open) {
      statusLabel = 'Cerrado por horario';
    } else if (!status.acceptingOrders) {
      statusLabel = 'Pausado a mano';
    } else {
      statusLabel = 'Abierto · Aceptando pedidos';
    }
  }

  return (
    <header className="flex items-center justify-between gap-4 border-b border-[color:var(--color-line)] bg-[color:var(--color-card)] px-4 py-3">
      <div className="flex items-center gap-4">
        <span className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
          Cocina
        </span>

        {status && (
          <span className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            {statusLabel}
          </span>
        )}

        {status && canToggle && (
          <button
            type="button"
            disabled={togglePending}
            onClick={() => void (status.acceptingOrders ? handlePause() : handleResume())}
            className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {status.acceptingOrders ? 'Pausar' : 'Reanudar'}
          </button>
        )}

        {toggleError && (
          <span role="alert" className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]">
            {toggleError}
          </span>
        )}
      </div>

      <div className="flex items-center gap-4">
        <span data-testid="kitchen-clock" className="text-[length:var(--font-size-sm)] tabular-nums text-[color:var(--color-text-secondary)]">
          {formatClock(clock)}
        </span>

        {connection === 'connected' ? (
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-success)]">
            ● En vivo
          </span>
        ) : (
          <span className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-muted)]">
            Sin conexión
          </span>
        )}

        <button
          type="button"
          onClick={handleExit}
          className="rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
        >
          Salir
        </button>
      </div>
    </header>
  );
}
