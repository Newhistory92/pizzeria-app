'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useKitchenQueue } from '../../lib/orders/use-kitchen-queue';
import { OrderColumns } from '../../components/orders/order-columns';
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
import type { OrderDto, OrderStatus } from '../../lib/orders/types';

/** Mismo intervalo que `SessionGate` (`REEVALUATE_INTERVAL_MS`) para la reevaluación del reloj local — no hace falta que coincida, pero reusar el valor evita inventar un segundo número mágico. */
const REEVALUATE_INTERVAL_MS = 30_000;

/**
 * Pausa mínima antes de reabrir el socket tras un `rejected` reconciliado
 * como falso positivo (revisión posterior a la primera entrega de esta
 * tarea — ver el comentario de `reconnectSocket` en `use-kitchen-queue.ts`).
 * No es un backoff sofisticado: alcanza con que la reconexión, en el caso
 * patológico de una falla persistente del lado del backend, no sea un loop
 * síncrono sin ninguna pausa entre intentos.
 */
const RECONNECT_DELAY_MS = 1_000;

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
 * repregunta a `GET /auth/me` (ver el efecto de reconciliación en
 * `CocinaBoard`) y solo si ESA llamada confirma 401/403 se llega al mismo
 * bloqueo que un vencimiento por reloj. Mismo resto del criterio que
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
  // — la reconciliación disparada por un `rejected` del socket (en
  // `CocinaBoard`) sigue siendo el camino rápido, pero si esa reconciliación
  // revive el socket con éxito, puede que nunca vuelva a rechazar, y sin
  // este backstop la revocación real quedaría sin ninguna forma de
  // detectarse hasta que el usuario recargue la pantalla.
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
  const { orders, connection, lastNewOrderId, stockAlerts, dismissStockAlerts, reconnectSocket } = useKitchenQueue(
    session.accessToken,
  );

  // "Acusado" vuelve a `false` cada vez que `lastNewOrderId` cambia a un
  // valor nuevo (brief, Step 4) — tanto el pulso de la columna como el
  // sonido de `NewOrderAlert` dependen de este mismo estado, nunca de dos
  // relojes de verdad separados.
  const [acknowledged, setAcknowledged] = useState(true);
  const previousNewOrderIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastNewOrderId !== null && lastNewOrderId !== previousNewOrderIdRef.current) {
      setAcknowledged(false);
    }
    previousNewOrderIdRef.current = lastNewOrderId;
  }, [lastNewOrderId]);

  const pendingCount = orders.filter((order) => order.status === 'pending_acceptance').length;
  const pulsingColumn: OrderStatus | null = pendingCount > 0 && !acknowledged ? 'pending_acceptance' : null;

  // Único reloj de esta página para la antigüedad de los pedidos (brief,
  // Step 4): ni `OrderColumns` ni `OrderCard` corren su propio timer.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), ORDER_AGE_TICK_MS);
    return () => clearInterval(interval);
  }, []);

  // Reconciliación de un `rejected` del socket (ver el comentario de
  // `CocinaPage`): dispara apenas `connection` pasa a `'rejected'`, nunca
  // espera al timer de 30s del gate. Un 401/403 es la señal autoritativa de
  // vencimiento/revocación. `reconcilingRef` evita relanzar una segunda
  // consulta mientras la primera sigue en vuelo si `connection` sigue en
  // `'rejected'` entre renders.
  //
  // Revisión posterior a la primera entrega (Critical): un 200 NO significa
  // "no hace falta hacer nada". `socket.io-client` destruye el socket ante
  // un `disconnect(true)` iniciado por el servidor y NO lo reconecta solo
  // (a diferencia de una caída de red común) — así que sin forzar una
  // conexión nueva, un `rejected` que termina siendo el hiccup transitorio
  // de base de datos de la Task 3 dejaría el feed en vivo muerto en
  // silencio por el resto del turno, exactamente lo que esta pantalla existe
  // para evitar. Por eso el 200 agenda `reconnectSocket()` (con una pausa
  // mínima, `RECONNECT_DELAY_MS`, para no entrar en un loop síncrono si el
  // problema de fondo persiste) en vez de no hacer nada.
  const reconcilingRef = useRef(false);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (reconnectTimeoutRef.current !== null) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (connection !== 'rejected' || reconcilingRef.current) {
      return;
    }
    reconcilingRef.current = true;
    void (async () => {
      try {
        await apiFetch('/auth/me', { token: session.accessToken });
        // 200: no fue una revocación real (p. ej. el hiccup de base de
        // datos que encontró el reviewer de la Task 3) — pero el socket SÍ
        // quedó muerto, así que hay que abrir uno nuevo a mano.
        reconnectTimeoutRef.current = setTimeout(() => {
          reconnectSocket();
        }, RECONNECT_DELAY_MS);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          onSessionRevoked('forbidden');
        } else if (error instanceof SessionExpiredError) {
          onSessionRevoked('expired');
        }
        // Cualquier otro error (de red, por ejemplo) se ignora: la próxima
        // vez que `connection` vuelva a `'rejected'` se reintenta solo. El
        // backstop del timer periódico de `CocinaPage` (`pollAuthMe`) sigue
        // corriendo en paralelo por si este camino nunca vuelve a dispararse.
      } finally {
        reconcilingRef.current = false;
      }
    })();
  }, [connection, session.accessToken, onSessionRevoked, reconnectSocket]);

  const [assignRiderOrder, setAssignRiderOrder] = useState<OrderDto | null>(null);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const openOrder = openOrderId ? orders.find((order) => order.id === openOrderId) ?? null : null;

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
        <NewOrderAlert pendingCount={pendingCount} acknowledged={acknowledged} onAcknowledge={() => setAcknowledged(true)} />
      </div>

      <div className="flex-1 overflow-hidden px-4 py-4">
        <OrderColumns
          orders={orders}
          now={now}
          renderActions={renderActions}
          onOpen={setOpenOrderId}
          pulsingColumn={pulsingColumn}
        />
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
    </div>
  );
}
