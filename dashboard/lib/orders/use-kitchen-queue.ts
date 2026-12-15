'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchKitchenQueue } from './api';
import { applyOrderEvent } from './queue';
import type { OrderDto } from './types';
import { connectKitchenSocket, type ConnectionState, type StockLowEvent } from '../realtime/socket';

/** Clave de React Query para la cola de cocina — un único lugar que la nombra. */
export const KITCHEN_QUEUE_KEY = ['kitchen-queue'] as const;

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

  return {
    orders: query.data ?? [],
    connection,
    isLoading: query.isLoading,
    error: query.error as Error | null,
    lastNewOrderId,
    stockAlerts,
    dismissStockAlerts,
    reconnectSocket,
  };
}
