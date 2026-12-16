'use client';

import { useEffect, useState } from 'react';
import { useGateSession } from '../../../components/session/session-gate';
import { useKitchenQueue } from '../../../lib/orders/use-kitchen-queue';
import { OrderActionProvider } from '../../../lib/orders/order-action-context';
import { OrderColumns } from '../../../components/orders/order-columns';
import { OrderActions } from '../../../components/orders/order-actions';
import { OrderDetail } from '../../../components/orders/order-detail';
import { AssignRiderDialog } from '../../../components/orders/assign-rider-dialog';
import { ConnectionBanner } from '../../../components/kitchen/connection-banner';
import { OrderHistory } from './order-history';
import type { Session } from '../../../lib/auth/session';
import type { OrderDto } from '../../../lib/orders/types';

/**
 * Cada cuánto se refresca el `now` que consumen `OrderColumns`/las tarjetas
 * para calcular la antigüedad de cada pedido — mismo número que `/cocina`
 * (`ORDER_AGE_TICK_MS`), reusado acá por la misma razón: las edades se
 * muestran en minutos enteros, 30s alcanza de sobra.
 */
const ORDER_AGE_TICK_MS = 30_000;

type PedidosTab = 'tablero' | 'historial';

/**
 * `/pedidos`: a diferencia de `/cocina` (pantalla standalone con su propio
 * gate de sesión, pensada para la tablet de la cocina), esta ruta vive
 * dentro de `app/(shell)`, que ya envuelve todo con `SessionGate` — acá no
 * hay que reimplementar nada de eso, solo consumir la sesión ya validada vía
 * `useGateSession()` (igual que `ShellChrome` en `app/(shell)/layout.tsx`).
 *
 * Dos pestañas: "Tablero" (el mismo kanban de `/cocina`, para quien está
 * sentado en un escritorio en vez de parado en la cocina — por eso nunca
 * monta `NewOrderAlert`, la alerta sonora de pedido nuevo) e "Historial"
 * (`OrderHistory`, tabla filtrable y paginada sobre `fetchOrderHistory`).
 */
export default function PedidosPage() {
  const session = useGateSession();
  const [tab, setTab] = useState<PedidosTab>('tablero');

  if (!session) {
    return null;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div role="tablist" aria-label="Secciones de Pedidos" className="flex gap-2 border-b border-[color:var(--color-line)] px-4 pt-3">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tablero'}
          onClick={() => setTab('tablero')}
          className={`rounded-t-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
            tab === 'tablero'
              ? 'text-[color:var(--color-text-primary)]'
              : 'text-[color:var(--color-text-muted)]'
          }`}
        >
          Tablero
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'historial'}
          onClick={() => setTab('historial')}
          className={`rounded-t-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
            tab === 'historial'
              ? 'text-[color:var(--color-text-primary)]'
              : 'text-[color:var(--color-text-muted)]'
          }`}
        >
          Historial
        </button>
      </div>

      <div className="flex-1 overflow-hidden">
        {tab === 'tablero' ? (
          <PedidosBoard session={session} />
        ) : (
          <OrderHistory token={session.accessToken} role={session.user.role} />
        )}
      </div>
    </div>
  );
}

interface PedidosBoardProps {
  session: Session;
}

/**
 * Pestaña "Tablero": el mismo `OrderColumns` + `OrderActions` +
 * `AssignRiderDialog` que `/cocina`, vía el mismo `useKitchenQueue` — el
 * plan (sección Architecture) es explícito en que tarjeta, acciones,
 * detalle Y asignación de repartidor son el mismo dominio en las dos
 * pantallas; lo único que cambia acá es el layout (pestañas dentro del
 * shell en vez de pantalla completa), no qué componentes se reusan.
 * Deliberadamente SIN `NewOrderAlert` (brief, Task 11): este tablero se
 * mira sentado en un escritorio, no parado en la cocina esperando el
 * próximo pedido — no hace falta la alerta sonora, y tampoco el pulso de
 * columna que existía solo para acompañarla en `/cocina` (acá no hay
 * ningún "acusar recibo" que journalear). Sin `KitchenHeader`/`StockAlert`
 * tampoco: esa es la cabecera propia de la pantalla de cocina — acá ya está
 * la topbar del shell.
 *
 * `ConnectionBanner` SÍ se muestra acá (revisión final, finding 2): sin
 * ella, un `rejected`/`disconnected` del socket dejaba este tablero sin
 * ningún indicio visible de que el feed en vivo estaba caído — el mismo
 * hallazgo de la Task 10, reaparecido en esta segunda pantalla porque el
 * primer fix solo tocó `/cocina`. No hace falta pasarle el `revoked` del
 * hook acá: `/pedidos` vive dentro de `SessionGate`, que ya repregunta
 * `/auth/me` por su cuenta con su propio timer y el canal compartido de 401
 * — la reconciliación (reconectar el socket) corre igual, porque vive en
 * `useKitchenQueue`, pero la revocación real la termina agarrando el gate
 * del shell con su propia cadencia.
 */
function PedidosBoard({ session }: PedidosBoardProps) {
  const { orders, connection } = useKitchenQueue(session.accessToken);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [assignRiderOrder, setAssignRiderOrder] = useState<OrderDto | null>(null);
  const openOrder = openOrderId ? orders.find((order) => order.id === openOrderId) ?? null : null;

  // Único reloj de esta pestaña para la antigüedad de los pedidos — ni
  // `OrderColumns` ni `OrderCard` corren su propio timer (mismo criterio
  // que `/cocina`).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), ORDER_AGE_TICK_MS);
    return () => clearInterval(interval);
  }, []);

  function renderActions(order: OrderDto) {
    return (
      <OrderActions
        order={order}
        role={session.user.role}
        token={session.accessToken}
        onAssignRider={setAssignRiderOrder}
      />
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <ConnectionBanner connection={connection} />
      {/* Mismo dueño único de acciones que `/cocina` (Task 4) — ver el comentario allí. */}
      <OrderActionProvider token={session.accessToken}>
        <div className="flex-1 overflow-hidden px-4 py-4">
          <OrderColumns orders={orders} now={now} renderActions={renderActions} onOpen={setOpenOrderId} pulsingColumn={null} />
        </div>

        {assignRiderOrder && (
          <AssignRiderDialog
            order={assignRiderOrder}
            token={session.accessToken}
            open={assignRiderOrder !== null}
            onClose={() => setAssignRiderOrder(null)}
          />
        )}

        {openOrderId && (
          <OrderDetail
            orderId={openOrderId}
            token={session.accessToken}
            onClose={() => setOpenOrderId(null)}
            actions={openOrder ? renderActions(openOrder) : null}
          />
        )}
      </OrderActionProvider>
    </div>
  );
}
