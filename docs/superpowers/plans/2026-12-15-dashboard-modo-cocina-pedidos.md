# Dashboard: modo cocina y pedidos — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La pantalla que define el proyecto: cocina ve el pedido entrar al
instante, con una alerta imposible de ignorar, y lo mueve por sus cuatro
estados con un toque; y el dueño tiene la sección Pedidos con el mismo tablero
embebido, historial filtrable y el detalle completo de cada pedido.

**Architecture:** Sobre las fundaciones del plan anterior (`apiFetch`,
`Session`, shell, `SessionGate`). Una capa de datos nueva: TanStack Query tiene
la cola de cocina en caché y el socket la parchea evento por evento
(`kitchen:order-new`, `kitchen:order-updated`, `order:status`), sin refetch por
evento. Si el socket se cae, la misma query pasa a consultar cada 10s; al
reconectar se recarga entera antes de sacar el banner. Los componentes de
tarjeta, acciones, detalle y asignación de repartidor son los mismos en
`/cocina` (pantalla completa, sin shell) y en `/pedidos` (dentro del shell):
cambia el layout, no el dominio.

**Tech Stack:** Next.js 16.5 (App Router) + TypeScript + Tailwind v4 ·
`@tanstack/react-query` v5 (caché de datos) · `socket.io-client` v4 (cliente de
tiempo real, mismo major que el `socket.io` 4.8 del backend) · Vitest + React
Testing Library + MSW · NestJS 11 + TypeORM (backend, ya existente) para la
Task 1.

**Spec:** `docs/superpowers/specs/2026-12-14-dashboard-design.md`

**Plan previo:** `docs/superpowers/plans/2026-12-14-dashboard-fundaciones.md`
(fundaciones; sus interfaces se consumen tal cual)

## Global Constraints

- **Plata siempre en centavos enteros.** Campos terminan en `Cents`. Se
  formatea solo al mostrar, con `formatMoneyFromCents` de
  `lib/format/money.ts`; nunca aritmética en coma flotante.
- **Backend: SQL crudo parametrizado** (`dataSource.query` / `manager.query`),
  nunca repositorios de TypeORM.
- **Backend: `dataSource.query` de un `UPDATE`/`DELETE` devuelve la tupla
  `[rows, rowCount]`**, a diferencia de `INSERT`/`SELECT`.
- **Backend: los tests solo corren si el archivo termina en `*.e2e-spec.ts`.**
  La suite completa se corre con `--runInBand` (con workers en paralelo hay una
  carrera de aislamiento preexistente entre `stock-consumption.e2e-spec.ts` y
  `finance-report.e2e-spec.ts`, ajena a este plan).
- **El backend es la autoridad de permisos.** La interfaz oculta lo que no
  corresponde, pero esconder un botón no es seguridad: el servidor ya rechaza.
- **Nada de estado optimista.** Una acción se refleja cuando el backend
  responde, nunca antes. Si falla, falla a la vista y se puede reintentar.
  Mentir sobre un cambio de estado es peor que no hacerlo (spec, "Cuando se
  cae la conexión").
- **El mensaje de error del backend se muestra tal cual** cuando viene
  (`ApiError.message`): el backend ya responde en español y con el detalle
  operativo ("El repartidor X no está disponible", "No se puede pasar de
  'ready' a 'accepted'"). Solo se cae al texto por defecto si no hay mensaje.
- **Hora local del local** vía `store_settings.timezone`, nunca la del
  navegador, para fechas de negocio. El día comercial corta a las 06:00.
- **Interfaz en español.** Todo el texto visible, incluidos errores y estados
  vacíos.
- **Tema solo oscuro.** Sin toggle.
- **Tokens de diseño exactos** del design doc (sección "Dirección visual"), ya
  presentes como variables CSS en `dashboard/styles/tokens.css`: no se inventan
  colores ni radios nuevos.
- **El kanban va con tests, sin excepción** (spec, "Qué queda a criterio de
  quien construya"): transiciones de estado, llegada de pedido nuevo, y
  comportamiento al caerse y volver la conexión. Es donde un bug se traduce en
  un pedido perdido.

## Review Focus

1. **Dos personas tocan el mismo botón a la vez** (cocina y caja): el segundo
   recibe 409 `No se puede pasar de "X" a "Y"`. La tarjeta tiene que terminar
   en el estado real del backend, no en uno inventado por la interfaz. Test en
   Task 7.
2. **Evento del socket de un pedido que ya salió del tablero** (`delivered`,
   `rejected`, `cancelled`, `expired`): se saca de la cola en vez de
   reaparecer como tarjeta fantasma. Test en Task 4.
3. **Repartidor que dejó de estar disponible o fue dado de baja** entre que se
   abrió el diálogo y se lo eligió: 409 con el mensaje del backend, la tarjeta
   no se mueve. Test en Task 8.
4. **La cola se recarga entera al reconectar, no por eventos sueltos**: lo que
   pasó mientras el socket estuvo caído aparece de una. Test en Task 4.
5. **Filtro del historial cruzando el corte del día comercial**: "hoy" a las
   02:00 es el día anterior; el backend ya resuelve la ventana, la interfaz no
   debe recalcularla por su cuenta con la hora del navegador. Test en Task 11.

## Huecos del backend y supuestos

Tres cosas aparecieron al escribir este plan que el design doc no había
anotado. Ninguna bloquea el tablero; una se tapa acá.

1. **El pedido no tiene número.** `orders` solo tiene `id` (uuid) y `OrderDto`
   no expone otra cosa. El design doc apoya toda la tarjeta en el número de
   pedido ("es lo que cocina usa para hablar entre sí") y el mockup muestra
   `#1043`. Un uuid no sirve para gritarlo entre el horno y el mostrador.
   **Se tapa en la Task 1** (columna secuencial + exposición en el DTO), misma
   forma que la tanda previa de backend del plan anterior.
2. **`POST /admin/orders/:id/reject` no acepta motivo.** El design doc dice
   "Rechazar y cancelar piden confirmación y motivo", pero el backend solo
   recibe motivo en `cancel` (y ahí es obligatorio). **Decisión:** rechazar
   pide confirmación sin motivo —no se inventa un campo cuyo valor el backend
   descarta—, cancelar pide confirmación y motivo obligatorio. Queda anotado
   como diferencia con el design doc, no como bug.
3. **Ningún endpoint dice qué repartidor tiene asignado un pedido.**
   `OrderDto` borra `riderId` antes de devolverlo. La interfaz muestra el
   repartidor que ella misma acaba de asignar, en la sesión en que lo asignó,
   y nada más; una recarga lo pierde. Igual criterio que el hueco 5 del design
   doc (nombre del cliente): se construye contra lo que hay y se completa
   cuando el backend lo exponga. **No se toca el backend por esto.**

También, resuelto por el design doc y no re-decidido acá: **staff puede pausar
la toma de pedidos**, porque el backend lo permite hoy
(`POST /admin/orders/pause`, `@Roles(ADMIN, STAFF)`) y el design doc dice que
"la interfaz sigue lo que el backend permita".

## Contrato del backend que este plan consume

Todo con `Authorization: Bearer <accessToken>`, prefijo `NEXT_PUBLIC_API_URL`.

| Método y ruta | Devuelve | Roles |
|---|---|---|
| `GET /admin/orders` | `OrderDto[]` (solo activos: `pending_acceptance`, `accepted`, `ready`, `on_the_way`; orden `created_at asc`) | admin, staff |
| `GET /admin/orders/history?status=&from=&to=&limit=&offset=` | `{ orders: OrderDto[]; total: number }`; `status` admite lista separada por comas; `from`/`to` son `YYYY-MM-DD` de día comercial; `limit` default 50, techo 200 | admin, staff |
| `GET /orders/:id` | `OrderDto` | admin y staff sin restricción de propiedad |
| `POST /admin/orders/:id/accept` | `OrderDto` | admin, staff |
| `POST /admin/orders/:id/reject` | `OrderDto` — sin cuerpo | admin, staff |
| `POST /admin/orders/:id/cancel` | `OrderDto` — cuerpo `{ reason: string }` no vacío | **solo admin** |
| `POST /admin/orders/:id/ready` | `OrderDto` | admin, staff |
| `POST /admin/orders/:id/on-the-way` | `OrderDto` | admin, staff |
| `POST /admin/orders/:id/delivered` | `OrderDto` | admin, staff |
| `POST /admin/orders/:id/assign-rider` | `{ ok: true }` — cuerpo `{ riderUserId: string }`; no cambia el estado del pedido | admin, staff |
| `POST /admin/orders/:id/cash-collected` | `{ ok: true }` — no toca `orders.status` | admin, staff |
| `GET /admin/riders` | `RiderDto[]` = `{ userId, name, email, vehicleType, available }[]` | admin, staff |
| `GET /store/status` | `{ open: boolean; acceptingOrders: boolean; minOrderAmountCents: number }` — público | — |
| `POST /admin/orders/pause` · `/resume` | `{ ok: true }` | admin, staff |

**Errores relevantes:** 409 `No se puede pasar de "<estado>" a "<estado>"`
(transición inválida), 400 `El usuario <id> no es un repartidor`, 409
`El repartidor <id> no está disponible`, 409 `El repartidor <id> ya no está
habilitado como personal — fue dado de baja`.

**Socket:** `io(NEXT_PUBLIC_API_URL, { auth: { token } })`. Mensaje
`subscribe:kitchen` con ack para entrar a la sala (solo admin/staff; el
backend rechaza al resto). Eventos recibidos: `kitchen:order-new`
(`OrderDto`, solo al entrar a `pending_acceptance`), `kitchen:order-updated`
(`OrderDto`, cualquier otro cambio relevante), `order:status` (`OrderDto`),
`stock:low`. Un token vencido es rechazado en el handshake.

## Estructura de archivos

```
dashboard/
  lib/orders/
    types.ts              Task 2  OrderDto y familia, espejo del backend
    api.ts                Task 2  un wrapper por endpoint de la tabla de arriba
    queue.ts              Task 4  reducer puro de la cola (aplicar evento)
    use-kitchen-queue.ts  Task 4  hook: query + socket + polling + recarga
    use-order-action.ts   Task 7  hook de acción: pendiente/error/refresco
  lib/realtime/
    socket.ts             Task 3  cliente tipado y su estado de conexión
  lib/audio/
    alert.ts              Task 6  desbloqueo, loop de 10s, estado bloqueado
  components/orders/
    order-card.tsx        Task 5  tarjeta
    order-columns.tsx     Task 5  las cuatro columnas con su contador
    order-status-chip.tsx Task 5  chip de estado (también lo usa el historial)
    order-actions.tsx     Task 7  botones por columna + diálogos
    assign-rider-dialog.tsx Task 8
    order-detail.tsx      Task 9  detalle a pantalla completa
  components/kitchen/
    new-order-alert.tsx   Task 6  pedido de toque, advertencia, pulso
    kitchen-header.tsx    Task 10 estado del local, en vivo, reloj, pausa, salir
    connection-banner.tsx Task 10 "Sin conexión — reintentando"
    stock-alert.tsx       Task 10 aviso visual de stock bajo (nunca sonoro)
  components/providers/
    query-provider.tsx    Task 2  QueryClientProvider de la app
  app/cocina/page.tsx     Task 10 modo cocina, fuera del grupo (shell)
  app/(shell)/pedidos/
    page.tsx              Task 11 kanban embebido + historial
    order-history.tsx     Task 11 tabla con filtros y paginación
backend/
  src/database/migrations/1797000000000-orders-order-number.ts  Task 1
  src/modules/orders/entities/order.entity.ts                   Task 1
  src/modules/orders/orders.service.ts                          Task 1
  test/orders-order-number.e2e-spec.ts                          Task 1
```

---

### Task 1: Número de pedido (backend)

**Files:**
- Create: `backend/src/database/migrations/1797000000000-orders-order-number.ts`
- Modify: `backend/src/modules/orders/entities/order.entity.ts`
- Modify: `backend/src/modules/orders/orders.service.ts` (interfaz `OrderDto` y
  el `select` de `loadOrderDto`/`loadOrderDtoList`)
- Test: `backend/test/orders-order-number.e2e-spec.ts`

**Interfaces:**
- Produces: `OrderDto.orderNumber: number` — entero positivo, creciente, único,
  presente en todo `OrderDto` que devuelva la API (kanban, historial, detalle,
  y los eventos del socket, que serializan el mismo DTO).

- [ ] **Step 1: Escribir el test que falla**

En `backend/test/orders-order-number.e2e-spec.ts`, con el mismo arranque de
app y helpers de los demás e2e del módulo de pedidos:

```ts
it('asigna un número correlativo y creciente a cada pedido', async () => {
  const primero = await crearPedido();
  const segundo = await crearPedido();
  expect(Number.isInteger(primero.orderNumber)).toBe(true);
  expect(primero.orderNumber).toBeGreaterThan(0);
  expect(segundo.orderNumber).toBe(primero.orderNumber + 1);
});

it('devuelve el mismo número al leer el pedido', async () => {
  const creado = await crearPedido();
  const leido = await getOrder(creado.id);
  expect(leido.orderNumber).toBe(creado.orderNumber);
});

it('expone el número en la cola de cocina', async () => {
  const creado = await crearPedido();
  const cola = await getKitchenQueue();
  expect(cola.find((o) => o.id === creado.id)?.orderNumber).toBe(creado.orderNumber);
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd backend && npx jest test/orders-order-number.e2e-spec.ts --runInBand`
Expected: FAIL — `orderNumber` es `undefined`.

- [ ] **Step 3: Migración `OrdersOrderNumber1797000000000`**

Agrega `orders.order_number` como `integer` no nulo, único, respaldado por una
secuencia propia (`create sequence orders_order_number_seq`), con
`default nextval(...)`. Backfill de las filas existentes numerándolas por
`created_at asc` y después `setval` de la secuencia al máximo asignado, para
que el próximo pedido siga la serie. Sin reinicio diario: la serie es monótona
y eso alcanza para lo que la cocina necesita. `down()` borra columna y
secuencia.

- [ ] **Step 4: Columna en la entidad y campo en el DTO**

En `Order`: `@Column({ name: 'order_number', type: 'int' }) orderNumber: number;`.
En `OrderDto`: `orderNumber: number;`, y sumar `order_number` a los `select`
que arman el DTO, mapeado en el mismo lugar donde hoy se mapea `createdAt`.

- [ ] **Step 5: Correr la migración y los tests**

Run: `cd backend && npx typeorm-ts-node-commonjs migration:run -d src/database/data-source.ts && npx jest test/orders-order-number.e2e-spec.ts --runInBand`
Expected: PASS (3/3).

- [ ] **Step 6: Correr la suite completa del backend**

Run: `cd backend && npx jest --runInBand`
Expected: todas las suites verdes (el DTO cambió: cualquier aserción exacta de
forma del DTO en otros e2e tiene que seguir pasando).

- [ ] **Step 7: Commit**

```bash
git add backend/src/database/migrations backend/src/modules/orders backend/test/orders-order-number.e2e-spec.ts
git commit -m "feat(orders): número de pedido correlativo expuesto en el DTO"
```

---

### Task 2: Tipos del dominio y cliente de pedidos

**Files:**
- Create: `dashboard/lib/orders/types.ts`
- Create: `dashboard/lib/orders/api.ts`
- Create: `dashboard/components/providers/query-provider.tsx`
- Modify: `dashboard/app/layout.tsx` (envolver con el provider)
- Modify: `dashboard/package.json` (`@tanstack/react-query`)
- Test: `dashboard/lib/orders/api.test.ts`

**Interfaces:**
- Consumes: `apiFetch<T>(path, { token })` y las clases de error de
  `lib/api/client.ts` / `lib/api/errors.ts`.
- Produces: los tipos `OrderStatus`, `PaymentMethod`, `PaymentStatus`,
  `OrderDto`, `PricedItem`, `PricedHalf`, `PricedModifier`,
  `AppliedDiscountDto`, `OrderHistoryPage`, `RiderDto`, `StoreStatus`; y las
  funciones de `api.ts`, todas con firma `(token: string, ...) => Promise<...>`:
  `fetchKitchenQueue`, `fetchOrderHistory(token, filter)`, `fetchOrder(token, id)`,
  `acceptOrder`, `rejectOrder`, `markReady`, `markOnTheWay`, `markDelivered`,
  `cancelOrder(token, id, reason)`, `assignRider(token, id, riderUserId)`,
  `markCashCollected`, `fetchRiders`, `fetchStoreStatus`, `pauseOrders`,
  `resumeOrders`. Las que el backend responde con `{ ok: true }` devuelven
  `Promise<void>`.

- [ ] **Step 1: Instalar la librería de caché**

Run: `cd dashboard && npm install @tanstack/react-query@^5`

- [ ] **Step 2: Escribir los tests que fallan**

En `dashboard/lib/orders/api.test.ts`, con MSW (`server.use(http.get(...))`,
mismo estilo que `lib/api/client.test.ts`):

```ts
it('pide la cola de cocina con el token', async () => { /* assert Authorization: Bearer t0k3n, devuelve el array */ });
it('arma el query string del historial solo con los filtros presentes', async () => {
  // fetchOrderHistory(token, { statuses: ['delivered','rejected'], from: '2026-12-01', limit: 20, offset: 40 })
  // => /admin/orders/history?status=delivered%2Crejected&from=2026-12-01&limit=20&offset=40  (sin `to`)
});
it('manda el motivo al cancelar', async () => { /* body === { reason: 'sin stock' } */ });
it('propaga el mensaje del backend en un 409 de transición', async () => {
  await expect(markReady(token, id)).rejects.toMatchObject({ status: 409, message: 'No se puede pasar de "ready" a "ready"' });
});
it('devuelve void en las acciones que responden { ok: true }', async () => { /* assignRider resuelve a undefined */ });
```

- [ ] **Step 3: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/orders/api.test.ts`
Expected: FAIL — los módulos no existen.

- [ ] **Step 4: Escribir `types.ts`**

Espejo exacto de los tipos del backend (tabla "Contrato del backend" y
`OrderDto` con el `orderNumber` de la Task 1). `OrderStatus` como unión de
literales en snake_case (`'pending_acceptance' | 'accepted' | ...`), no enum.
Exportar además `KITCHEN_COLUMNS`: las cuatro columnas del tablero en orden,
cada una `{ status: OrderStatus; label: string }` con las etiquetas exactas del
mockup: `NUEVOS`, `EN COCINA`, `LISTOS`, `EN CAMINO`.

- [ ] **Step 5: Escribir `api.ts`**

Un wrapper por fila de la tabla, cada uno delegando en `apiFetch` con el path y
el método de esa fila. El query string del historial se arma con
`URLSearchParams`, omitiendo las claves ausentes; `statuses` se une con comas.

- [ ] **Step 6: Escribir `query-provider.tsx` y enchufarlo**

`'use client'`, crea el `QueryClient` una sola vez (`useState(() => new QueryClient(...))`,
nunca en el cuerpo del render) con `retry: false` y `refetchOnWindowFocus: false`
—el refresco lo maneja el hook de la Task 4, que sabe del socket—, y lo monta en
`app/layout.tsx` por dentro de `<body>`.

- [ ] **Step 7: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS, sin romper los 38 tests que ya existen.

- [ ] **Step 8: Commit**

```bash
git add dashboard/lib/orders dashboard/components/providers dashboard/app/layout.tsx dashboard/package.json dashboard/package-lock.json
git commit -m "feat(dashboard): tipos y cliente de la API de pedidos"
```

---

### Task 3: Cliente de socket

**Files:**
- Create: `dashboard/lib/realtime/socket.ts`
- Modify: `dashboard/package.json` (`socket.io-client`)
- Test: `dashboard/lib/realtime/socket.test.ts`

**Interfaces:**
- Produces:
  - `type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'rejected'`
  - `interface StockLowEvent { ingredientId: string; name: string; stockQuantity: string; minStock: string }`
    — forma exacta de `StockAlertPayload` en
    `backend/src/modules/realtime/orders.gateway.ts`. **Las cantidades viajan
    como `string`**, no como número: son columnas `numeric(10,3)` y el driver
    `pg` siempre las devuelve así. Se muestran tal cual; si hace falta
    compararlas, `Number(...)` explícito.
  - `interface KitchenSocketHandlers { onOrderNew(o: OrderDto): void; onOrderUpdated(o: OrderDto): void; onStatus(o: OrderDto): void; onStockLow(e: StockLowEvent): void; onConnectionChange(s: ConnectionState): void; }`
  - `connectKitchenSocket(token: string, handlers: KitchenSocketHandlers): () => void`
    — conecta, se suscribe a la sala `kitchen` y devuelve la función para
    desconectar. `rejected` es el estado cuando el handshake es rechazado
    (token vencido o sin permiso), distinto de `disconnected` (red caída):
    el primero obliga a re-loguear, el segundo se reintenta.

- [ ] **Step 1: Instalar el cliente**

Run: `cd dashboard && npm install socket.io-client@^4`

- [ ] **Step 2: Escribir los tests que fallan**

En `lib/realtime/socket.test.ts`, con `vi.mock('socket.io-client')` devolviendo
un socket falso con `on`, `emit`, `disconnect` espiados:

```ts
it('conecta mandando el token en auth', () => { /* io llamado con { auth: { token } } */ });
it('se suscribe a la sala de cocina al conectar', () => { /* emit('subscribe:kitchen', expect.any(Function)) tras disparar 'connect' */ });
it('mapea cada evento del backend a su handler', () => { /* kitchen:order-new, kitchen:order-updated, order:status, stock:low */ });
it('reporta rejected cuando el handshake falla por auth', () => { /* connect_error con message de auth => onConnectionChange('rejected') */ });
it('reporta disconnected cuando se corta la conexión', () => { /* 'disconnect' => onConnectionChange('disconnected') */ });
it('desconecta y deja de notificar al limpiar', () => { /* la función devuelta llama disconnect() */ });
```

- [ ] **Step 3: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/realtime/socket.test.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 4: Implementar `connectKitchenSocket`**

`io(baseUrl, { auth: { token }, transports: ['websocket'] })`. En `connect`
emite `subscribe:kitchen` y, con el ack, pasa a `'connected'`; si el ack
rechaza, `'rejected'`. `connect_error` se clasifica: mensaje de autenticación
→ `'rejected'` (y no se reintenta), cualquier otro → `'disconnected'`.

- [ ] **Step 5: Correr los tests**

Run: `cd dashboard && npx vitest run lib/realtime/socket.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib/realtime dashboard/package.json dashboard/package-lock.json
git commit -m "feat(dashboard): cliente de socket para la cola de cocina"
```

---

### Task 4: La cola de cocina en vivo

El corazón del plan: lo que hace que un pedido no se pierda.

**Files:**
- Create: `dashboard/lib/orders/queue.ts`
- Create: `dashboard/lib/orders/use-kitchen-queue.ts`
- Test: `dashboard/lib/orders/queue.test.ts`
- Test: `dashboard/lib/orders/use-kitchen-queue.test.tsx`

**Interfaces:**
- Consumes: `fetchKitchenQueue` (Task 2), `connectKitchenSocket`,
  `ConnectionState` y `StockLowEvent` (Task 3).
- Produces:
  - `applyOrderEvent(queue: OrderDto[], order: OrderDto): OrderDto[]` — puro:
    reemplaza por `id` si está, lo agrega al final si es activo y no está, y lo
    **saca** si su estado ya no es de cocina. Mantiene el orden por
    `createdAt asc`.
  - `useKitchenQueue(token: string): { orders: OrderDto[]; connection: ConnectionState; isLoading: boolean; error: Error | null; lastNewOrderId: string | null; stockAlerts: StockLowEvent[]; dismissStockAlerts(): void }`
    — `lastNewOrderId` es lo que consume la alerta de la Task 6;
    `stockAlerts` acumula los `stock:low` del turno para el aviso visual de la
    Task 10 (este hook es el único que tiene el socket abierto). Sin `reload`:
    nada lo consume (la reconexión ya dispara su propio refetch único, y no
    hay botón de "reintentar" manual en el diseño) y un método sin test propio
    es superficie muerta.
  - `KITCHEN_QUEUE_KEY = ['kitchen-queue'] as const` (clave de React Query).

- [ ] **Step 1: Escribir los tests del reducer puro**

En `queue.test.ts`:

```ts
it('reemplaza el pedido existente conservando la posición', () => { /* ... */ });
it('agrega un pedido nuevo al final', () => { /* ... */ });
it('saca del tablero un pedido que pasó a un estado terminal', () => {
  // Review Focus 2: delivered / rejected / cancelled / expired
  expect(applyOrderEvent([a, b], { ...b, status: 'delivered' })).toEqual([a]);
});
it('ignora un evento terminal de un pedido que no estaba en la cola', () => { /* no agrega nada */ });
```

- [ ] **Step 2: Escribir los tests del hook**

En `use-kitchen-queue.test.tsx`, con MSW para `GET /admin/orders`,
`vi.mock('../realtime/socket')` para capturar los handlers, timers falsos, y un
`QueryClientProvider` propio del test:

```ts
it('carga la cola inicial', async () => { /* ... */ });
it('parchea la caché con kitchen:order-updated sin volver a pedir la cola', async () => { /* el handler de MSW se llamó una sola vez */ });
it('expone el id del último pedido nuevo', async () => { /* onOrderNew => lastNewOrderId */ });
it('consulta cada 10 segundos mientras está desconectado', async () => {
  // onConnectionChange('disconnected'); avanzar 10s dos veces => dos requests más
});
it('recarga la cola entera al reconectar', async () => {
  // Review Focus 4: onConnectionChange('connected') => un refetch, y la cola
  // queda igual a la respuesta nueva (no a la vieja parcheada)
});
it('deja de consultar cuando vuelve la conexión', async () => { /* avanzar 30s: sin requests nuevos */ });
```

- [ ] **Step 3: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/orders/queue.test.ts lib/orders/use-kitchen-queue.test.tsx`
Expected: FAIL — los módulos no existen.

- [ ] **Step 4: Implementar `applyOrderEvent`**

Puro, sin dependencias. Los estados de cocina son los cuatro de
`KITCHEN_COLUMNS`; cualquier otro saca el pedido de la lista.

- [ ] **Step 5: Implementar `useKitchenQueue`**

`useQuery({ queryKey: KITCHEN_QUEUE_KEY, queryFn: () => fetchKitchenQueue(token) })`
con `refetchInterval` en `10_000` solo mientras `connection === 'disconnected'`.
Los eventos del socket parchean con
`queryClient.setQueryData(KITCHEN_QUEUE_KEY, (prev) => applyOrderEvent(prev ?? [], order))`
— nunca un `invalidateQueries` por evento. Al pasar a `'connected'` desde
cualquier otro estado, un `refetch()` único. El `connectKitchenSocket` vive en
un `useEffect` con `[token]` y se limpia con la función que devuelve.

- [ ] **Step 6: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add dashboard/lib/orders/queue.ts dashboard/lib/orders/use-kitchen-queue.ts dashboard/lib/orders/queue.test.ts dashboard/lib/orders/use-kitchen-queue.test.tsx
git commit -m "feat(dashboard): cola de cocina en vivo con reconexión y respaldo por polling"
```

---

### Task 5: Tarjeta de pedido y columnas

**Files:**
- Create: `dashboard/components/orders/order-card.tsx`
- Create: `dashboard/components/orders/order-columns.tsx`
- Create: `dashboard/components/orders/order-status-chip.tsx`
- Test: `dashboard/components/orders/order-card.test.tsx`
- Test: `dashboard/components/orders/order-columns.test.tsx`

**Interfaces:**
- Consumes: `OrderDto`, `KITCHEN_COLUMNS` (Task 2),
  `formatMoneyFromCents` (`lib/format/money.ts`),
  `formatRelativeMinutes` (`lib/format/time.ts`).
- Produces:
  - `<OrderCard order={OrderDto} now={Date} showAddress={boolean} onOpen={(id: string) => void} actions={ReactNode} />`
  - `<OrderColumns orders={OrderDto[]} now={Date} renderActions={(o: OrderDto) => ReactNode} onOpen={(id) => void} pulsingColumn={OrderStatus | null} />`
  - `<OrderStatusChip status={OrderStatus} />` — etiqueta en español por
    estado, con color de token y texto, nunca color solo.
  - `delayLevel(order: OrderDto, now: Date): 'ok' | 'warn' | 'late'` exportada
    de `order-card.tsx`: `warn` al pasar `etaMaxMinutes` desde `createdAt`,
    `late` al doblarlo.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// order-card.test.tsx
it('muestra número, antigüedad, cantidad de ítems, pago y total', () => {
  // '#1043', 'hace 8 min', '2 ítems', 'Efectivo', '$ 18.400'
});
it('muestra la dirección solo cuando se le pide', () => { /* showAddress */ });
it('marca la demora al pasar el ETA máximo y el doble', () => {
  expect(delayLevel(pedido(30 /* min */, { etaMaxMinutes: 25 }), ahora)).toBe('warn');
  expect(delayLevel(pedido(60, { etaMaxMinutes: 25 }), ahora)).toBe('late');
});
it('dice "Pagado" cuando el pago está aprobado y el método cuando no', () => { /* ... */ });
it('abre el detalle al tocar la tarjeta', () => { /* onOpen con el id */ });

// order-columns.test.tsx
it('reparte los pedidos en las cuatro columnas con su contador', () => { /* 'NUEVOS 2' ... */ });
it('muestra la dirección solo en LISTOS y EN CAMINO', () => {
  // el mockup del spec la pone en las dos últimas columnas: quien decide el
  // `showAddress` de cada tarjeta es esta componente, no la pantalla
});
it('muestra el vacío de cada columna sin pedidos', () => { /* ... */ });
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/orders`
Expected: FAIL.

- [ ] **Step 3: Implementar los tres componentes**

Presentacionales puros: ningún fetch, ningún timer propio — `now` llega por
prop para que el contador vivo lo maneje la pantalla y los tests sean
deterministas. Estilos con las variables de `styles/tokens.css`; la demora usa
el token de aviso y el de error, más texto ("demorado", "muy demorado").

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/orders
git commit -m "feat(dashboard): tarjeta de pedido y columnas del tablero"
```

---

### Task 6: La alerta de pedido nuevo

**Files:**
- Create: `dashboard/lib/audio/alert.ts`
- Create: `dashboard/components/kitchen/new-order-alert.tsx`
- Create: `dashboard/public/alerta-pedido.wav` (tono corto generado, ~1s)
- Test: `dashboard/lib/audio/alert.test.ts`
- Test: `dashboard/components/kitchen/new-order-alert.test.tsx`

**Interfaces:**
- Produces:
  - `createAlertPlayer(src: string): { unlock(): Promise<boolean>; start(): void; stop(): void; isBlocked(): boolean }`
    — `unlock()` se llama desde el gesto del usuario y devuelve si el audio
    quedó habilitado; `start()` arranca el loop cada 10s; `stop()` lo corta.
  - `<NewOrderAlert pendingCount={number} acknowledged={boolean} onAcknowledge={() => void} />`
    — pide el toque inicial, muestra la advertencia persistente si el audio
    quedó bloqueado, y maneja el loop.
  - `ALERT_INTERVAL_MS = 10_000`

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// alert.test.ts (con un HTMLAudioElement falso: play() resoluble o rechazable)
it('habilita el audio cuando play() resuelve', async () => { /* unlock() === true, isBlocked() === false */ });
it('queda bloqueado cuando play() rechaza (autoplay)', async () => { /* unlock() === false, isBlocked() === true */ });
it('repite el sonido cada 10 segundos hasta que se lo corta', () => { /* 3 play() en 30s; stop() y no suena más */ });

// new-order-alert.test.tsx
it('pide un toque para activar el sonido antes de sonar', () => { /* 'Tocá para activar el sonido' */ });
it('suena mientras haya pedidos sin acusar', async () => { /* start() llamado */ });
it('deja de sonar al acusar', async () => { /* onAcknowledge => stop() */ });
it('muestra una advertencia persistente si el audio está bloqueado', async () => {
  // 'El sonido está bloqueado' sigue en pantalla, no es un toast que se va
});
it('no suena si no hay pedidos sin acusar', () => { /* ... */ });
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/audio components/kitchen`
Expected: FAIL.

- [ ] **Step 3: Generar el sonido**

Un `.wav` corto y seco generado por script (seno de dos tonos, ~1s, mono,
44.1kHz) en `dashboard/public/alerta-pedido.wav`. Sin dependencias nuevas y sin
descargar nada de internet.

- [ ] **Step 4: Implementar `createAlertPlayer` y `NewOrderAlert`**

El loop es un `setInterval` de `ALERT_INTERVAL_MS`, y además suena una vez al
arrancar (el primer pedido no espera 10s). La columna que pulsa la decide la
pantalla (Task 10) con `pulsingColumn` de la Task 5; este componente solo
maneja sonido, pedido de toque y advertencia.

- [ ] **Step 5: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib/audio dashboard/components/kitchen dashboard/public/alerta-pedido.wav
git commit -m "feat(dashboard): alerta sonora persistente de pedido nuevo"
```

---

### Task 7: Acciones de pedido

**Files:**
- Create: `dashboard/lib/orders/use-order-action.ts`
- Create: `dashboard/components/orders/order-actions.tsx`
- Test: `dashboard/lib/orders/use-order-action.test.tsx`
- Test: `dashboard/components/orders/order-actions.test.tsx`

**Interfaces:**
- Consumes: las funciones de acción de `api.ts` (Task 2),
  `KITCHEN_QUEUE_KEY` y `applyOrderEvent` (Task 4), `Role` (`lib/auth/session.ts`).
- Produces:
  - `useOrderAction(token: string): { run(fn: () => Promise<OrderDto | void>, orderId: string): Promise<void>; pendingOrderId: string | null; error: Error | null; dismissError(): void }`
    — mientras hay una acción en vuelo para un pedido, sus botones quedan
    deshabilitados; cuando termina, parchea la caché con el `OrderDto` que
    devolvió el backend (o refetchea si devolvió `void`).
  - `<OrderActions order={OrderDto} role={Role} token={string} onAssignRider?={(order: OrderDto) => void} />` — los
    botones de la columna que corresponde al estado del pedido.
    `onAssignRider` es opcional y aditivo (ruling del controller tras la
    Task 7: sin algún gancho así, el botón "Asignar repartidor" de la
    columna `ready` quedaría muerto hasta la Task 10, y no hay forma más
    simple dentro de un `OrderActions` por tarjeta de avisarle al padre
    "este pedido quiere asignar repartidor"); la Task 10 lo pasa para
    abrir el `AssignRiderDialog` de la Task 8 con el pedido clickeado.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// use-order-action.test.tsx
it('parchea la caché con el pedido que devolvió el backend', async () => { /* ... */ });
it('deshabilita la acción mientras está en vuelo', async () => { /* pendingOrderId */ });
it('ante un 409 muestra el mensaje del backend y refresca el pedido', async () => {
  // Review Focus 1: markReady devuelve 409 'No se puede pasar de "ready" a "ready"';
  // el mensaje queda visible y la cola se refetchea (el estado real gana)
});

// order-actions.test.tsx
it('ofrece aceptar y rechazar en pending_acceptance', () => { /* ... */ });
it('ofrece "Listo" en accepted, asignar en ready, entregado y cobré en on_the_way', () => { /* ... */ });
it('pide confirmación antes de rechazar, sin pedir motivo', () => { /* ... */ });
it('exige un motivo no vacío para cancelar', () => { /* el botón de confirmar queda deshabilitado con el campo vacío */ });
it('no ofrece cancelar a staff', () => { /* role='staff' => sin botón de cancelar */ });
it('muestra el error del backend sin tapar la tarjeta', async () => { /* ... */ });
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/orders/use-order-action.test.tsx components/orders/order-actions.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementar el hook**

Sin estado optimista: la caché se toca recién con la respuesta. Ante error, si
es un 409 se refetchea la cola (el backend tiene la verdad) y se expone el
mensaje; cualquier otro error solo se expone.

- [ ] **Step 4: Implementar `OrderActions`**

Un mapa de estado → botones, con las etiquetas exactas del mockup
("Aceptar", "Rechazar", "Listo", "Asignar repartidor", "Entregado",
"Cobré el efectivo"). "Cobré el efectivo" solo si
`paymentMethod === 'cash'`. "Cancelar" solo con `role === 'admin'` y pide
motivo obligatorio; "Rechazar" pide confirmación sola. Botones grandes, sin
ambigüedad, acción destructiva en el token de error.

- [ ] **Step 5: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib/orders/use-order-action.ts dashboard/lib/orders/use-order-action.test.tsx dashboard/components/orders/order-actions.tsx dashboard/components/orders/order-actions.test.tsx
git commit -m "feat(dashboard): acciones de pedido con confirmación y reconciliación ante 409"
```

---

### Task 8: Asignar repartidor

**Files:**
- Create: `dashboard/components/orders/assign-rider-dialog.tsx`
- Test: `dashboard/components/orders/assign-rider-dialog.test.tsx`

**Interfaces:**
- Consumes: `fetchRiders`, `assignRider`, `markOnTheWay` (Task 2),
  `useOrderAction` (Task 7).
- Produces: `<AssignRiderDialog order={OrderDto} token={string} open={boolean} onClose={() => void} />`.

**Nota de diseño:** `assign-rider` no cambia el estado del pedido. Para que la
tarjeta pase de LISTOS a EN CAMINO —que es lo que el mockup promete con una
sola acción por columna— el diálogo llama `assignRider` y, si sale bien,
`markOnTheWay` a continuación. Si la asignación anda y la transición falla, el
pedido queda en LISTOS con el repartidor ya asignado y el error a la vista:
reintentar con el mismo repartidor es inofensivo (`assign-rider` es
idempotente, hace `on conflict do update`).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('lista los repartidores disponibles', async () => { /* ... */ });
it('muestra los no disponibles y no los deja elegir', async () => { /* available: false => deshabilitado, con 'no disponible' */ });
it('asigna y manda en camino en ese orden', async () => { /* assign-rider y después on-the-way */ });
it('muestra el mensaje del backend si el repartidor dejó de estar disponible', async () => {
  // Review Focus 3: 409 'El repartidor X no está disponible'; el diálogo queda
  // abierto con el mensaje y no se llama on-the-way
});
it('muestra el mensaje del backend si el repartidor fue dado de baja', async () => { /* 409 'ya no está habilitado...' */ });
it('avisa cuando no hay ningún repartidor cargado', async () => { /* vacío explicativo, no una lista vacía muda */ });
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/orders/assign-rider-dialog.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementar el diálogo**

Lista con `useQuery(['riders'])`. Al confirmar, `assignRider` y luego
`markOnTheWay`; cierra solo si los dos salieron bien.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/orders/assign-rider-dialog.tsx dashboard/components/orders/assign-rider-dialog.test.tsx
git commit -m "feat(dashboard): asignación de repartidor desde el tablero"
```

---

### Task 9: Detalle de pedido

**Files:**
- Create: `dashboard/components/orders/order-detail.tsx`
- Test: `dashboard/components/orders/order-detail.test.tsx`

**Interfaces:**
- Consumes: `fetchOrder` (Task 2), `OrderStatusChip` (Task 5),
  `formatMoneyFromCents`.
- Produces: `<OrderDetail orderId={string} token={string} onClose={() => void} actions={ReactNode} />`
  — a pantalla completa sobre lo que haya detrás.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra cada ítem con su tamaño y masa', async () => { /* 'Grande · Masa a la piedra' */ });
it('muestra las mitades con el nombre de cada producto', async () => { /* 'Mitad: Muzzarella / Napolitana' */ });
it('muestra los ingredientes quitados y los extras', async () => { /* 'Sin cebolla', 'Extra: Jamón' */ });
it('muestra dirección y referencia', async () => { /* formattedAddress y referenceNote */ });
it('muestra los descuentos aplicados y el total', async () => { /* labelSnapshot y amountCents */ });
it('muestra un estado de carga y después el detalle', async () => { /* ... */ });
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/orders/order-detail.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementar el detalle**

Recorre `items` → `halves` → `modifiers`, agrupando `kind: 'remove'` como
"Sin X" y `kind: 'add'` como "Extra: X". Sin notas por ítem: el backend no
tiene ese campo (ver "Huecos y supuestos"), la única nota es
`address.referenceNote`.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/orders/order-detail.tsx dashboard/components/orders/order-detail.test.tsx
git commit -m "feat(dashboard): detalle de pedido a pantalla completa"
```

---

### Task 10: Modo cocina (`/cocina`)

**Files:**
- Create: `dashboard/app/cocina/page.tsx`
- Create: `dashboard/components/kitchen/kitchen-header.tsx`
- Create: `dashboard/components/kitchen/connection-banner.tsx`
- Create: `dashboard/components/kitchen/stock-alert.tsx`
- Test: `dashboard/app/cocina/cocina.test.tsx`
- Test: `dashboard/components/kitchen/kitchen-header.test.tsx`

**Interfaces:**
- Consumes: todo lo anterior — `useKitchenQueue` (4), `OrderColumns` (5),
  `NewOrderAlert` (6), `OrderActions` (7), `AssignRiderDialog` (8),
  `OrderDetail` (9), `fetchStoreStatus`/`pauseOrders`/`resumeOrders` (2),
  `loadSession`/`clearSession` (`lib/auth/session.ts`).
- Produces: la ruta `/cocina`, fuera del grupo `(shell)` —sin sidebar ni barra
  superior—, con su propio bloqueo de sesión.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// kitchen-header.test.tsx
it('muestra abierto y aceptando pedidos', async () => { /* 'Abierto · Aceptando pedidos' */ });
it('distingue cerrado por horario de pausado a mano', async () => { /* open:false vs acceptingOrders:false */ });
it('pausa y reanuda la toma de pedidos', async () => { /* POST pause/resume y el estado se refresca */ });
it('muestra el reloj y el indicador en vivo según la conexión', () => { /* '● En vivo' vs 'Sin conexión' */ });

// cocina.test.tsx
it('renderiza las cuatro columnas con la cola', async () => { /* ... */ });
it('muestra el banner mientras está desconectado y lo saca al reconectar', async () => {
  // 'Sin conexión — reintentando'
});
it('bloquea la pantalla entera cuando la sesión vence', async () => { /* 'Sesión vencida' */ });
it('ante un rechazo del socket, reconcilia contra /auth/me antes de bloquear', async () => {
  // connection === 'rejected' dispara un GET /auth/me; si responde 200 (el
  // usuario sigue siendo válido) NO bloquea — fue un disconnect(true) del
  // backend por otra causa (ver Task 3, hallazgo del reviewer: un hiccup de
  // base de datos en `resolveRole` también dispara `disconnect(true)`, y el
  // socket no puede distinguirlo de una revocación real)
});
it('bloquea cuando /auth/me confirma el rechazo', async () => {
  // connection === 'rejected' + GET /auth/me responde 401/403 => mismo
  // bloqueo que 'Sesión vencida'
});
it('avisa 30 minutos antes de que venza el token sin tapar el tablero', async () => { /* aviso + columnas visibles */ });
it('muestra el stock bajo como aviso visual y sin sonido', async () => {
  // spec, "La alerta de pedido nuevo": stock:low es importante pero no urgente.
  // Llega el evento => el aviso nombra el ingrediente y el player NO suena.
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run app/cocina components/kitchen/kitchen-header.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementar el encabezado, el banner y el aviso de stock**

`stock-alert.tsx` acumula los `stock:low` que llegaron en el turno y los lista
en una franja con el token de aviso; se descarta a mano y **nunca** toca el
player de audio. `connection-banner.tsx` es la franja persistente de
"Sin conexión — reintentando".
`kitchen-header.tsx`: `useQuery(['store-status'])`, el botón de pausa/reanudar
(habilitado para admin y staff, ver "Huecos y supuestos"), reloj que se
actualiza por segundo, punto verde "En vivo" cuando `connection === 'connected'`,
y "Salir" que hace `clearSession()` y manda a `/login`.

- [ ] **Step 4: Implementar `/cocina`**

Tiene su propio bloqueo de sesión en vez del `SessionGate` del shell: mismo
criterio —`expired` tapa todo con "Sesión vencida — volvé a entrar"—, pero
`connection === 'rejected'` **no bloquea directo**: dispara un `GET /auth/me`
con el token actual (mismo endpoint que ya usa `SessionGate` para distinguir
revocación de un 403 cualquiera) y recién si esa llamada responde 401/403
entra al mismo bloqueo. Si responde 200, el rechazo del socket era por otra
causa —el reviewer de la Task 3 encontró que uno de los cinco
`disconnect(true)` del backend (`handleConnection`, catch de `resolveRole`)
también dispara ante un error transitorio de base de datos al revalidar el
rol, indistinguible en el cliente de una revocación real— y la pantalla sigue
viva mientras el socket reintenta la conexión, tratándolo como `'disconnected'`
en la práctica. El aviso de los 30 minutos
previos es una franja, no un modal. El `now` que consumen las tarjetas sale de
un único `setInterval` de esta página (cada 30s alcanza: el contador se muestra
en minutos). `pulsingColumn` es `'pending_acceptance'` mientras haya pedidos
nuevos sin acusar.

- [ ] **Step 5: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS.

- [ ] **Step 6: Verificar que compila y que la ruta existe**

Run: `cd dashboard && npx next build`
Expected: build exitoso, `/cocina` entre las rutas.

- [ ] **Step 7: Commit**

```bash
git add dashboard/app/cocina dashboard/components/kitchen
git commit -m "feat(dashboard): modo cocina a pantalla completa"
```

---

### Task 11: Sección Pedidos (`/pedidos`)

**Files:**
- Create: `dashboard/app/(shell)/pedidos/page.tsx`
- Create: `dashboard/app/(shell)/pedidos/order-history.tsx`
- Test: `dashboard/app/(shell)/pedidos/pedidos.test.tsx`
- Test: `dashboard/app/(shell)/pedidos/order-history.test.tsx`

**Interfaces:**
- Consumes: `useKitchenQueue` (4), `OrderColumns` (5), `OrderActions` (7),
  `AssignRiderDialog` (8), `OrderDetail` (9), `fetchOrderHistory` (2),
  `OrderStatusChip` (5). `AssignRiderDialog` faltaba en esta lista (hueco de
  redacción del plan, corregido durante la ejecución de la Task 11): la
  sección Architecture (línea 16-18) ya decía que la asignación de
  repartidor es el mismo componente en `/cocina` y en `/pedidos` — "cambia
  el layout, no el dominio".
- Produces: la ruta `/pedidos` dentro del shell, con dos pestañas: "Tablero"
  (el mismo kanban, sin la alerta sonora: esto se usa sentado) e "Historial".

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// order-history.test.tsx
it('lista los pedidos con su estado, fecha y total', async () => { /* ... */ });
it('filtra por estado con los chips', async () => { /* status=delivered en el request */ });
it('manda las fechas como días comerciales sin recalcularlas', async () => {
  // Review Focus 5: elegir 2026-12-14 manda from=2026-12-14&to=2026-12-14,
  // no un ISO con hora ni un rango corrido por el huso del navegador
});
it('pagina con limit y offset', async () => { /* 'Siguiente' => offset=50 */ });
it('muestra un vacío explicativo cuando no hay resultados', async () => { /* ... */ });
it('abre el detalle desde una fila', async () => { /* ... */ });

// pedidos.test.tsx
it('arranca en el tablero y cambia a historial', async () => { /* ... */ });
it('no hace sonar la alerta en el tablero embebido', async () => { /* el player no se usa */ });
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run "app/(shell)/pedidos"`
Expected: FAIL.

- [ ] **Step 3: Implementar el historial**

Tabla con chips de filtro por estado, dos campos de fecha `YYYY-MM-DD` que
viajan tal cual, y paginación por `limit`/`offset` sobre `total`.

- [ ] **Step 4: Implementar la página**

Dos pestañas sobre los componentes que ya existen. El tablero embebido es el
mismo `OrderColumns` + `OrderActions`, sin `NewOrderAlert`.

- [ ] **Step 5: Correr la suite completa del dashboard**

Run: `cd dashboard && npx vitest run`
Expected: PASS, todo verde.

- [ ] **Step 6: Commit**

```bash
git add "dashboard/app/(shell)/pedidos"
git commit -m "feat(dashboard): sección Pedidos con tablero embebido e historial"
```
