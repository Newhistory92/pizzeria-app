'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DndContext, DragOverlay, type Announcements, type ScreenReaderInstructions } from '@dnd-kit/core';
import { useGateSession } from '../../../components/session/session-gate';
import { useKitchenQueue } from '../../../lib/orders/use-kitchen-queue';
import { useOrderDrag } from '../../../lib/orders/use-order-drag';
import { fetchRiders } from '../../../lib/orders/api';
import { OrderActionProvider } from '../../../lib/orders/order-action-context';
import { OrderColumns, COLUMNS_WITH_ADDRESS } from '../../../components/orders/order-columns';
import { OrderCard } from '../../../components/orders/order-card';
import { OrderActions } from '../../../components/orders/order-actions';
import { OrderDetail } from '../../../components/orders/order-detail';
import { AssignRiderDialog } from '../../../components/orders/assign-rider-dialog';
import { ConnectionBanner } from '../../../components/kitchen/connection-banner';
import { OrderHistory } from './order-history';
import type { Session } from '../../../lib/auth/session';
import { KITCHEN_COLUMNS, type OrderDto, type OrderStatus } from '../../../lib/orders/types';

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
  // Pantalla completa (brief del usuario: "quiero poner ese tablero en
  // pantalla completa y no puedo"): `/pedidos` vive dentro del shell
  // (Sidebar + Topbar + el inset del layout), así que ni el F11 del
  // navegador logra que el tablero ocupe todo el viewport — ese chrome
  // sigue ahí adentro. Esto no pide el Fullscreen API del navegador (no
  // hace falta pedirle permiso a nada): un overlay `fixed inset-0` por
  // encima de TODO (Sidebar/Topbar incluidos) alcanza para que se sienta
  // igual de "pantalla completa" que `/cocina`, sin desmontar el shell —
  // `Sidebar`/`Topbar` siguen montados detrás, así que volver atrás no
  // pierde ningún estado de sesión.
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!fullscreen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setFullscreen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreen]);

  if (!session) {
    return null;
  }

  return (
    // `theme-ops-light` (mismo token set que `/cocina`, ver tokens.css): "Operación"
    // (Pedidos, Productos, Stock) es la sección clara del dashboard — el resto
    // (Sidebar/Topbar del shell, Negocio, Sistema) sigue con el vidrio oscuro sin
    // tocar. `bg-[color:var(--color-bg)]` opaco porque esta página vive dentro de
    // `<main>` del shell, que no tiene fondo propio: sin esto, el degradado oscuro
    // del body se vería detrás/alrededor del contenido claro. En pantalla completa
    // pasa de `min-h-full` (ocupa el espacio que el shell le deja) a `fixed inset-0
    // z-50` (tapa el viewport entero, shell incluido).
    <div
      className={
        fullscreen
          ? 'theme-ops-light fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[color:var(--color-bg)]'
          : 'theme-ops-light flex min-h-full flex-col bg-[color:var(--color-bg)]'
      }
    >
      <div
        role="tablist"
        aria-label="Secciones de Pedidos"
        className="flex items-center justify-between gap-2 border-b border-[color:var(--color-line)] px-4 pt-3"
      >
        <div className="flex gap-2">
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

        <button
          type="button"
          onClick={() => setFullscreen((current) => !current)}
          className="mb-2 rounded-[var(--radius-sm)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
        >
          {fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
        </button>
      </div>

      <div className="flex-1">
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
    <div className="flex flex-col">
      <ConnectionBanner connection={connection} />
      {/* Mismo dueño único de acciones que `/cocina` (Task 4) — ver el comentario allí. */}
      <OrderActionProvider token={session.accessToken}>
        <PedidosBoardTablero
          orders={orders}
          now={now}
          renderActions={renderActions}
          onOpen={setOpenOrderId}
          token={session.accessToken}
          assignRiderOrder={assignRiderOrder}
          onCloseAssignRider={() => setAssignRiderOrder(null)}
          openOrderId={openOrderId}
          openOrder={openOrder}
          onCloseDetail={() => setOpenOrderId(null)}
        />
      </OrderActionProvider>
    </div>
  );
}

interface PedidosBoardTableroProps {
  orders: OrderDto[];
  now: Date;
  renderActions: (order: OrderDto) => ReactNode;
  onOpen: (id: string) => void;
  token: string;
  /** Pedido elegido por el botón "Asignar repartidor" de una tarjeta — el otro origen posible del mismo diálogo (ver `PedidosBoardTablero`). */
  assignRiderOrder: OrderDto | null;
  onCloseAssignRider: () => void;
  openOrderId: string | null;
  openOrder: OrderDto | null;
  onCloseDetail: () => void;
}

/**
 * Mismo armado que `CocinaBoardTablero` en `/cocina/page.tsx` (Task 7) — ver
 * el comentario allí para el porqué de este componente separado (
 * `useOrderDrag` necesita ser un descendiente de verdad de
 * `OrderActionProvider`, no sólo código textualmente anidado dentro de su
 * JSX) y para el criterio de fusión de `assignRiderOrder`/`riderPrompt`.
 */
function PedidosBoardTablero({
  orders,
  now,
  renderActions,
  onOpen,
  token,
  assignRiderOrder,
  onCloseAssignRider,
  openOrderId,
  openOrder,
  onCloseDetail,
}: PedidosBoardTableroProps) {
  // Precarga de repartidores (brief, Step 4) — misma clave que usa
  // `AssignRiderDialog` (`['riders']`), sin `enabled`.
  useQuery({ queryKey: ['riders'], queryFn: () => fetchRiders(token) });

  const { pendingMove, onDragStart, onDragEnd, onDragCancel, activeOrder, riderPrompt, closeRiderPrompt, sensors } =
    useOrderDrag({ orders, token });

  const effectiveAssignRiderOrder = assignRiderOrder ?? riderPrompt;

  function closeAssignRiderDialog() {
    onCloseAssignRider();
    closeRiderPrompt();
  }

  return (
    <>
      <DndContext
        sensors={sensors}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{
          announcements: buildDragAnnouncements(orders),
          screenReaderInstructions: DRAG_SCREEN_READER_INSTRUCTIONS,
        }}
      >
        <div className="flex-1 px-4 py-4">
          <OrderColumns
            orders={orders}
            now={now}
            renderActions={renderActions}
            onOpen={onOpen}
            pulsingColumn={null}
            pendingMove={pendingMove}
            draggable
          />
        </div>

        {/* Mismo criterio que `CocinaBoardTablero` en `/cocina/page.tsx` — ver el comentario allí sobre por qué hace falta el `<DragOverlay>`. */}
        <DragOverlay>
          {activeOrder && (
            <OrderCard
              order={activeOrder}
              now={now}
              showAddress={COLUMNS_WITH_ADDRESS.has(activeOrder.status)}
              onOpen={() => {}}
              actions={renderActions(activeOrder)}
            />
          )}
        </DragOverlay>
      </DndContext>

      {effectiveAssignRiderOrder && (
        <AssignRiderDialog
          order={effectiveAssignRiderOrder}
          token={token}
          open={effectiveAssignRiderOrder !== null}
          onClose={closeAssignRiderDialog}
        />
      )}

      {openOrderId && (
        <OrderDetail
          orderId={openOrderId}
          token={token}
          onClose={onCloseDetail}
          actions={openOrder ? renderActions(openOrder) : null}
        />
      )}
    </>
  );
}

/** Mismo criterio que `DRAG_SCREEN_READER_INSTRUCTIONS` en `/cocina/page.tsx` — ver el comentario allí. */
const DRAG_SCREEN_READER_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    'Para levantar una tarjeta, presioná la barra espaciadora. Usá las flechas para moverla entre columnas. Presioná la barra espaciadora de nuevo para soltarla, o Escape para cancelar.',
};

/** Mismo criterio que `columnLabel` en `/cocina/page.tsx` — ver el comentario allí. */
function columnLabel(status: OrderStatus | null): string {
  if (!status) {
    return 'ninguna columna';
  }
  return KITCHEN_COLUMNS.find((column) => column.status === status)?.label ?? status;
}

/** Mismo criterio que `buildDragAnnouncements` en `/cocina/page.tsx` — ver el comentario allí. */
function buildDragAnnouncements(orders: OrderDto[]): Announcements {
  function orderLabel(id: string | number): string {
    const order = orders.find((candidate) => candidate.id === String(id));
    return order ? `el pedido número ${order.orderNumber}` : 'el pedido';
  }

  return {
    onDragStart: ({ active }) => `Se levantó ${orderLabel(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${orderLabel(active.id)} está sobre la columna ${columnLabel(over.id as OrderStatus)}.`
        : `${orderLabel(active.id)} ya no está sobre ninguna columna.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `Se soltó ${orderLabel(active.id)} en la columna ${columnLabel(over.id as OrderStatus)}.`
        : `Se soltó ${orderLabel(active.id)} fuera de cualquier columna.`,
    onDragCancel: ({ active }) => `Se canceló el arrastre de ${orderLabel(active.id)}.`,
  };
}
