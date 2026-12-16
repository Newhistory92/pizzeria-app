'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useOrderAction, type UseOrderActionResult } from './use-order-action';

const OrderActionContext = createContext<UseOrderActionResult | null>(null);

interface OrderActionProviderProps {
  token: string;
  children: ReactNode;
}

/**
 * Monta UNA sola instancia de `useOrderAction` para todo su subárbol — la
 * razón de ser de la Task 4 (brief: "Un solo dueño de acciones por
 * tablero"). Sin este provider, cada `<OrderActions>` crea su propia
 * instancia (con su propio `isPending(orderId)`/`errorFor(orderId)`,
 * independientes de cualquier otra), lo que alcanza para una tarjeta
 * aislada (p. ej. `order-history.tsx`, que no monta este provider) pero no
 * para un tablero donde el arrastre entre columnas (`useOrderDrag`, ya
 * implementado) necesita compartir ese mismo estado con los botones de la
 * propia tarjeta: de lo contrario se podría arrastrar una tarjeta mientras
 * su botón está en vuelo, o un error de arrastre no tendría dónde
 * mostrarse.
 */
export function OrderActionProvider({ token, children }: OrderActionProviderProps) {
  const orderAction = useOrderAction(token);
  return <OrderActionContext.Provider value={orderAction}>{children}</OrderActionContext.Provider>;
}

/** `null` fuera de un `OrderActionProvider` — quien lo consume cae de vuelta a su propia instancia (ver `OrderActions`). */
export function useSharedOrderAction(): UseOrderActionResult | null {
  return useContext(OrderActionContext);
}
