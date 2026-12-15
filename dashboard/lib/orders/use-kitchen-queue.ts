'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchKitchenQueue } from './api';
import { applyOrderEvent } from './queue';
import type { OrderDto } from './types';
import { connectKitchenSocket, type ConnectionState, type StockLowEvent } from '../realtime/socket';
import { apiFetch } from '../api/client';
import { ForbiddenError, SessionExpiredError } from '../api/errors';

/** Clave de React Query para la cola de cocina — un único lugar que la nombra. */
export const KITCHEN_QUEUE_KEY = ['kitchen-queue'] as const;

/**
 * Pausa mínima antes de reabrir el socket tras un `rejected` reconciliado
 * como falso positivo (ver el comentario de `reconnectSocket` más abajo).
 * No es un backoff sofisticado: alcanza con que la reconexión, en el caso
 * patológico de una falla persistente del lado del backend, no sea un loop
 * síncrono sin ninguna pausa entre intentos.
 *
 * Revisión final (Important, finding 2): este valor vivía en
 * `app/cocina/page.tsx`, junto con todo el efecto de reconciliación —
 * movido acá porque `/pedidos` (`PedidosBoard`) usa el mismo
 * `useKitchenQueue` y tenía exactamente el mismo agujero (un `rejected` del
 * socket dejaba el feed muerto sin reconectar nunca, sin aviso visible más
 * allá de lo que el propio `connection` ya reporta). El plan es explícito en
 * que este tipo de comportamiento es el mismo dominio en las dos pantallas
 * ("cambia el layout, no el dominio") — por eso la reconciliación pasa a
 * vivir acá, una sola vez, y cualquier consumidor de este hook la hereda
 * automáticamente.
 */
export const RECONNECT_DELAY_MS = 1_000;

export interface UseKitchenQueueResult {
  orders: OrderDto[];
  connection: ConnectionState;
  isLoading: boolean;
  error: Error | null;
  /** El id del último pedido que llegó por `kitchen:order-new` — lo consume la alerta de la Task 6. */
  lastNewOrderId: string | null;
  /** Los `stock:low` acumulados del turno — los consume el aviso visual de la Task 10. */
  stockAlerts: StockLowEvent[];
  dismissStockAlerts(): void;
  /**
   * Cierra el socket actual (si quedó vivo) y abre uno nuevo de cero.
   *
   * Hace falta porque un `'rejected'` que termina siendo un falso positivo
   * (Task 10, el hallazgo de la Task 3: un hiccup transitorio de base de
   * datos en `resolveRole` también dispara `socket.disconnect(true)`) deja
   * el socket realmente MUERTO, no "reintentando solo": `socket.io-client`
   * llama a `this.destroy()` ante un `disconnect(true)` iniciado por el
   * servidor (ver el comentario de `connectKitchenSocket` en
   * `realtime/socket.ts` y la doc de la librería: "the disconnection was
   * initiated by the server, you need to manually reconnect"). El
   * reconector automático del `Manager` nunca entra en juego en ese
   * camino — a diferencia de una caída de red común, donde sí reintenta
   * solo. Por eso esto no resucita el socket viejo (la librería no lo
   * permite) sino que fuerza que el efecto de abajo lo tire y abra uno
   * nuevo.
   */
  reconnectSocket(): void;
  /**
   * `null` mientras no hay ninguna revocación confirmada. Se fija a
   * `'forbidden'`/`'expired'` cuando la reconciliación de un `rejected`
   * repregunta `GET /auth/me` y esa llamada puntual devuelve 403/401 — la
   * única señal autoritativa de que el `rejected` del socket SÍ era una
   * revocación real (y no, por ejemplo, el hiccup transitorio de base de
   * datos que encontró el reviewer de la Task 3). Quien consuma este hook
   * decide qué hacer con la revocación (bloquear la pantalla, redirigir,
   * etc.) — este hook solo la detecta y la expone.
   */
  revoked: 'expired' | 'forbidden' | null;
}

/**
 * El corazón del tablero de cocina: combina la carga inicial por HTTP
 * (`fetchKitchenQueue`), el parche en vivo por socket
 * (`connectKitchenSocket`) y un respaldo por polling cada 10s mientras la
 * conexión está caída, todo a través de la caché de React Query — nunca
 * mediante estado de componente. Este hook es el único que abre el socket;
 * cualquier otra pantalla que necesite la cola la lee de la misma
 * `KITCHEN_QUEUE_KEY`.
 *
 * Nada acá es optimista: la cola sólo refleja lo que el servidor mandó,
 * sea por la carga inicial, un evento de socket, o el refetch de
 * reconexión — nunca un estado adivinado del lado cliente.
 */
export function useKitchenQueue(token: string): UseKitchenQueueResult {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [lastNewOrderId, setLastNewOrderId] = useState<string | null>(null);
  const [stockAlerts, setStockAlerts] = useState<StockLowEvent[]>([]);
  // Cambiar este contador es la única señal que el efecto de abajo necesita
  // para tirar el socket actual y abrir uno nuevo — ver `reconnectSocket`.
  const [reconnectNonce, setReconnectNonce] = useState(0);
  // `null` hasta que la reconciliación de un `rejected` confirme una
  // revocación real contra `/auth/me` — ver `revoked` en
  // `UseKitchenQueueResult`.
  const [revoked, setRevoked] = useState<'expired' | 'forbidden' | null>(null);

  const query = useQuery({
    queryKey: KITCHEN_QUEUE_KEY,
    queryFn: () => fetchKitchenQueue(token),
    // Respaldo por polling SOLO mientras no hay conexión en vivo — con el
    // socket arriba, el polling competiría con sus eventos sin aportar nada.
    refetchInterval: connection === 'disconnected' ? 10_000 : false,
  });

  // Ref en vez de capturar `query.refetch` directo en el closure del efecto
  // de abajo: ese efecto sólo debe depender de `[token, queryClient]] (para
  // no reabrir el socket en cada refetch), pero necesita la función de
  // refetch MÁS RECIENTE al reconectar, no la que existía cuando el socket
  // se abrió.
  const refetchRef = useRef(query.refetch);
  useEffect(() => {
    refetchRef.current = query.refetch;
  });

  // Guarda el estado de conexión anterior fuera de React para decidir, sin
  // ambigüedad, si una notificación de 'connected' es una TRANSICIÓN hacia
  // conectado (dispara el refetch único) o una repetición del mismo estado.
  const previousConnectionRef = useRef<ConnectionState>('connecting');

  useEffect(() => {
    const cleanup = connectKitchenSocket(token, {
      onOrderNew(order) {
        setLastNewOrderId(order.id);
        queryClient.setQueryData<OrderDto[]>(KITCHEN_QUEUE_KEY, (prev) =>
          applyOrderEvent(prev ?? [], order),
        );
      },
      onOrderUpdated(order) {
        queryClient.setQueryData<OrderDto[]>(KITCHEN_QUEUE_KEY, (prev) =>
          applyOrderEvent(prev ?? [], order),
        );
      },
      onStatus(order) {
        queryClient.setQueryData<OrderDto[]>(KITCHEN_QUEUE_KEY, (prev) =>
          applyOrderEvent(prev ?? [], order),
        );
      },
      onStockLow(event) {
        setStockAlerts((prev) => [...prev, event]);
      },
      onConnectionChange(state) {
        const wasConnected = previousConnectionRef.current === 'connected';
        previousConnectionRef.current = state;
        setConnection(state);

        // Review Focus 4: al pasar a 'connected' desde CUALQUIER otro
        // estado, un único refetch completo de la cola — nunca confiar en
        // lo que haya parcheado la caché mientras estuvo desconectado.
        if (state === 'connected' && !wasConnected) {
          void refetchRef.current();
        }
      },
    });

    return cleanup;
    // `reconnectNonce` no cambia nunca el token ni el query client: solo
    // está acá para forzar que este efecto se limpie (tira el socket
    // actual) y vuelva a correr (abre uno nuevo) cuando alguien llama a
    // `reconnectSocket()`.
  }, [token, queryClient, reconnectNonce]);

  const dismissStockAlerts = useCallback(() => {
    setStockAlerts([]);
  }, []);

  const reconnectSocket = useCallback(() => {
    setReconnectNonce((n) => n + 1);
  }, []);

  // Reconciliación de un `rejected` del socket (movida acá desde
  // `app/cocina/page.tsx` — revisión final, finding 2): dispara apenas
  // `connection` pasa a `'rejected'`, nunca espera a que quien use este hook
  // reaccione por su cuenta. Un 401/403 de ESTA llamada puntual a
  // `/auth/me` es la señal autoritativa de vencimiento/revocación.
  // `reconcilingRef` evita relanzar una segunda consulta mientras la primera
  // sigue en vuelo si `connection` sigue en `'rejected'` entre renders.
  //
  // Un 200 NO significa "no hace falta hacer nada": `socket.io-client`
  // destruye el socket ante un `disconnect(true)` iniciado por el servidor y
  // NO lo reconecta solo (a diferencia de una caída de red común) — así que
  // sin forzar una conexión nueva, un `rejected` que termina siendo un
  // hiccup transitorio de base de datos (Task 3) dejaría el feed en vivo
  // muerto en silencio por el resto del turno. Por eso el 200 agenda
  // `reconnectSocket()` (con una pausa mínima, `RECONNECT_DELAY_MS`, para no
  // entrar en un loop síncrono si el problema de fondo persiste) en vez de
  // no hacer nada.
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
        await apiFetch('/auth/me', { token });
        // 200: no fue una revocación real (p. ej. el hiccup de base de
        // datos que encontró el reviewer de la Task 3) — pero el socket SÍ
        // quedó muerto, así que hay que abrir uno nuevo a mano.
        reconnectTimeoutRef.current = setTimeout(() => {
          reconnectSocket();
        }, RECONNECT_DELAY_MS);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          setRevoked('forbidden');
        } else if (error instanceof SessionExpiredError) {
          setRevoked('expired');
        }
        // Cualquier otro error (de red, por ejemplo) se ignora: la próxima
        // vez que `connection` vuelva a `'rejected'` se reintenta solo.
      } finally {
        reconcilingRef.current = false;
      }
    })();
  }, [connection, token, reconnectSocket]);

  return {
    orders: query.data ?? [],
    connection,
    isLoading: query.isLoading,
    error: query.error as Error | null,
    lastNewOrderId,
    stockAlerts,
    dismissStockAlerts,
    reconnectSocket,
    revoked,
  };
}
