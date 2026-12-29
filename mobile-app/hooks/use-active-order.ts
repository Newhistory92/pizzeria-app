import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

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
 */
export function useActiveOrder(): UseActiveOrderResult {
  const { user, isHydrated } = useSession();
  const [order, setOrder] = useState<OrderDto | null>(null);
  const userId = user?.id ?? null;
  const mountedRef = useRef(true);

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  const load = useCallback(async () => {
    if (!isHydrated || !userId) {
      if (mountedRef.current) {
        setOrder(null);
      }
      return;
    }

    try {
      const orders = await api.myOrders();
      if (mountedRef.current) {
        setOrder(pickActiveOrder(orders));
      }
    } catch {
      // Sin red, 401 (ya manejado por el gancho global) o cualquier otra
      // falla: no hay nada que anunciar, no un error que mostrar — la
      // franja es un atajo, no la pantalla de seguimiento en sí.
      if (mountedRef.current) {
        setOrder(null);
      }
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
