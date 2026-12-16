'use client';

import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  KeyboardCode,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { acceptOrder, assignRider, markOnTheWay, markReady } from './api';
import { decideRider, resolveDrop } from './drag';
import { useSharedOrderAction } from './order-action-context';
import type { OrderDto, OrderStatus, RiderDto } from './types';

/** La tarjeta que está "viajando": sigue en `orders` con su estado del servidor, pero se muestra en la columna destino mientras la acción sigue en vuelo. */
export interface PendingMove {
  orderId: string;
  toStatus: OrderStatus;
}

/**
 * Revisión final (Important 3): antes era un único `PendingMove | null`.
 * Soltar el pedido A (prende la marca) y, ANTES de que A resuelva, soltar un
 * pedido B distinto (permitido — Task 4 sólo bloquea un segundo soltado del
 * MISMO pedido) pisaba la única marca existente: A perdía su destino visual
 * y saltaba de vuelta a su columna de origen mientras su propia request
 * seguía en el aire, para volver a saltar adelante recién cuando esa
 * request resolvía. Un mapa por `orderId` deja que cada pedido con una
 * acción en vuelo tenga su propia entrada, sin que ninguno pise la del
 * otro.
 */
export type PendingMoveMap = ReadonlyMap<string, OrderStatus>;

interface UseOrderDragArgs {
  orders: OrderDto[];
  token: string;
}

export interface UseOrderDragResult {
  pendingMove: PendingMoveMap;
  onDragStart(event: DragStartEvent): void;
  onDragEnd(event: DragEndEvent): void;
  onDragCancel(): void;
  /**
   * El pedido que se está arrastrando AHORA MISMO (entre `onDragStart` y
   * `onDragEnd`/`onDragCancel`) — revisión final (Important 1). Lo necesita
   * quien monta el tablero para alimentar un `<DragOverlay>`: sin él, la
   * tarjeta se mueve sólo vía el `transform` de `useDraggable` DENTRO de su
   * columna (`overflow-y: auto`, a su vez dentro de un tablero
   * `overflow-hidden`), así que al cruzar el borde de la columna queda
   * recortada — el soltado igual resuelve bien (dnd-kit usa el rect
   * trasladado, no lo pintado), pero visualmente la tarjeta desaparece a
   * mitad de gesto. `null` si no hay ningún arrastre en curso.
   */
  activeOrder: OrderDto | null;
  /** El pedido para el que hay que preguntar repartidor (2+ disponibles, o la lista de `['riders']` todavía no cargó) — `null` si no hay ninguno pendiente. */
  riderPrompt: OrderDto | null;
  closeRiderPrompt(): void;
  sensors: ReturnType<typeof useSensors>;
}

/** Misma clave que usa `AssignRiderDialog` para cachear la lista de repartidores — este hook sólo LEE lo que ya haya ahí, nunca la puebla ni la refetchea por su cuenta (salvo para invalidarla ante un fallo, más abajo). */
const RIDERS_QUERY_KEY = ['riders'];

/**
 * Teclas propias del `KeyboardSensor` para activar/terminar un arrastre:
 * sólo Espacio (más Tab para terminar, igual que el default de dnd-kit) —
 * deliberadamente SIN Enter. `order-card.tsx` usa Enter para abrir el
 * detalle en el mismo cuerpo clickeable que este hook vuelve arrastrable; si
 * el sensor también reaccionara a Enter, las dos acciones competirían por la
 * misma tecla. Con esta lista, Enter queda 100% para abrir el detalle (igual
 * que antes de esta tarea) y Espacio queda 100% para el gesto de arrastre
 * por teclado — ver `order-card.tsx`, donde el cuerpo clickeable delega
 * explícitamente a `listeners.onKeyDown` para cualquier tecla que no sea
 * Enter.
 */
const KEYBOARD_CODES = {
  start: [KeyboardCode.Space],
  cancel: [KeyboardCode.Esc],
  end: [KeyboardCode.Space, KeyboardCode.Tab],
};

/**
 * Traduce el soltado de una tarjeta del tablero en la acción de backend que
 * corresponde, apoyándose en las funciones puras de `resolveDrop`/
 * `decideRider` (Task 5) para decidir QUÉ hacer y en el dueño de acciones
 * compartido (`useSharedOrderAction`, Task 4) para EJECUTARLO — el mismo
 * canal que usan los botones propios de cada tarjeta, así que un arrastre y
 * un click comparten el mismo "en vuelo"/error por pedido (ninguno puede
 * pisar al otro).
 *
 * `pendingMove` es una marca puramente visual, nunca la fuente de verdad del
 * estado del pedido: se prende ANTES de arrancar la acción (para que la
 * tarjeta salte a la columna destino mientras la request sigue en el aire,
 * incluso si un evento de socket o un refetch siguen reportando el estado
 * viejo del servidor — ver el test "la marca de viaje gana sobre el estado
 * que trae la cola" en `order-columns.test.tsx`) y se apaga siempre en un
 * `finally`, haya salido bien o mal la acción. Un soltado `noop` o
 * `invalid` nunca la prende, porque ninguno de los dos dispara una acción.
 *
 * Sin `OrderActionProvider` en el árbol (`useSharedOrderAction()` devuelve
 * `null`), este hook no tiene dónde ejecutar nada ni dónde mostrar un error:
 * `onDragEnd` corta de entrada. En la práctica siempre hay un provider (lo
 * monta la pantalla que use este hook), pero el hook no asume que sea así.
 */
export function useOrderDrag({ orders, token }: UseOrderDragArgs): UseOrderDragResult {
  const queryClient = useQueryClient();
  const sharedAction = useSharedOrderAction();
  const [pendingMove, setPendingMove] = useState<PendingMoveMap>(() => new Map());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [riderPrompt, setRiderPrompt] = useState<OrderDto | null>(null);

  // Derivado, no estado propio: el id alcanza para encontrar el pedido
  // completo en `orders` en cualquier render — no hace falta guardar el
  // `OrderDto` entero ni mantenerlo sincronizado a mano.
  const activeOrder = activeId !== null ? (orders.find((order) => order.id === activeId) ?? null) : null;

  const mouseSensor = useSensor(MouseSensor, { activationConstraint: { distance: 8 } });
  const touchSensor = useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } });
  const keyboardSensor = useSensor(KeyboardSensor, { keyboardCodes: KEYBOARD_CODES });
  const sensors = useSensors(mouseSensor, touchSensor, keyboardSensor);

  const closeRiderPrompt = useCallback(() => setRiderPrompt(null), []);

  /** Prende la entrada de ESTE pedido en `pendingMove`, corre `fn` a través del dueño compartido, y la apaga pase lo que pase — sin tocar la entrada de ningún otro pedido en vuelo (revisión final, Important 3). */
  const runMove = useCallback(
    (orderId: string, toStatus: OrderStatus, fn: () => Promise<OrderDto | void>) => {
      if (!sharedAction) {
        return;
      }
      setPendingMove((current) => {
        const next = new Map(current);
        next.set(orderId, toStatus);
        return next;
      });
      void sharedAction.run(fn, orderId).finally(() => {
        setPendingMove((current) => {
          if (!current.has(orderId)) {
            return current;
          }
          const next = new Map(current);
          next.delete(orderId);
          return next;
        });
      });
    },
    [sharedAction],
  );

  /** Prende `activeOrder` — revisión final (Important 1), ver la nota de diseño en `UseOrderDragResult`. */
  const onDragStart = useCallback((event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  }, []);

  /** Apaga `activeOrder` ante un arrastre cancelado (p. ej. Escape) — `onDragEnd` nunca se llama en ese caso. */
  const onDragCancel = useCallback(() => {
    setActiveId(null);
  }, []);

  const onDragEnd = useCallback(
    (event: DragEndEvent) => {
      // Se apaga siempre, incluso en los `return` tempranos de abajo: el
      // gesto YA terminó (soltado, válido o no) apenas llega acá.
      setActiveId(null);
      if (!sharedAction) {
        return;
      }
      const { active, over } = event;
      if (!over) {
        return;
      }
      const orderId = String(active.id);
      const toStatus = over.id as OrderStatus;

      // Un pedido que ya no está en la cola (otra persona lo sacó, un evento
      // de socket, un refetch) no tiene `from` del cual partir: no rompe, no
      // hace nada.
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order) {
        return;
      }
      // Mientras la acción PROPIA de este pedido sigue en vuelo (un click o
      // un arrastre anterior todavía sin resolver), un nuevo soltado se
      // descarta sin más.
      if (sharedAction.isPending(orderId)) {
        return;
      }

      const outcome = resolveDrop(order.status, toStatus);

      switch (outcome.kind) {
        case 'noop':
          return;
        case 'invalid':
          sharedAction.showError(orderId, outcome.message);
          return;
        case 'accept':
          runMove(orderId, toStatus, () => acceptOrder(token, orderId));
          return;
        case 'ready':
          runMove(orderId, toStatus, () => markReady(token, orderId));
          return;
        case 'rider': {
          const riders = queryClient.getQueryData<RiderDto[]>(RIDERS_QUERY_KEY);
          const decision = decideRider(riders);
          switch (decision.kind) {
            case 'auto':
              runMove(orderId, toStatus, async () => {
                try {
                  await assignRider(token, orderId, decision.riderId);
                  return await markOnTheWay(token, orderId);
                } catch (error) {
                  // La decisión de asignar sin preguntar se tomó con la
                  // lista de repartidores que ya estaba cacheada. Si de
                  // todos modos falló (p. ej. 409 porque dejó de estar
                  // disponible justo antes), esa caché quedó vieja: el
                  // próximo intento tiene que partir de datos frescos.
                  void queryClient.invalidateQueries({ queryKey: RIDERS_QUERY_KEY });
                  throw error;
                }
              });
              return;
            // Sin datos todavía (`unknown`) se trata igual que "preguntar":
            // mejor mostrar el diálogo (que dispara su propia carga) que
            // arriesgarse a decidir con información que no existe.
            case 'ask':
            case 'unknown':
              setRiderPrompt(order);
              return;
            case 'none':
              sharedAction.showError(orderId, 'No hay repartidores disponibles.');
              return;
          }
        }
      }
    },
    [orders, queryClient, runMove, sharedAction, token],
  );

  return { pendingMove, onDragStart, onDragEnd, onDragCancel, activeOrder, riderPrompt, closeRiderPrompt, sensors };
}
