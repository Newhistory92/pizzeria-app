# Task 6 — El hook de arrastre y la marca de "viajando"

## Qué se implementó

1. **`dashboard/package.json`**: agregado `@dnd-kit/core@^6.3.1` como dependencia (no dev), más el `package-lock.json` actualizado por `npm install`.

2. **`dashboard/lib/orders/use-order-drag.ts`** (nuevo): el hook `useOrderDrag({ orders, token })`.
   - Exporta `interface PendingMove { orderId: string; toStatus: OrderStatus }`.
   - `onDragEnd(event)`: busca el pedido por `active.id` en `orders` (si no está, corta sin romper); si `sharedAction.isPending(orderId)` es `true`, descarta el soltado; llama `resolveDrop(order.status, over.id)` y ramifica:
     - `noop` → no hace nada.
     - `invalid` → `sharedAction.showError(orderId, message)`.
     - `accept`/`ready` → corre `acceptOrder`/`markReady` a través de `sharedAction.run()`, con `pendingMove` prendido antes del `await` y apagado en un `.finally()`.
     - `rider` → lee `['riders']` de la caché de React Query (nunca la refetchea por su cuenta) y llama `decideRider`: `auto` encadena `assignRider` + `markOnTheWay` dentro del mismo `run()` (mismo patrón que `AssignRiderDialog`); si ese `run()` falla, invalida `['riders']` antes de relanzar el error (para que el `catch` interno de `useOrderAction` también lo registre); `ask`/`unknown` → `riderPrompt = order`; `none` → `showError(orderId, 'No hay repartidores disponibles.')`.
   - `useSharedOrderAction()` se llama internamente; si devuelve `null` (sin `OrderActionProvider` en el árbol), `onDragEnd` no hace nada.
   - Sensores: `MouseSensor` (`distance: 8`), `TouchSensor` (`delay: 250, tolerance: 8`), `KeyboardSensor` (sin opciones), combinados con `useSensors`.

3. **`dashboard/components/orders/order-columns.tsx`**: dos props opcionales nuevas, `pendingMove?: PendingMove | null` (default `null`) y `draggable?: boolean` (default `false`) — no rompen ningún call site existente. El reparto de pedidos por columna (y el contador) ahora usa `effectiveStatus(order, pendingMove)` en vez de `order.status` directo. `useDroppable({ id: column.status })` vive en un subcomponente nuevo (`KitchenColumnSection`, uno por columna) porque las reglas de hooks no permiten llamarlo dentro del `.map` de `OrderColumns`. Cada `<section>` ahora tiene, además de su `data-testid` existente, `data-droppable-id={column.status}` (instrucción explícita del encargo, para la Task 7).

4. **`dashboard/components/orders/order-card.tsx`**: props opcionales `draggable?: boolean` y `pending?: boolean` (ambas default `false`). `useDraggable({ id: order.id })` se llama siempre (no se puede condicionar un hook), pero sus `attributes`/`listeners` sólo se aplican al `<div role="button">` (el cuerpo clickeable) cuando `draggable` es `true`, nunca a la zona de acciones. El `ref` de `setNodeRef` va en el `<article>` externo (para que toda la tarjeta, acciones incluidas, se transforme/desvanezca durante el arrastre), que también recibe el `style` con el `transform` en vivo. Mientras viaja (`draggable && (pending || isDragging)` — ver Important 1 más abajo), el borde pasa a `border-[color:var(--border-glass-strong)]` y la tarjeta baja a `opacity-50`, reemplazando (no sumando) el borde de demora normal.

## TDD — evidencia

- **Step 1**: `npm.cmd install @dnd-kit/core@^6.3.1` — instalado sin errores (sólo warnings preexistentes de peer deps/engines, no relacionados).
- **Step 2**: escribí `lib/orders/use-order-drag.test.tsx` (9 tests, uno por escenario del brief) y agregué a `order-columns.test.tsx` los dos tests pedidos (marca de viaje + `data-droppable-id`).
- **Step 3 (RED)**: antes de escribir la implementación moví `use-order-drag.ts` a un `.bak` temporal y corrí `npx vitest run lib/orders/use-order-drag.test.tsx components/orders/order-columns.test.tsx`. Resultado: el archivo del hook falló en resolver el import (`Failed to resolve import "./use-order-drag"`), y los dos tests nuevos de `order-columns.test.tsx` fallaron como se esperaba (`pendingMove` todavía no existía / `data-droppable-id` era `null`). Confirmado RED.
- **Steps 4-5**: restauré el hook y escribí `order-columns.tsx`/`order-card.tsx`.
- **Step 6 (GREEN)**: `npx vitest run lib/orders/use-order-drag.test.tsx components/orders` → 7 archivos, 67 tests, todos verdes (y 70 tras la ronda de revisión, ver abajo).
- **Suite completa**: `npx vitest run` → 27 archivos, 228 tests, todos verdes, sin warnings de consola (225 antes de la ronda de revisión; +3 por los tests nuevos de esa ronda).
- **Typecheck**: `npx tsc --noEmit -p .` → sólo queda el error preexistente de `app/layout.tsx` (`Cannot find name 'LayoutProps'`), confirmado con `git stash` que ya existía ANTES de este task — nada mío lo introdujo.
- **Lint**: `npx eslint` sobre los 5 archivos tocados/creados → limpio.

## Archivos modificados/creados

- `dashboard/package.json`, `dashboard/package-lock.json` (modificados)
- `dashboard/lib/orders/use-order-drag.ts` (nuevo)
- `dashboard/lib/orders/use-order-drag.test.tsx` (nuevo)
- `dashboard/components/orders/order-columns.tsx` (modificado)
- `dashboard/components/orders/order-columns.test.tsx` (modificado)
- `dashboard/components/orders/order-card.tsx` (modificado)

Commit: `a4b39f7 feat(dashboard): arrastrar tarjetas entre columnas del tablero` (sólo estos archivos; dejé sin tocar `task-5-report.md`, que ya estaba en el índice de git antes de que yo empezara).

## Confirmación del `data-droppable-id`

Confirmado: cada `<section>` de columna en `order-columns.tsx` lleva `data-droppable-id={column.status}` junto a su `data-testid` existente, y hay un test dedicado (`'cada columna también es una zona de soltado identificada por su estado'`) que lo verifica.

## Self-review contra los 9 escenarios del brief

1. Soltar válido dispara la acción y marca el viaje — cubierto, verde.
2. La marca se borra cuando la acción termina — cubierto, verde.
3. Soltado inválido: no llama al backend, `showError` con el mensaje exacto de `resolveDrop` — cubierto, verde.
4. Pedido con acción en vuelo: segundo `onDragEnd` sobre el mismo pedido mientras el primero sigue sin resolver → 0 llamadas nuevas — cubierto, verde.
5. Pedido que ya no existe en `orders`: no rompe, no llama a nada — cubierto, verde.
6. 1 repartidor disponible: asigna sin preguntar (`assignRider` + `markOnTheWay`), `riderPrompt` sigue `null` — cubierto, verde.
7. 2+ repartidores: abre el diálogo (`riderPrompt === order`), `assignRider` nunca se llama — cubierto, verde.
8. 0 repartidores: `showError('No hay repartidores disponibles.')`, `pendingMove` queda `null` — cubierto, verde.
9. Fallo de auto-asignación (409): `markOnTheWay` nunca se llama, el mensaje del backend queda expuesto, y `['riders']` queda invalidada — cubierto, verde.

Quality/discipline: archivo del hook queda enfocado (un solo hook público, con un helper interno `runMove`); nada de estado optimista fuera de la marca puramente visual `pendingMove`; mismo canal de "en vuelo"/error que ya usan los botones (`useSharedOrderAction`), sin un segundo camino paralelo. Test output pristine en la corrida completa (225/225, sin warnings).

## Ronda de revisión — tres hallazgos Important corregidos

### Important 1 — la tarjeta no se veía "viajando" después de soltar

`travelling` dependía sólo de `isDragging` (se apaga apenas termina el gesto, mucho antes de que la request al backend resuelva). Fix:
- `OrderCardProps` suma `pending?: boolean` (default `false`), **distinto** de `draggable`/`isDragging` — documentado en el propio tipo.
- `travelling` pasó a `draggable && (pending || isDragging)`.
- `OrderColumns`/`KitchenColumnSection` ahora reciben y propagan `pendingMove` hasta `OrderCard`, calculando `pending={pendingMove !== null && pendingMove.orderId === order.id}` por tarjeta.
- Test nuevo en `order-columns.test.tsx`: `'la tarjeta se ve viajando mientras la acción sigue en vuelo, no sólo durante el gesto'` — demuestra que `pendingMove` por sí solo (sin ningún gesto de arrastre iniciado, `isDragging` nunca pudo ser `true`) ya alcanza para el tratamiento visual.

### Important 2 — el `KeyboardSensor` nunca podía disparar

Causa: mi propio `onKeyDown`/`role`/`tabIndex` literales pisaban los `listeners` de dnd-kit (que escuchan Espacio/Enter por defecto). Fix, con una separación clara de qué tecla hace qué:
- `use-order-drag.ts`: el `KeyboardSensor` ahora se configura con `keyboardCodes: { start: [Space], cancel: [Esc], end: [Space, Tab] }` (constante `KEYBOARD_CODES`) — **sin Enter**. Enter deja de ser una tecla de activación/fin de arrastre para dnd-kit.
- `order-card.tsx`: `handleKeyDown` ahora distingue tres casos: Enter → siempre abre el detalle (arrastrable o no, exactamente el comportamiento de antes de esta tarea); Espacio en una tarjeta NO arrastrable → abre el detalle (sin cambios para `order-detail.tsx`/`order-history.tsx`); en una tarjeta arrastrable, cualquier tecla que no sea Enter (Espacio, flechas durante el arrastre, etc.) se delega explícitamente a `listeners.onKeyDown(event)` — el handler que dnd-kit ya armó para esa tarjeta, así el sensor sí puede iniciar/mover/terminar un arrastre de verdad.
- Resultado: Enter es 100% "abrir detalle" en cualquier tarjeta; Espacio es 100% "arrastrar" en una tarjeta arrastrable (y sigue siendo "abrir detalle" donde no hay arrastre). Ningún test automático cubre el gesto de teclado real (fuera de alcance, confirmado por la nota de diseño del brief), pero la delegación en sí queda verificable por lectura de código y no hay ningún `onKeyDown` que se coma el evento sin pasarlo.
- Dejé afuera (según instrucción explícita del pedido de revisión) la localización al español de los textos ARIA que trae dnd-kit por defecto (`aria-roledescription`, etc.) — eso se resuelve vía `accessibility`/`screenReaderInstructions` de `<DndContext>`, que monta la Task 7.

### Important 3 — la tarjeta no seguía al puntero durante el arrastre

Faltaba aplicar el `transform` que devuelve `useDraggable`. Fix:
- Agregué `@dnd-kit/utilities@^3.2.2` como dependencia explícita de `package.json` (antes sólo estaba disponible como dependencia transitiva de `@dnd-kit/core` — evité depender de ese hoisting implícito).
- `order-card.tsx`: `useDraggable` ahora también desestructura `transform`; el `<article>` (el nodo con `setNodeRef`) recibe `style={draggable && transform ? { transform: CSS.Translate.toString(transform) } : undefined}`.
- No agregué `DragOverlay` — explícitamente fuera de esta tarea (lo resuelve la Task 7, que es quien monta el `<DndContext>`).

## Decisión de diseño que queda documentada (ya no es un problema abierto, pero vale dejar el razonamiento)

Ver Important 2 arriba: la separación Enter=abrir / Espacio=arrastrar es la resolución concreta del choque de teclas que originalmente señalé como una limitación conocida. Quedó resuelta dentro de esta misma tarea, sin tocar nada de la Task 7.

## Concerns

- Ninguno bloqueante tras esta ronda. Los tres Important fueron corregidos y verificados con tests (uno nuevo explícito para el Important 1; los otros dos no tienen forma de probarse con un gesto real bajo jsdom, pero la lectura de código y el flujo de teclas quedan documentados arriba).
- Sumé los dos hallazgos Minor sugeridos (no obligatorios): test de `accepted → ready` vía `markReady`, y test de `decideRider` devolviendo `unknown` (sin `['riders']` todavía cacheada) abriendo el diálogo en vez de asignar a ciegas.
