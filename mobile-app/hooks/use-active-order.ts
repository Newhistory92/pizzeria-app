import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { NetworkError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { isLiveOrder } from '@/lib/orders/timeline';
import { isPaymentRejected } from '@/hooks/use-order';
import { useSession } from '@/store/session';
import type { OrderDto } from '@/types/api';

/**
 * Task 9 de la rebanada 3 (seguimiento), §7.7 del spec: el "pedido en curso"
 * de la franja del inicio — el más nuevo de `GET /orders/mine` cuyo estado
 * pasa `isLiveOrder` (Task 4: `pending_acceptance`, `accepted`, `ready`,
 * `on_the_way`). Explícitamente NO "cualquiera que no sea terminal": eso
 * incluiría `pending_payment`, que cubre tanto al cliente que abandonó el
 * checkout de Mercado Pago como, peor, al que tuvo la tarjeta rechazada —su
 * pedido se queda en `pending_payment` hasta que lo mueva el cron, hasta
 * media hora— y que vería una franja anunciando un pedido en camino que no
 * existe. `isLiveOrder` ya excluye `pending_payment` sea cual sea
 * `paymentStatus`, pero sumamos el chequeo de `isPaymentRejected` (ya
 * resuelto en `hooks/use-order.ts`, reusado y no reescrito acá) como
 * refuerzo explícito de esa exclusión, no como lógica nueva.
 *
 * Cuándo se pide, y el 401 (§7.7 del spec): hoy el inicio no toca ningún
 * endpoint con sesión —catálogo, zonas, promociones y estado del local son
 * públicos— y ésta sería su primera llamada autenticada. `apiFetch` dispara
 * el `signOut` global ante CUALQUIER 401 (`setOnUnauthorized`,
 * `lib/api/client.ts`), así que sólo se pide con `user != null` y la sesión
 * ya hidratada — nunca antes, para no arriesgar cerrar la sesión con sólo
 * abrir la app.
 */
export interface UseActiveOrderResult {
  order: OrderDto | null;
}

function isActiveOrder(order: OrderDto): boolean {
  return isLiveOrder(order.status) && !isPaymentRejected(order);
}

/** El más nuevo (`createdAt`) entre los que pasan `isActiveOrder`, o `null` si no hay ninguno. */
function pickActiveOrder(orders: OrderDto[]): OrderDto | null {
  const activeOrders = orders.filter(isActiveOrder);
  if (activeOrders.length === 0) {
    return null;
  }
  return activeOrders.reduce((newest, order) =>
    Date.parse(order.createdAt) > Date.parse(newest.createdAt) ? order : newest,
  );
}

/**
 * Hallazgo Important 1 de la revisión final: este efecto sólo dependía de
 * `[userId, isHydrated]`, así que pedía una sola vez al montar y nunca más —
 * pero el `Stack` de expo-router no desmonta pantallas por defecto
 * (`unmountOnBlur: false`), así que un cliente que hace un pedido y vuelve al
 * inicio seguía viendo el inicio sin franja (o, peor, una franja vieja que ya
 * no corresponde) hasta que cerrara y volviera a abrir la app. `load` ahora
 * se dispara también al volver el foco a esta pantalla (`useFocusEffect`,
 * re-exportado por `expo-router`) y al volver la app al frente (`AppState`,
 * mismo patrón que ya usa `hooks/use-order.ts`).
 *
 * Minors 3 y 6 de la re-revisión del fix wave (ver los comentarios puntuales
 * dentro de `load`): ese mismo refetch de foco/`AppState` podía borrar una
 * franja válida ante cualquier falla (incluida una de red transitoria, muy
 * común justo al volver del fondo), y no descartaba una respuesta vieja que
 * resuelve después que una más nueva cuando dos llamadas quedan encimadas.
 */
export function useActiveOrder(): UseActiveOrderResult {
  const { user, isHydrated } = useSession();
  const [order, setOrder] = useState<OrderDto | null>(null);
  const userId = user?.id ?? null;
  const mountedRef = useRef(true);
  // Minor 6 de la re-revisión del fix wave: `mountedRef` sólo cubre
  // "desmontado o no" — no alcanza para descartar una respuesta vieja que
  // resuelve DESPUÉS que una más nueva (foco y `AppState` pueden disparar
  // `load()` dos veces encimadas, p. ej. un foco mientras la recarga de
  // `AppState` anterior todavía está en vuelo). Mismo idioma que el efecto de
  // verificación de pago de `hooks/use-order.ts`, pero como token creciente
  // en vez de un booleano por efecto: acá `load()` se invoca repetidas veces
  // desde closures de `useFocusEffect`/`AppState`, no una vez por corrida de
  // un único efecto.
  const latestRequestIdRef = useRef(0);

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const load = useCallback(async () => {
    const requestId = ++latestRequestIdRef.current;

    if (!isHydrated || !userId) {
      // También cuenta como "la corrida más nueva": cerrar sesión mientras
      // una recarga anterior sigue en vuelo no debe dejar que esa respuesta
      // tardía repueble la franja para una sesión que ya no es la actual.
      if (mountedRef.current && requestId === latestRequestIdRef.current) {
        setOrder(null);
      }
      return;
    }

    try {
      const orders = await api.myOrders();
      if (!mountedRef.current || requestId !== latestRequestIdRef.current) {
        return;
      }
      setOrder(pickActiveOrder(orders));
    } catch (cause) {
      if (!mountedRef.current || requestId !== latestRequestIdRef.current) {
        return;
      }
      if (cause instanceof NetworkError) {
        // Minor 3 de la re-revisión: una falla de red transitoria (muy
        // común justo al volver la app al frente, cuando la conexión
        // todavía se está restableciendo) no significa que el pedido haya
        // dejado de existir — se mantiene el último que se vio en vez de
        // borrar la franja hasta el próximo refetch que sí funcione.
        return;
      }
      // Cualquier otro error (p. ej. un 401, que además dispara el signOut
      // global desde `apiFetch` — ver `setOnUnauthorized`) sí significa que
      // este pedido ya no es válido para la sesión actual.
      setOrder(null);
    }
  }, [userId, isHydrated]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void load();
      }
    });
    return () => subscription.remove();
  }, [load]);

  return { order };
}
