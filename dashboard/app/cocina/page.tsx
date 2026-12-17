'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { DndContext, DragOverlay, type Announcements, type ScreenReaderInstructions } from '@dnd-kit/core';
import { useKitchenQueue } from '../../lib/orders/use-kitchen-queue';
import { useOrderDrag } from '../../lib/orders/use-order-drag';
import { fetchRiders } from '../../lib/orders/api';
import { OrderActionProvider } from '../../lib/orders/order-action-context';
import { OrderColumns, COLUMNS_WITH_ADDRESS } from '../../components/orders/order-columns';
import { OrderCard } from '../../components/orders/order-card';
import { OrderActions } from '../../components/orders/order-actions';
import { AssignRiderDialog } from '../../components/orders/assign-rider-dialog';
import { OrderDetail } from '../../components/orders/order-detail';
import { NewOrderAlert } from '../../components/kitchen/new-order-alert';
import { KitchenHeader } from '../../components/kitchen/kitchen-header';
import { ConnectionBanner } from '../../components/kitchen/connection-banner';
import { StockAlert } from '../../components/kitchen/stock-alert';
import { ExpiryOverlay } from '../../components/session/expiry-overlay';
import { clearSession, loadSession, sessionState } from '../../lib/auth/session';
import type { Session } from '../../lib/auth/session';
import { apiFetch, onApiAuthError } from '../../lib/api/client';
import { ForbiddenError, SessionExpiredError } from '../../lib/api/errors';
import { KITCHEN_COLUMNS, type OrderDto, type OrderStatus } from '../../lib/orders/types';

/** Mismo intervalo que `SessionGate` (`REEVALUATE_INTERVAL_MS`) para la reevaluación del reloj local — no hace falta que coincida, pero reusar el valor evita inventar un segundo número mágico. */
const REEVALUATE_INTERVAL_MS = 30_000;

/**
 * Cada cuánto se refresca el `now` que consumen `OrderColumns`/las tarjetas
 * para calcular la antigüedad de cada pedido — las edades se muestran en
 * minutos enteros, así que cada 30s alcanza de sobra. Es un reloj
 * completamente distinto del que tiene `KitchenHeader` por su cuenta (ese
 * muestra la hora de pared y se actualiza cada segundo): esta página es la
 * única dueña de ESTE reloj, y lo pasa hacia abajo — ningún componente de
 * tarjeta corre su propio timer.
 */
const ORDER_AGE_TICK_MS = 30_000;

type GateStatus =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'expired' }
  | { kind: 'forbidden' }
  | { kind: 'ok'; session: Session; expiring: boolean };

/** Lee la sesión guardada y la clasifica contra el reloj actual. Sin efectos: solo lectura — igual criterio que `session-gate.tsx`. */
function evaluateSession(): GateStatus {
  const session = loadSession();
  const state = sessionState(session, Date.now());
  if (state === 'none') {
    return { kind: 'none' };
  }
  if (state === 'expired') {
    return { kind: 'expired' };
  }
  return { kind: 'ok', session: session as Session, expiring: state === 'expiring' };
}

/**
 * Bloqueo de sesión propio de `/cocina`, deliberadamente SEPARADO de
 * `SessionGate` (el del shell) por una diferencia de comportamiento real: el
 * reviewer de la Task 3 encontró que uno de los cinco `socket.disconnect(true)`
 * del backend (`OrdersGateway.handleConnection`, catch de `resolveRole`)
 * dispara no solo ante una revocación real sino también ante un error
 * transitorio de base de datos al revalidar el rol — y el cliente no puede
 * distinguir los dos casos solo con el evento de desconexión. Por eso acá
 * `connection === 'rejected'` NUNCA bloquea por sí solo: dispara una
 * repregunta a `GET /auth/me` (ver el efecto de reconciliación dentro de
 * `useKitchenQueue`, en `use-kitchen-queue.ts` — revisión final, finding 2:
 * se movió ahí porque `/pedidos` lo necesita igual) y solo si ESA llamada
 * confirma 401/403 se llega al mismo bloqueo que un vencimiento por reloj,
 * a través del `revoked` que el hook expone y que `CocinaBoard` reenvía acá
 * vía `onSessionRevoked`. Mismo resto del criterio que
 * `SessionGate`: sin sesión → `/login`; vencida por reloj → bloqueo total
 * con `ExpiryOverlay`; los 30 minutos previos al vencimiento → franja, no
 * modal (no tapa el tablero).
 *
 * **Backstop post-revisión (ya no alcanza con esperar a que el socket
 * vuelva a `'rejected'`):** si la reconciliación de un `rejected` revive el
 * socket con éxito (ver `reconnectSocket` en `use-kitchen-queue.ts`), puede
 * que el socket no vuelva a rechazar nunca más — y con él, la única vía
 * para detectar una revocación real DESPUÉS de ese punto desaparecería. Por
 * eso este gate, igual que `SessionGate`, también repregunta `/auth/me` en
 * cada tick del timer periódico (`pollAuthMe` más abajo) y se suscribe al
 * canal compartido de 401 (`onApiAuthError`) para no depender solo del
 * camino del socket.
 *
 * Mismo cuidado de hidratación que `session-gate.tsx` (Finding 3 de esa
 * revisión): el estado inicial es el literal `loading`, nunca el resultado
 * de `evaluateSession()` — esa función lee `localStorage`, que no existe
 * del lado del servidor, así que la primera evaluación real corre recién
 * dentro de un `useEffect` (solo cliente). El primer render es idéntico sin
 * importar lo que haya guardado.
 */
export default function CocinaPage() {
  const router = useRouter();
  const [status, setStatus] = useState<GateStatus>({ kind: 'loading' });

  const reevaluate = useCallback(() => {
    setStatus(evaluateSession());
  }, []);

  // Primera evaluación real: solo en el cliente, nunca durante el render inicial.
  useEffect(() => {
    reevaluate();
  }, [reevaluate]);

  // Camino rápido para "la tablet estaba dormida y se despertó".
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        reevaluate();
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', reevaluate);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', reevaluate);
    };
  }, [reevaluate]);

  // Timer periódico: relee el reloj local para una pantalla que nunca pierde
  // el foco ni la visibilidad en todo un turno (el caso real de cocina, con
  // todo llegando por socket). Backstop post-revisión: cada tick TAMBIÉN
  // repregunta `/auth/me` (igual que el timer combinado de `session-gate.tsx`)
  // — la reconciliación disparada por un `rejected` del socket (dentro de
  // `useKitchenQueue`) sigue siendo el camino rápido, pero si esa
  // reconciliación revive el socket con éxito, puede que nunca vuelva a
  // rechazar, y sin este backstop la revocación real quedaría sin ninguna
  // forma de detectarse hasta que el usuario recargue la pantalla.
  useEffect(() => {
    const interval = setInterval(() => {
      reevaluate();
      void pollAuthMe();
    }, REEVALUATE_INTERVAL_MS);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reevaluate]);

  async function pollAuthMe(): Promise<void> {
    const session = loadSession();
    if (!session) {
      return;
    }
    try {
      await apiFetch('/auth/me', { token: session.accessToken });
    } catch (error) {
      // Un 403 de ESTA llamada puntual es la señal autoritativa de
      // revocación, igual que en `session-gate.tsx` — se decide acá mismo,
      // no por el canal compartido, porque solo este poll sabe que el 403
      // vino de `/auth/me`. Un 401 ya viaja por `onApiAuthError` (abajo) y
      // deja `expired` igual; cualquier otro error (de red) se ignora, el
      // próximo tick reintenta.
      if (error instanceof ForbiddenError) {
        setStatus({ kind: 'forbidden' });
      }
    }
  }

  // Canal compartido de 401 (mismo que consume `SessionGate`): un 401 de
  // CUALQUIER llamado (incluido el `pollAuthMe` de arriba) fuerza `expired`
  // sin esperar al próximo tick.
  useEffect(
    () =>
      onApiAuthError((error) => {
        if (error instanceof SessionExpiredError) {
          setStatus({ kind: 'expired' });
        }
      }),
    [],
  );

  useEffect(() => {
    if (status.kind === 'none') {
      router.push('/login');
    } else if (status.kind === 'expired' || status.kind === 'forbidden') {
      // Pantalla bloqueada: la sesión guardada ya no sirve, un refresh debe pedir login de nuevo.
      clearSession();
    }
  }, [status.kind, router]);

  // `setStatus` es estable (viene de `useState`): este callback puede
  // pasarse tal cual a `CocinaBoard` sin generar un nuevo efecto en cada render.
  const onSessionRevoked = useCallback((kind: 'expired' | 'forbidden') => {
    setStatus({ kind });
  }, []);

  if (status.kind === 'loading' || status.kind === 'none') {
    return null;
  }

  if (status.kind === 'expired') {
    return <ExpiryOverlay />;
  }

  if (status.kind === 'forbidden') {
    return <ExpiryOverlay message="Ya no tenés acceso — volvé a entrar." />;
  }

  return (
    <CocinaBoard
      session={status.session}
      expiring={status.expiring}
      onSessionRevoked={onSessionRevoked}
    />
  );
}

/** Aviso no bloqueante de los 30 minutos previos al vencimiento — mismo texto que `session-gate.tsx`, el tablero sigue a la vista debajo. */
function ExpiryNotice() {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 bg-[color:var(--color-warning-soft)] px-4 py-2 text-center text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
    >
      Tu sesión vence en menos de 30 minutos — volvé a entrar antes de que se corte.
    </p>
  );
}

interface CocinaBoardProps {
  session: Session;
  expiring: boolean;
  onSessionRevoked: (kind: 'expired' | 'forbidden') => void;
}

/**
 * Todo lo que solo tiene sentido con una sesión ya validada: la cola en
 * vivo, el encabezado, las franjas de aviso y los dos diálogos a pantalla
 * completa. Separado de `CocinaPage` porque `useKitchenQueue` necesita un
 * token real — no tiene sentido abrir el socket antes de que el gate
 * confirme que hay sesión.
 */
function CocinaBoard({ session, expiring, onSessionRevoked }: CocinaBoardProps) {
  const { orders, connection, stockAlerts, dismissStockAlerts, revoked } = useKitchenQueue(
    session.accessToken,
  );

  // Revisión final (Critical): "sin acusar" se deriva de los pedidos
  // PENDIENTES reales, nunca del id del último `kitchen:order-new` — ese
  // evento es solo uno de varios caminos por los que un pedido pendiente
  // puede llegar a `orders` (también por el polling de respaldo cada 10s,
  // por el refetch completo al reconectar, o porque ya estaba pendiente
  // cuando se montó la página). Atarse solo al evento de socket dejaba
  // exactamente esos otros caminos sin sonido ni pulso — el "pedido perdido
  // en silencio" que esta pantalla existe para evitar.
  const [acknowledgedIds, setAcknowledgedIds] = useState<Set<string>>(new Set());

  const pendingOrders = orders.filter((order) => order.status === 'pending_acceptance');
  const pendingCount = pendingOrders.length;
  const unacknowledgedCount = pendingOrders.filter((order) => !acknowledgedIds.has(order.id)).length;
  const acknowledged = unacknowledgedCount === 0;
  const pulsingColumn: OrderStatus | null =
    pendingOrders.length > 0 && unacknowledgedCount > 0 ? 'pending_acceptance' : null;

  // No memoizado a propósito: necesita los `pendingOrders` MÁS RECIENTES en
  // el momento del click (no los que existían cuando se montó el componente
  // o se creó un callback estable), y solo se usa como handler de un botón,
  // nunca como dependencia de otro efecto.
  function acknowledgeAllPending() {
    setAcknowledgedIds((prev) => new Set([...prev, ...pendingOrders.map((order) => order.id)]));
  }

  // Único reloj de esta página para la antigüedad de los pedidos (brief,
  // Step 4): ni `OrderColumns` ni `OrderCard` corren su propio timer.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), ORDER_AGE_TICK_MS);
    return () => clearInterval(interval);
  }, []);

  // La reconciliación de un `rejected` del socket contra `/auth/me` (y, si
  // confirma 200, la reapertura del socket) ahora vive en
  // `useKitchenQueue` (revisión final, finding 2) — `/pedidos` la necesita
  // igual que `/cocina`, así que dejó de ser código propio de esta página.
  // Acá solo queda reaccionar a `revoked` cuando el hook confirma una
  // revocación real. `revokedHandledRef` evita invocar `onSessionRevoked`
  // más de una vez para la misma revocación (p. ej. si `revoked` se
  // mantiene en el mismo valor entre renders).
  const revokedHandledRef = useRef<'expired' | 'forbidden' | null>(null);
  useEffect(() => {
    if (revoked !== null && revokedHandledRef.current !== revoked) {
      revokedHandledRef.current = revoked;
      onSessionRevoked(revoked);
    }
  }, [revoked, onSessionRevoked]);

  const [assignRiderOrder, setAssignRiderOrder] = useState<OrderDto | null>(null);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const openOrder = openOrderId ? orders.find((order) => order.id === openOrderId) ?? null : null;

  // "Abrir una tarjeta" también acusa recibo de ESE pedido puntual (spec:
  // la alerta calla "hasta que alguien toca la tarjeta o la acepta") — sin
  // tocar el estado de las demás tarjetas pendientes que siguen sin abrirse.
  // Agregar el id de un pedido que no está pendiente es inofensivo: nunca
  // contaba como "sin acusar", así que no hace falta filtrar por estado acá.
  function openOrderAndAcknowledge(orderId: string) {
    setAcknowledgedIds((prev) => new Set(prev).add(orderId));
    setOpenOrderId(orderId);
  }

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
    <div className="flex h-screen flex-col overflow-hidden bg-[color:var(--color-bg)]">
      <KitchenHeader token={session.accessToken} role={session.user.role} connection={connection} />
      {expiring && <ExpiryNotice />}
      <ConnectionBanner connection={connection} />
      <StockAlert alerts={stockAlerts} onDismiss={dismissStockAlerts} />
      <div className="px-4 pt-4">
        <NewOrderAlert pendingCount={pendingCount} acknowledged={acknowledged} onAcknowledge={acknowledgeAllPending} />
      </div>

      {/*
        Un solo dueño de acciones para todo el tablero (Task 4): `OrderColumns`
        (con sus tarjetas, cada una con su propio `<OrderActions>`),
        `AssignRiderDialog` y `OrderDetail` (que también monta `<OrderActions>`
        para el pedido abierto) comparten la MISMA instancia de
        `useOrderAction` — necesario para que el arrastre entre columnas
        (`useOrderDrag`, ya implementado) comparta `isPending(orderId)`/
        `errorFor(orderId)` con los botones propios de la tarjeta.
        `order-history.tsx` queda deliberadamente afuera de este provider (no
        se toca en esta tarea).
      */}
      <OrderActionProvider token={session.accessToken}>
        <CocinaBoardTablero
          orders={orders}
          now={now}
          pulsingColumn={pulsingColumn}
          renderActions={renderActions}
          onOpen={openOrderAndAcknowledge}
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

interface CocinaBoardTableroProps {
  orders: OrderDto[];
  now: Date;
  pulsingColumn: OrderStatus | null;
  renderActions: (order: OrderDto) => ReactNode;
  onOpen: (id: string) => void;
  token: string;
  /** Pedido elegido por el botón "Asignar repartidor" de una tarjeta — el otro origen posible del mismo diálogo (ver `CocinaBoardTablero`). */
  assignRiderOrder: OrderDto | null;
  onCloseAssignRider: () => void;
  openOrderId: string | null;
  openOrder: OrderDto | null;
  onCloseDetail: () => void;
}

/**
 * Task 7: el pedazo del tablero que necesita vivir DENTRO de
 * `OrderActionProvider` — `useOrderDrag` llama `useSharedOrderAction()`
 * internamente, que sólo encuentra el dueño de acciones compartido si quien
 * lo invoca es, de verdad, un descendiente del provider en el árbol de
 * React (no alcanza con que el *código* esté "adentro" del bloque JSX que
 * arma `CocinaBoard`: el provider sólo ve como descendientes a los
 * componentes que renderiza, y `CocinaBoard` en sí no lo es). Por eso este
 * componente existe separado, no como código suelto dentro de `CocinaBoard`.
 *
 * También arma el `AssignRiderDialog`/`OrderDetail` porque el diálogo de
 * repartidor tiene DOS orígenes posibles ahora: el botón propio de la
 * tarjeta (`assignRiderOrder`, estado de `CocinaBoard`) y el soltado directo
 * sobre EN CAMINO cuando hay que preguntar (`riderPrompt`, de
 * `useOrderDrag`). `assignRiderOrder ?? riderPrompt` decide cuál manda —
 * nunca hay los dos a la vez en la práctica (uno nace de un click, el otro
 * de un soltado), así que el orden de la cadena no importa. Cerrar limpia
 * los dos orígenes sin condicionar nada: `onCloseAssignRider()` y
 * `closeRiderPrompt()` son ambos no-op si su propio estado ya era `null`.
 */
function CocinaBoardTablero({
  orders,
  now,
  pulsingColumn,
  renderActions,
  onOpen,
  token,
  assignRiderOrder,
  onCloseAssignRider,
  openOrderId,
  openOrder,
  onCloseDetail,
}: CocinaBoardTableroProps) {
  // Precarga de repartidores (brief, Step 4): misma clave que usa
  // `AssignRiderDialog` (`['riders']`) y que lee `useOrderDrag` para decidir
  // sin preguntar — sin `enabled`, a propósito: tiene que estar caliente
  // ANTES de que se abra cualquier diálogo, no recién cuando se abre uno.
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
        <div className="min-h-0 flex-1 overflow-hidden px-4 py-4">
          <OrderColumns
            orders={orders}
            now={now}
            renderActions={renderActions}
            onOpen={onOpen}
            pulsingColumn={pulsingColumn}
            pendingMove={pendingMove}
            draggable
          />
        </div>

        {/*
          Revisión final (Important 1): la tarjeta arrastrada se mueve sólo
          vía el `transform` de `useDraggable`, DENTRO de una columna
          `overflow-y: auto` que a su vez vive en este wrapper
          `overflow-hidden` — al cruzar el borde de su propia columna queda
          recortada, aunque el soltado siga resolviendo bien (dnd-kit calcula
          la colisión contra el rect trasladado, no contra lo que
          efectivamente se pinta). `DragOverlay` renderiza una copia flotante
          vía portal, que escapa de ese `overflow` — la tarjeta de origen
          sigue en su columna, atenuada por el tratamiento "viajando" que ya
          traía (`pending`/`isDragging` → opacidad baja + borde fuerte).
          `onOpen` es un no-op acá: esta copia es sólo visual, tocarla nunca
          tendría sentido (ni siquiera recibe eventos de puntero reales
          durante el arrastre).
        */}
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

/**
 * Instrucciones en español para el lector de pantalla (hallazgo Important de
 * la revisión de esta tarea): sin esto, `DndContext` usa su propio texto en
 * inglés por defecto ("To pick up a draggable item, press the space bar…"),
 * vinculado a cada tarjeta arrastrable vía `aria-describedby` — esta tarea es
 * la que recién monta `DndContext` por primera vez, así que es la que tiene
 * que evitar ese texto en inglés. Describe las teclas reales del
 * `KeyboardSensor` de la Task 6 (`KEYBOARD_CODES` en `use-order-drag.ts`):
 * Espacio para levantar/soltar, flechas para mover, Escape para cancelar —
 * nunca Enter, que ahí queda reservado para abrir el detalle.
 */
const DRAG_SCREEN_READER_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    'Para levantar una tarjeta, presioná la barra espaciadora. Usá las flechas para moverla entre columnas. Presioná la barra espaciadora de nuevo para soltarla, o Escape para cancelar.',
};

/** Etiqueta de columna para los anuncios de lector de pantalla — mismas cuatro columnas que `KITCHEN_COLUMNS`, el único universo posible de `over.id` en este tablero. */
function columnLabel(status: OrderStatus | null): string {
  if (!status) {
    return 'ninguna columna';
  }
  return KITCHEN_COLUMNS.find((column) => column.status === status)?.label ?? status;
}

/** Anuncios en español para el lector de pantalla (brief, Step 3): uno por cada fase del arrastre, siempre con el número de pedido en vez de su id interno. */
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
