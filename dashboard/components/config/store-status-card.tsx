'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchStoreStatus, pauseOrders, resumeOrders } from '../../lib/orders/api';
import { STORE_STATUS_KEY } from '../../lib/orders/keys';
import type { StoreStatus } from '../../lib/orders/types';
import type { Role } from '../../lib/auth/session';
import { useGateSession } from '../session/session-gate';
import { SURFACE_RAISED } from '../../lib/ui/surface';
import { BUTTON_BASE } from '../stock/movement-form';

/**
 * Decisión del dueño del 2026-12-24 (Task 2): pausar/reanudar la toma de
 * pedidos es admin-only — mismo `CAN_TOGGLE_ACCEPTING` que
 * `kitchen-header.tsx`. Se repite acá (no se importa de ahí) porque son dos
 * componentes de pantallas distintas sin un módulo compartido de permisos
 * de UI; si en algún momento aparece un tercero, vale la pena extraerlo.
 *
 * La pantalla de Configuración entera ya va bajo
 * `SessionGate requiredRoles={['admin']}` (ver el plan), así que en la
 * práctica esto nunca ve una sesión no-admin — se mantiene igual como
 * defensa en profundidad y por si esta tarjeta se reusa en otra pantalla
 * con un gate menos estricto.
 */
const CAN_TOGGLE_ACCEPTING: ReadonlySet<Role> = new Set(['admin']);

/**
 * Traduce `StoreStatus` a las cuatro combinaciones posibles de
 * `open`×`acceptingOrders`, en palabras — nunca con una hora concreta.
 *
 * Restricción de diseño confirmada con el dueño (no negociable): este
 * bloque NO puede mostrar ninguna hora concreta (p. ej. "hoy 20:00–01:00").
 * `GET /store/status` no la trae, y derivarla del lado del dashboard
 * implicaría reimplementar acá la lógica de cruce de medianoche/timezone de
 * `StoreHoursService.isOpenAt` del backend, sin tener una librería de
 * fechas para eso. Así que las cuatro combinaciones se afirman solo con lo
 * que el backend ya informa.
 */
export function storeStatusLabel(status: StoreStatus): { title: string; detail: string } {
  if (status.open && status.acceptingOrders) {
    return {
      title: 'Tomando pedidos',
      detail: 'El local está abierto y tomando pedidos con normalidad.',
    };
  }
  if (status.open && !status.acceptingOrders) {
    return {
      title: 'Pausado a mano',
      detail: 'El horario sigue abierto, pero la toma de pedidos quedó pausada a mano.',
    };
  }
  if (!status.open && status.acceptingOrders) {
    return {
      title: 'Cerrado por horario',
      detail: 'El local cerró por el horario de atención — no hace falta pausar a mano.',
    };
  }
  return {
    title: 'Cerrado por horario y pausado a mano',
    detail:
      'Cerrado por horario y además pausado a mano — reanudar solo no alcanza para volver a tomar pedidos mientras siga fuera de horario.',
  };
}

interface StoreStatusCardProps {
  token: string;
}

/**
 * Bloque "Estado ahora" de Configuración del local: lee y muestra
 * `StoreStatus` (misma clave `STORE_STATUS_KEY` que `kitchen-header.tsx`,
 * para que pausar/reanudar desde cualquiera de las dos pantallas invalide
 * la caché de la otra) y, solo para admin, deja pausar/reanudar.
 */
export function StoreStatusCard({ token }: StoreStatusCardProps) {
  const queryClient = useQueryClient();
  const session = useGateSession();
  const canToggle = session !== null && CAN_TOGGLE_ACCEPTING.has(session.user.role);

  const statusQuery = useQuery({
    queryKey: STORE_STATUS_KEY,
    queryFn: () => fetchStoreStatus(token),
  });

  const invalidateStatus = () => {
    void queryClient.invalidateQueries({ queryKey: STORE_STATUS_KEY });
  };

  const pauseMutation = useMutation({
    mutationFn: () => pauseOrders(token),
    onSettled: invalidateStatus,
  });

  const resumeMutation = useMutation({
    mutationFn: () => resumeOrders(token),
    onSettled: invalidateStatus,
  });

  const status = statusQuery.data;
  const label = status ? storeStatusLabel(status) : null;
  const actionError = (pauseMutation.error ?? resumeMutation.error) as Error | null;
  const actionPending = pauseMutation.isPending || resumeMutation.isPending;

  return (
    <section className={`${SURFACE_RAISED} flex flex-col gap-3 rounded-[var(--radius-lg)] p-4`}>
      <h2 className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
        Estado ahora
      </h2>

      {label && (
        <div className="flex flex-col gap-1">
          <p className="text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-text-primary)]">
            {label.title}
          </p>
          <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
            {label.detail}
          </p>
        </div>
      )}

      {status && canToggle && (
        <button
          type="button"
          disabled={actionPending}
          onClick={() =>
            void (status.acceptingOrders ? pauseMutation.mutate() : resumeMutation.mutate())
          }
          className={`${BUTTON_BASE} self-start border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`}
        >
          {status.acceptingOrders ? 'Pausar la toma de pedidos' : 'Reanudar la toma de pedidos'}
        </button>
      )}

      {actionError && (
        <p
          role="alert"
          className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]"
        >
          {actionError.message}
        </p>
      )}
    </section>
  );
}
