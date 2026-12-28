# Rebanada 3: seguimiento, código de entrega, calificación e historial — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el cliente vea su pedido avanzar solo, con horas y tiempo
estimado, tenga a la vista su código de entrega, pueda calificar lo que llegó y
volver a ver lo que pidió antes.

**Architecture:** el backend ya emite cada cambio de estado a la sala
`order:<id>` con el `OrderDto` entero como payload, y hoy no lo escucha nadie.
Las tareas 1 a 3 le agregan al DTO lo único que le falta (historial de estados
con horas, código de entrega, calificación) y le exigen el código al endpoint
de entrega del repartidor. Las tareas 4 a 10 enganchan la app a esa sala, con
una recarga periódica como red, y construyen encima la pantalla de seguimiento,
la calificación, la franja del inicio y el historial.

**Tech Stack:** NestJS 11 + Fastify + TypeORM + PostgreSQL/PostGIS +
Socket.IO 4.8.4 (backend, tests e2e con Jest + supertest) · Expo SDK 58 +
React Native 0.88.2 + React 19.3 + expo-router 58 + `socket.io-client` 4.x
(app, tests con Jest + `@testing-library/react-native`).

**Spec:** `docs/superpowers/specs/2026-12-28-mobile-app-seguimiento-design.md`

## Global Constraints

- **Expo cambió: no confiar en la memoria.** Cualquier API de Expo o React
  Native se verifica contra `npx @expo/agent-cli docs:search`, la documentación
  versionada, o el código instalado en `node_modules` — nunca contra lo que uno
  recuerda.
- **Paquetes sólo con `npx @expo/agent-cli install <paquete>`**, nunca `npm`,
  `yarn` ni `pnpm` directo. `ios/` y `android/` no se tocan a mano.
- **Antes de dar una tarea móvil por terminada:** `npx @expo/agent-cli typecheck`
  sin errores y `npx @expo/agent-cli lint` sin errores nuevos sobre los 10
  problemas preexistentes (9 errores `react-hooks/set-state-in-effect` + 1
  `@typescript-eslint/array-type`, ninguno en archivos de esta rebanada).
  `expo lint` instala `eslint` + `eslint-config-expo`, reescribe
  `package-lock.json` y crea `eslint.config.js` como efecto secundario:
  revertir con `git checkout -- package.json package-lock.json` y
  `rm -f eslint.config.js` después de cada corrida.
- **Los tests de `mobile-app` corren con `npx jest --runInBand`.** En paralelo
  esta máquina tira un volcado de pila de V8.
- **La plata siempre en centavos enteros**, nunca decimales.
- **Castellano rioplatense, en minúscula, sin signos de apertura** en todo lo
  que lee el cliente. **"tiempo estimado", nunca "ETA".**
- **Alfabeto del código de entrega:** `ABCDEFGHJKMNPQRSTUVWXYZ23456789`
  (31 caracteres: sin `I`, `L`, `O`, `0` ni `1`).
- **Estados que el cliente ve como pasos:** confirmado, en camino, entregado.
  `ready` no aparece nunca, ni como paso ni en el titular.
- **"Pedido vivo"** = de `pending_acceptance` a `on_the_way`. Ni
  `pending_payment` (tiene dueño: el bucle de verificación de pago de
  `use-order.ts`) ni los cuatro terminales.
- **Nunca usar `git stash` pelado** (la pila es compartida entre worktrees).

## Review Focus

Cinco modos de falla que el diseño implica y que ninguna tarea probaría por su
cuenta. Cada uno tiene su test asignado a la tarea que lo posee.

1. **Llega un `order:status` de OTRO pedido** (sala equivocada, o un evento en
   vuelo justo cuando se reconectó a otra sala): la pantalla no puede
   reemplazar su pedido por uno ajeno. → Task 6.
2. **`statusHistory` sin la entrada que corresponde** (un pedido `accepted` sin
   fila `accepted`, por un arreglo manual en la base): no puede romper ni
   mostrar una fecha inválida en pantalla. → Task 4.
3. **Una hora que no se puede parsear** en `statusHistory[].at`: no puede
   tirar abajo la pantalla entera ni imprimir "Invalid Date". → Task 4.
4. **`GET /orders/mine` devuelve 401 desde el inicio:** `apiFetch` dispara el
   `signOut` global ante cualquier 401, así que abrir la app no puede cerrar la
   sesión sola. → Task 9.
5. **Doble toque en "calificar":** una sola llamada, nunca dos, y nunca un 409
   visible para el cliente. → Task 8.

---

## Estructura de archivos

**Backend** (`backend/`)

| Archivo | Responsabilidad |
|---|---|
| `src/database/migrations/1797400000000-orders-delivery-code.ts` | Crear la función generadora, la columna con su `default`, rellenar los pedidos viejos y ponerla `not null`. |
| `src/modules/orders/orders.service.ts` | Sumar `deliveryCode`, `statusHistory` y `rating` al `OrderDto` y a su armado por lotes; validar el código al entregar. |
| `src/modules/orders/rider-orders.controller.ts` | Recibir `{ code }` en `POST /rider/orders/:id/delivered`. |
| `test/orders-delivery-code.e2e-spec.ts` | La columna, su `default` y el relleno. |
| `test/orders-tracking.e2e-spec.ts` | Los tres campos nuevos del DTO (archivo existente, crece). |
| `test/rider-orders.e2e-spec.ts` | El código exigido al entregar (archivo existente, crece). |

**App** (`mobile-app/`)

| Archivo | Responsabilidad |
|---|---|
| `lib/orders/timeline.ts` | Lógica pura: pasos, horas, ventana del tiempo estimado, demora, titulares. |
| `lib/realtime/order-socket.ts` | Conexión al canal, suscripción a la sala, resuscripción al reconectar. |
| `lib/api/client.ts` | `getAuthToken()` (archivo existente). |
| `lib/api/endpoints.ts` | `api.myOrders()` y `api.rateOrder()` (archivo existente). |
| `hooks/use-order.ts` | Pedido en vivo: canal + recarga de red + frescura (archivo existente, crece). |
| `hooks/use-active-order.ts` | El pedido en curso para la franja del inicio. |
| `hooks/use-my-orders.ts` | La lista de pedidos. |
| `components/order/status-timeline.tsx` | Los tres pasos. |
| `components/order/delivery-code.tsx` | El código. |
| `components/order/rating-form.tsx` | Las estrellas y el comentario. |
| `components/order/active-order-banner.tsx` | La franja del inicio. |
| `components/order/stale-notice.tsx` | La línea de datos viejos. |
| `app/(customer)/order/[id].tsx` | Armar todo lo anterior (archivo existente, crece). |
| `app/(customer)/orders/index.tsx` | "Mis pedidos". |
| `app/(customer)/index.tsx` | La franja y el enlace a "mis pedidos" (archivo existente). |
| `types/api.ts` | Los tres campos nuevos del `OrderDto` (archivo existente). |

`lib/orders/timeline.ts` no importa React a propósito: concentra las reglas con
contenido (la tabla de pasos, el ancla del rango, la demora) para poder
probarlas sin montar nada.

---

## Task 1: La columna del código de entrega

**Files:**
- Create: `backend/src/database/migrations/1797400000000-orders-delivery-code.ts`
- Create: `backend/test/orders-delivery-code.e2e-spec.ts`

**Interfaces:**
- Produces: la columna `orders.delivery_code varchar(4) not null` con
  `default gen_delivery_code()`, y la función
  `gen_delivery_code() returns varchar(4)`.

- [ ] **Step 1: Escribir el test que falla**

En `backend/test/orders-delivery-code.e2e-spec.ts`, siguiendo el patrón de
`orders-tracking.e2e-spec.ts` (cuadrado de polígono propio, usuarios y pedidos
insertados por SQL, limpieza en `afterAll`):

```ts
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

it('un pedido insertado sin código nace con uno de 4 caracteres del alfabeto', async () => {
  const [row] = await dataSource.query(
    `select delivery_code from orders where id = $1`, [pedidoId],
  );
  expect(row.delivery_code).toHaveLength(4);
  expect(row.delivery_code.split('').every((c: string) => ALFABETO.includes(c))).toBe(true);
});

it('no genera caracteres que se confunden al deletrear', async () => {
  const rows = await dataSource.query(
    `select gen_delivery_code() as code from generate_series(1, 300)`,
  );
  const todos = rows.map((r: { code: string }) => r.code).join('');
  for (const prohibido of ['I', 'L', 'O', '0', '1']) {
    expect(todos).not.toContain(prohibido);
  }
});

it('la columna es obligatoria', async () => {
  const [col] = await dataSource.query(
    `select is_nullable from information_schema.columns
     where table_name = 'orders' and column_name = 'delivery_code'`,
  );
  expect(col.is_nullable).toBe('NO');
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npx jest test/orders-delivery-code.e2e-spec.ts`
Expected: FAIL — `column "delivery_code" does not exist`.

- [ ] **Step 3: Escribir la migración**

`up()`, en este orden, con SQL crudo como el resto de las migraciones del
proyecto:

1. `create function gen_delivery_code()` — devuelve `varchar(4)`, cuatro
   caracteres tomados al azar del alfabeto de las Global Constraints. `volatile`
   (el default tiene que generar uno distinto por fila).
2. `alter table orders add column delivery_code varchar(4)` — **nullable por
   ahora**.
3. `update orders set delivery_code = gen_delivery_code() where delivery_code is null`.
4. `alter table orders alter column delivery_code set default gen_delivery_code()`
   y `set not null`.

El orden importa: con el `default` puesto antes del `update`, los pedidos viejos
igual quedarían en `null` (un `default` no toca filas existentes), y el
`set not null` fallaría.

`down()` deshace al revés: quita la columna y después borra la función.

> Por qué lo genera la base y no `createOrder`: §7.2 del diseño. Veinte
> archivos de test e2e insertan pedidos directo por SQL sin este campo, y así
> "todo pedido tiene código" vale en la base y no sólo en un camino de código.
> **`createOrder` no se toca en esta tarea.**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest test/orders-delivery-code.e2e-spec.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Correr la suite entera del backend**

Run: `cd backend && npm test`
Expected: verde. Es la verificación que importa de esta tarea: los veinte
archivos que insertan pedidos a mano tienen que seguir pasando sin tocarlos.

- [ ] **Step 6: Commit**

```bash
git add backend/src/database/migrations/1797400000000-orders-delivery-code.ts backend/test/orders-delivery-code.e2e-spec.ts
git commit -m "feat(backend): código de entrega de 4 caracteres en cada pedido"
```

---

## Task 2: Los tres campos nuevos del pedido

**Files:**
- Modify: `backend/src/modules/orders/orders.service.ts` (`OrderDto`,
  `OrderSnapshotRow`, el `select` de `loadOrderDtos`, `toOrderDto`)
- Test: `backend/test/orders-tracking.e2e-spec.ts`

**Interfaces:**
- Consumes: `orders.delivery_code` (Task 1).
- Produces, en `OrderDto`:
  ```ts
  deliveryCode: string;
  statusHistory: Array<{ status: OrderStatus; at: string }>;
  rating: { stars: number; comment: string | null; createdAt: string } | null;
  ```
  Los tres viajan solos por el canal en vivo: `emitStatusChanged` emite el
  `OrderDto` entero, sin tocar el gateway.

- [ ] **Step 1: Escribir los tests que fallan**

En `backend/test/orders-tracking.e2e-spec.ts`, sobre `GET /orders/:id`:

```ts
it('devuelve el historial de estados con su hora, del más viejo al más nuevo', async () => {
  const { body } = await request(server).get(`/orders/${enCaminoId}`).set(auth(customerToken)).expect(200);
  expect(body.statusHistory.map((e: { status: string }) => e.status))
    .toEqual(['pending_acceptance', 'accepted', 'ready', 'on_the_way']);
  const horas = body.statusHistory.map((e: { at: string }) => Date.parse(e.at));
  expect(horas).toEqual([...horas].sort((a, b) => a - b));
});

it('el historial no expone quién movió el pedido', async () => {
  const { body } = await request(server).get(`/orders/${enCaminoId}`).set(auth(customerToken)).expect(200);
  expect(Object.keys(body.statusHistory[0]).sort()).toEqual(['at', 'status']);
});

it('devuelve el código de entrega', async () => {
  const { body } = await request(server).get(`/orders/${enCaminoId}`).set(auth(customerToken)).expect(200);
  expect(body.deliveryCode).toHaveLength(4);
});

it('devuelve rating null si el pedido no fue calificado', async () => {
  const { body } = await request(server).get(`/orders/${entregadoId}`).set(auth(customerToken)).expect(200);
  expect(body.rating).toBeNull();
});

it('devuelve la calificación una vez puesta', async () => {
  await request(server).post(`/orders/${entregadoId}/rating`)
    .set(auth(customerToken)).send({ stars: 4, comment: 'muy rica' }).expect(201);
  const { body } = await request(server).get(`/orders/${entregadoId}`).set(auth(customerToken)).expect(200);
  expect(body.rating).toMatchObject({ stars: 4, comment: 'muy rica' });
  expect(Date.parse(body.rating.createdAt)).not.toBeNaN();
});

it('un pedido sin ninguna transición registrada devuelve historial vacío, no rompe', async () => {
  const { body } = await request(server).get(`/orders/${sinHistorialId}`).set(auth(customerToken)).expect(200);
  expect(body.statusHistory).toEqual([]);
});
```

`sinHistorialId` es un pedido insertado por SQL sin filas en
`order_status_history` — el caso del arreglo manual en la base.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npx jest test/orders-tracking.e2e-spec.ts`
Expected: FAIL — `statusHistory` indefinido.

- [ ] **Step 3: Sumar los tres campos al armado del DTO**

En `orders.service.ts`:

- `OrderDto`: los tres campos de arriba. `OrderSnapshotRow`:
  `delivery_code: string`.
- El `select` de `loadOrderDtos`: agregar `delivery_code`.
- Dos lecturas más por lote, **con el mismo patrón que `order_discounts`** ya
  usa ahí (una query `where order_id = any($1)` y un `Map` por pedido, nunca
  una query por pedido):
  - `select order_id, status, created_at from order_status_history where order_id = any($1) order by created_at asc`
  - `select order_id, stars, comment, created_at from order_ratings where order_id = any($1)`
- `toOrderDto` recibe las dos colecciones nuevas como parámetros, igual que
  `discounts`, y arma los tres campos. `at`/`createdAt` con `.toISOString()`,
  como `createdAt` del pedido.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest test/orders-tracking.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Correr la suite entera**

Run: `cd backend && npm test`
Expected: verde.

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/orders/orders.service.ts backend/test/orders-tracking.e2e-spec.ts
git commit -m "feat(backend): historial de estados, código de entrega y calificación en el pedido"
```

---

## Task 3: El código exigido al entregar

**Files:**
- Modify: `backend/src/modules/orders/rider-orders.controller.ts`
- Modify: `backend/src/modules/orders/orders.service.ts` (un método nuevo)
- Test: `backend/test/rider-orders.e2e-spec.ts`

**Interfaces:**
- Consumes: `orders.delivery_code` (Task 1).
- Produces: `OrdersService.assertDeliveryCode(orderId: string, code: unknown): Promise<void>`
  — tira `BadRequestException` si `code` no es un string, no tiene 4
  caracteres, o no coincide con el del pedido (comparando en mayúsculas y
  recortando espacios).

- [ ] **Step 1: Escribir los tests que fallan**

En `backend/test/rider-orders.e2e-spec.ts`:

```ts
it('entrega el pedido con el código correcto', async () => {
  const [{ delivery_code }] = await dataSource.query(
    `select delivery_code from orders where id = $1`, [enCaminoId],
  );
  const { body } = await request(server).post(`/rider/orders/${enCaminoId}/delivered`)
    .set(auth(riderToken)).send({ code: delivery_code }).expect(200);
  expect(body.status).toBe('delivered');
});

it('acepta el código en minúscula y con espacios', async () => {
  const [{ delivery_code }] = await dataSource.query(
    `select delivery_code from orders where id = $1`, [otroEnCaminoId],
  );
  await request(server).post(`/rider/orders/${otroEnCaminoId}/delivered`)
    .set(auth(riderToken)).send({ code: ` ${delivery_code.toLowerCase()} ` }).expect(200);
});

it('rechaza un código incorrecto sin entregar el pedido', async () => {
  await request(server).post(`/rider/orders/${terceroEnCaminoId}/delivered`)
    .set(auth(riderToken)).send({ code: 'ZZZZ' }).expect(400);
  const [{ status }] = await dataSource.query(
    `select status from orders where id = $1`, [terceroEnCaminoId],
  );
  expect(status).toBe('on_the_way');
});

it('rechaza la entrega sin código', async () => {
  await request(server).post(`/rider/orders/${terceroEnCaminoId}/delivered`)
    .set(auth(riderToken)).send({}).expect(400);
});

it('el repartidor equivocado sigue dando 404 aunque mande el código bien', async () => {
  const [{ delivery_code }] = await dataSource.query(
    `select delivery_code from orders where id = $1`, [terceroEnCaminoId],
  );
  await request(server).post(`/rider/orders/${terceroEnCaminoId}/delivered`)
    .set(auth(otroRiderToken)).send({ code: delivery_code }).expect(404);
});
```

Y en `backend/test/orders-delivery.e2e-spec.ts` (el admin), un test que fija lo
contrario:

```ts
it('el dashboard entrega sin código, que es la salida cuando el cliente no lo tiene', async () => {
  const { body } = await request(server).post(`/admin/orders/${enCaminoId}/delivered`)
    .set(auth(staffToken)).send({}).expect(200);
  expect(body.status).toBe('delivered');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npx jest test/rider-orders.e2e-spec.ts`
Expected: FAIL — hoy entrega sin pedir nada, así que los dos tests de rechazo
dan 200.

- [ ] **Step 3: Implementar la validación**

`assertDeliveryCode` en `orders.service.ts` con la firma del bloque
Interfaces. En `rider-orders.controller.ts`, el handler de `delivered` recibe
`@Body() body: { code?: unknown }` y llama, **en este orden**:
`assertRiderAssigned(id, request.user.sub)` y después
`assertDeliveryCode(id, body?.code)`. El orden no es decorativo: un repartidor
que no tiene el pedido asignado tiene que recibir 404 sin enterarse de si el
código era bueno.

`markDelivered` no se toca. `OrdersAdminController` no se toca.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest test/rider-orders.e2e-spec.ts test/orders-delivery.e2e-spec.ts`
Expected: PASS.

- [ ] **Step 5: Correr la suite entera**

Run: `cd backend && npm test`
Expected: verde.

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/orders/rider-orders.controller.ts backend/src/modules/orders/orders.service.ts backend/test/rider-orders.e2e-spec.ts backend/test/orders-delivery.e2e-spec.ts
git commit -m "feat(backend): la entrega del repartidor exige el código del cliente"
```

---

## Task 4: Los pasos, las horas y el tiempo estimado

**Files:**
- Create: `mobile-app/lib/orders/timeline.ts`
- Modify: `mobile-app/types/api.ts`
- Test: `mobile-app/test/order-timeline.test.ts`

**Interfaces:**
- Consumes: el `OrderDto` de Task 2.
- Produces:
  ```ts
  export type TrackingStepKey = 'confirmado' | 'en_camino' | 'entregado';
  export interface TrackingStep { key: TrackingStepKey; label: string; at: string | null; done: boolean }
  export interface EstimatedWindow { fromLabel: string; toLabel: string }

  export function trackingSteps(order: OrderDto): TrackingStep[];
  export function estimatedWindow(order: OrderDto): EstimatedWindow | null;
  export function isRunningLate(order: OrderDto, now: Date): boolean;
  export function statusHeadline(status: OrderStatus): string;
  export function isLiveOrder(status: OrderStatus): boolean;
  ```
  `at` es la hora ya formateada `HH:MM` en hora local, o `null`.
  `isLiveOrder` es la definición de "pedido vivo" de las Global Constraints, y
  la usan las tareas 6, 9 y 10.

- [ ] **Step 1: Escribir los tests que fallan**

En `mobile-app/test/order-timeline.test.ts`, con un `OrderDto` de base y
`statusHistory` armado a mano:

```ts
it('prende confirmado y en camino, y deja entregado apagado', () => {
  const steps = trackingSteps(order(['pending_acceptance', 'accepted', 'ready', 'on_the_way']));
  expect(steps.map((s) => [s.key, s.done])).toEqual([
    ['confirmado', true], ['en_camino', true], ['entregado', false],
  ]);
});

it('no muestra ready como paso propio', () => {
  expect(trackingSteps(order(['pending_acceptance', 'accepted', 'ready'])).map((s) => s.key))
    .toEqual(['confirmado', 'en_camino', 'entregado']);
  expect(trackingSteps(order(['pending_acceptance', 'accepted', 'ready']))[1].done).toBe(false);
});

it('un paso prendido por un estado posterior no se cuelga la hora de otro', () => {
  // Review Focus 2: pedido entregado al que le falta la fila on_the_way.
  const steps = trackingSteps(order(['pending_acceptance', 'accepted', 'delivered']));
  expect(steps[1]).toMatchObject({ key: 'en_camino', done: true, at: null });
  expect(steps[2].done).toBe(true);
});

it('una hora que no se puede parsear no rompe: el paso queda sin hora', () => {
  // Review Focus 3.
  const steps = trackingSteps(orderConHoraRota());
  expect(steps[0].done).toBe(true);
  expect(steps[0].at).toBeNull();
});

it('no hay ventana de tiempo estimado antes de que el local confirme', () => {
  expect(estimatedWindow(order(['pending_acceptance']))).toBeNull();
});

it('la ventana se cuenta desde la confirmación, no desde que el cliente pidió', () => {
  // created_at 19:00, accepted 19:45, zona 10–20 min.
  expect(estimatedWindow(order(['pending_acceptance', 'accepted']))).toEqual({
    fromLabel: '19:55', toLabel: '20:05',
  });
});

it('sin fila accepted no se inventa un ancla', () => {
  expect(estimatedWindow(order(['pending_acceptance', 'on_the_way']))).toBeNull();
});

it('está demorado una vez pasada la hora de arriba, y no antes', () => {
  const o = order(['pending_acceptance', 'accepted']);
  expect(isRunningLate(o, new Date('2026-12-28T20:04:00-03:00'))).toBe(false);
  expect(isRunningLate(o, new Date('2026-12-28T20:06:00-03:00'))).toBe(true);
});

it('un pedido entregado nunca está demorado', () => {
  expect(isRunningLate(order(['pending_acceptance', 'accepted', 'on_the_way', 'delivered']),
    new Date('2026-12-28T23:00:00-03:00'))).toBe(false);
});

it('el titular de ready es el mismo que el de accepted', () => {
  expect(statusHeadline('ready')).toBe('El local está preparando tu pedido.');
  expect(statusHeadline('ready')).toBe(statusHeadline('accepted'));
});

it('sólo están vivos los estados entre pending_acceptance y on_the_way', () => {
  expect(['pending_acceptance', 'accepted', 'ready', 'on_the_way'].every(isLiveOrder)).toBe(true);
  expect(['pending_payment', 'delivered', 'rejected', 'cancelled', 'expired'].some(isLiveOrder)).toBe(false);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/order-timeline.test.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Implementar `lib/orders/timeline.ts`**

Los tres campos nuevos van primero a `types/api.ts`, con la misma forma que
declara el bloque Interfaces de Task 2.

La regla de los pasos es la tabla de §7.6 del diseño: un paso se prende si su
propio estado está en el historial **o si hay uno posterior**; prendido sin su
propia entrada, va sin hora.

`statusHeadline` cubre **los nueve estados**, no sólo los tres de los pasos: es
el reemplazo del `STATUS_TEXT` que hoy vive en `app/(customer)/order/[id].tsx`,
así que se muda de ahí con los textos de `rejected`, `cancelled` y `expired`
**tal cual están** — lo único que cambia son `accepted` y `ready`, que pasan a
compartir "El local está preparando tu pedido." (tabla de §7.6).
`pending_payment` no tiene titular propio: esa rama la resuelve la pantalla con
su "Verificando pago…" y su caso de pago rechazado, que no se tocan.

Una hora que `Date.parse` no puede leer cuenta como ausente, nunca como texto
en pantalla: es la diferencia entre un paso sin hora y un "Invalid Date".

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/order-timeline.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
git checkout -- package.json package-lock.json && rm -f eslint.config.js
git add mobile-app/lib/orders/timeline.ts mobile-app/types/api.ts mobile-app/test/order-timeline.test.ts
git commit -m "feat(mobile): pasos, horas y tiempo estimado del seguimiento"
```

---

## Task 5: El canal en vivo

**Files:**
- Create: `mobile-app/lib/realtime/order-socket.ts`
- Modify: `mobile-app/lib/api/client.ts` (`getAuthToken`)
- Test: `mobile-app/test/order-socket.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // lib/api/client.ts
  export function getAuthToken(): string | null;

  // lib/realtime/order-socket.ts
  export interface OrderSocketHandlers {
    onOrder: (order: OrderDto) => void;
    onConnectionChange?: (connected: boolean) => void;
  }
  export function subscribeToOrder(orderId: string, handlers: OrderSocketHandlers): () => void;
  ```
  El retorno de `subscribeToOrder` cierra el socket. Task 6 lo consume.

- [ ] **Step 1: Instalar el cliente**

Run: `cd mobile-app && npx @expo/agent-cli install socket.io-client`
La línea 4.x es obligatoria: el servidor corre `socket.io ^4.8.4`.

- [ ] **Step 2: Escribir los tests que fallan**

En `mobile-app/test/order-socket.test.ts`, con `socket.io-client` mockeado por
un socket falso que registra los `emit`/`on` y deja dispararlos a mano:

```ts
it('conecta con el token en el handshake, no en un header', () => {
  subscribeToOrder('ord-1', { onOrder });
  expect(io).toHaveBeenCalledWith(API_BASE_URL, expect.objectContaining({
    auth: { token: 'tok-1' },
  }));
});

it('se suscribe a la sala del pedido al conectar', () => {
  subscribeToOrder('ord-1', { onOrder });
  fakeSocket.fire('connect');
  expect(fakeSocket.emit).toHaveBeenCalledWith('subscribe:order', { orderId: 'ord-1' }, expect.any(Function));
});

it('vuelve a suscribirse en cada reconexión', () => {
  subscribeToOrder('ord-1', { onOrder });
  fakeSocket.fire('connect');
  fakeSocket.fire('disconnect');
  fakeSocket.fire('connect');
  expect(fakeSocket.emit.mock.calls.filter(([e]) => e === 'subscribe:order')).toHaveLength(2);
});

it('deja de escuchar si el servidor responde que la sala no es suya', () => {
  subscribeToOrder('ord-1', { onOrder });
  fakeSocket.fire('connect');
  fakeSocket.ack({ ok: false });
  expect(fakeSocket.close).toHaveBeenCalled();
});

it('entrega el pedido que llega por order:status', () => {
  subscribeToOrder('ord-1', { onOrder });
  fakeSocket.fire('connect');
  fakeSocket.ack({ ok: true });
  fakeSocket.fire('order:status', ORDER);
  expect(onOrder).toHaveBeenCalledWith(ORDER);
});

it('la función que devuelve cierra el socket', () => {
  subscribeToOrder('ord-1', { onOrder })();
  expect(fakeSocket.close).toHaveBeenCalled();
});
```

- [ ] **Step 3: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/order-socket.test.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 4: Implementar `getAuthToken` y `order-socket.ts`**

`getAuthToken` va al lado de `setAuthToken` en `lib/api/client.ts`, leyendo la
misma variable de módulo.

`subscribeToOrder` conecta a `API_BASE_URL` con `auth: { token: getAuthToken() }`,
emite `subscribe:order` **en cada `connect`** (las salas no sobreviven a una
reconexión: el servidor ve un socket nuevo), y mira el ack — un `{ ok: false }`
significa que el pedido no es de este cliente, así que cierra y no reintenta.

> `subscribeToOrder` no decide *cuándo* conectarse: eso es de Task 6, que
> espera a que la sesión esté hidratada. Acá se asume que ya hay token.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/order-socket.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
rm -f eslint.config.js
git add mobile-app/lib/realtime/order-socket.ts mobile-app/lib/api/client.ts mobile-app/test/order-socket.test.ts mobile-app/package.json mobile-app/package-lock.json
git commit -m "feat(mobile): canal en vivo de la sala del pedido"
```

> **Ojo: esta es la única tarea donde `package.json` y `package-lock.json` van
> al commit** — traen `socket.io-client`. En todas las demás se revierten,
> porque ahí lo único que los toca es el efecto secundario de `expo lint`. Acá
> no se puede revertir en bloque: antes de commitear hay que sacar a mano del
> `package.json` lo que haya agregado el `lint` (`eslint`,
> `eslint-config-expo`) y dejar sólo `socket.io-client`, después
> `npm install --package-lock-only` para que el lock quede en línea.

---

## Task 6: El pedido en vivo, con la recarga como red

**Files:**
- Modify: `mobile-app/hooks/use-order.ts`
- Test: `mobile-app/test/order-live.test.ts`

**Interfaces:**
- Consumes: `subscribeToOrder` (Task 5), `isLiveOrder` (Task 4).
- Produces: `UseOrderResult` crece con
  ```ts
  /** Hora `HH:MM` del último dato bueno, o null si todavía no hubo ninguno. */
  lastUpdatedLabel: string | null;
  /** `true` cuando hace rato que no se puede actualizar (Task 7 lo muestra). */
  isStale: boolean;
  ```

- [ ] **Step 1: Escribir los tests que fallan**

En `mobile-app/test/order-live.test.ts`, mockeando `api` y
`lib/realtime/order-socket` directo (mismo patrón que `order-screen.test.tsx`,
por los fake timers):

```ts
it('actualiza el pedido cuando llega uno por el canal', async () => {
  const { result } = renderUseOrder();
  await act(async () => emitirPorElCanal({ ...ORDER, status: 'on_the_way' }));
  expect(result.current.order?.status).toBe('on_the_way');
});

it('ignora un pedido de otro id', async () => {
  // Review Focus 1.
  const { result } = renderUseOrder();
  await act(async () => emitirPorElCanal({ ...ORDER, id: 'otro', status: 'delivered' }));
  expect(result.current.order?.status).toBe('accepted');
});

it('recarga cada 20 segundos mientras el pedido está vivo', async () => {
  renderUseOrder();
  await act(async () => { jest.advanceTimersByTime(20_000); });
  expect(api.order).toHaveBeenCalledTimes(2);
});

it('no recarga un pedido entregado', async () => {
  renderUseOrder({ status: 'delivered' });
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(api.order).toHaveBeenCalledTimes(1);
});

it('no abre el canal ni recarga mientras se verifica el pago', async () => {
  renderUseOrder({ status: 'pending_payment' });
  expect(subscribeToOrder).not.toHaveBeenCalled();
});

it('no conecta antes de que la sesión esté hidratada', async () => {
  renderUseOrder({}, { isHydrated: false });
  expect(subscribeToOrder).not.toHaveBeenCalled();
});

it('recarga al volver la app al frente', async () => {
  renderUseOrder();
  await act(async () => volverAlFrente());
  expect(api.order).toHaveBeenCalledTimes(2);
});

it('se marca viejo cuando no se puede actualizar, y se recupera al lograrlo', async () => {
  const { result } = renderUseOrder();
  (api.order as jest.Mock).mockRejectedValue(new NetworkError('sin red'));
  await act(async () => { jest.advanceTimersByTime(90_000); });
  expect(result.current.isStale).toBe(true);
  expect(result.current.lastUpdatedLabel).toMatch(/^\d{2}:\d{2}$/);
  (api.order as jest.Mock).mockResolvedValue(ORDER);
  await act(async () => { jest.advanceTimersByTime(20_000); });
  expect(result.current.isStale).toBe(false);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/order-live.test.ts`
Expected: FAIL.

- [ ] **Step 3: Hacer crecer `use-order.ts`**

Se agregan tres cosas, **sin tocar** el bucle de verificación de pago que ya
está ahí:

1. **El canal**, sólo con la sesión hidratada, con `user`, y con el pedido
   vivo según `isLiveOrder`. Un `order:status` cuyo `id` no es el de esta
   pantalla se descarta.
2. **La recarga**, cada 20 s con el pedido vivo, más al pasar `AppState` a
   `active` y al reconectar el canal. Verificar `AppState` contra el código
   instalado de React Native antes de usarlo.
3. **La frescura:** se guarda la hora de la última respuesta buena;
   `isStale` se prende cuando pasó un rato sin ninguna. El umbral queda a
   criterio (§8 del diseño); el test usa 90 s, así que tiene que estar por
   debajo de eso.

Por qué `pending_payment` queda afuera de las tres: §7.4 del diseño — ese
estado ya tiene su propio lazo, y un pago rechazado se queda ahí hasta media
hora, así que una recarga que mirara sólo "no es terminal" le pegaría al
servidor todo ese rato para nada.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/order-live.test.ts test/order-screen.test.tsx`
Expected: PASS las dos. La segunda importa: es la que prueba que el bucle de
verificación de pago siguió intacto.

- [ ] **Step 5: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
git checkout -- package.json package-lock.json && rm -f eslint.config.js
git add mobile-app/hooks/use-order.ts mobile-app/test/order-live.test.ts
git commit -m "feat(mobile): pedido en vivo por el canal, con recarga como red"
```

---

## Task 7: La pantalla de seguimiento

**Files:**
- Create: `mobile-app/components/order/status-timeline.tsx`
- Create: `mobile-app/components/order/delivery-code.tsx`
- Create: `mobile-app/components/order/stale-notice.tsx`
- Modify: `mobile-app/app/(customer)/order/[id].tsx`
- Test: `mobile-app/test/order-screen.test.tsx`

**Interfaces:**
- Consumes: `trackingSteps`, `estimatedWindow`, `isRunningLate`,
  `statusHeadline` (Task 4); `isStale`, `lastUpdatedLabel` (Task 6).
- Produces: los `testID` `order-timeline`, `order-step-<key>`,
  `order-delivery-code`, `order-eta`, `order-stale`.

- [ ] **Step 1: Escribir los tests que fallan**

Sobre `order-screen.test.tsx`, que ya monta esta pantalla:

```ts
it('muestra los tres pasos, con la hora de los cumplidos', async () => {
  render(<OrderScreen />); await pantallaLista();
  expect(screen.getByTestId('order-step-confirmado')).toHaveTextContent('19:45');
  expect(screen.getByTestId('order-step-entregado')).toBeOnTheScreen();
});

it('el titular no dice "listo" aunque el pedido esté listo', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'ready' });
  expect(screen.getByTestId('order-status')).toHaveTextContent('El local está preparando tu pedido.');
  expect(screen.queryByText(/listo/i)).toBeNull();
});

it('muestra el tiempo estimado como dos horas, recién con el pedido confirmado', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'accepted' });
  expect(screen.getByTestId('order-eta')).toHaveTextContent('Llega entre 19:55 y 20:05');
});

it('no muestra horas mientras el local no confirmó', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'pending_acceptance' });
  expect(screen.queryByTestId('order-eta')).toBeNull();
});

it('muestra el código de entrega una vez confirmado el pedido', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'accepted', deliveryCode: 'K7M4' });
  expect(screen.getByTestId('order-delivery-code')).toHaveTextContent('K7M4');
});

it('no muestra el código mientras se verifica el pago ni una vez entregado', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'pending_payment' });
  expect(screen.queryByTestId('order-delivery-code')).toBeNull();
});

it('avisa cuando los datos quedaron viejos', async () => {
  render(<OrderScreen />); await pantallaLista();
  await act(async () => caerLaRed());
  expect(screen.getByTestId('order-stale')).toBeOnTheScreen();
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/order-screen.test.tsx`
Expected: FAIL — los `testID` nuevos no existen.

- [ ] **Step 3: Construir los tres componentes y armarlos en la pantalla**

Orden en pantalla, según el boceto de §7.7: número, titular, tiempo estimado,
los tres pasos, el código, total, dirección. Lo que la rebanada 2 ya dibuja
sigue donde está; lo único que cambia de lo existente es que el titular pasa a
salir de `statusHeadline` (§7.6) en vez del `STATUS_TEXT` actual, que para
`ready` decía "Tu pedido está listo.".

El código se muestra de `pending_acceptance` en adelante y hasta la entrega:
no mientras se verifica el pago (el pedido todavía puede morir ahí) ni en los
terminales. Colores y espaciados de `lib/theme/tokens.ts`; nada de valores
sueltos.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/order-screen.test.tsx`
Expected: PASS.

- [ ] **Step 5: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
git checkout -- package.json package-lock.json && rm -f eslint.config.js
git add mobile-app/components/order mobile-app/app/\(customer\)/order mobile-app/test/order-screen.test.tsx
git commit -m "feat(mobile): pasos, tiempo estimado y código de entrega en la pantalla del pedido"
```

---

## Task 8: Calificar el pedido

**Files:**
- Create: `mobile-app/components/order/rating-form.tsx`
- Modify: `mobile-app/lib/api/endpoints.ts`
- Modify: `mobile-app/app/(customer)/order/[id].tsx`
- Test: `mobile-app/test/order-rating.test.tsx`

**Interfaces:**
- Consumes: `OrderDto.rating` (Task 2).
- Produces: `api.rateOrder(id: string, stars: number, comment: string | null): Promise<void>`
  (`POST /orders/:id/rating`, 201 sin cuerpo). `testID`s: `order-rating-form`,
  `order-rating-star-<1..5>`, `order-rating-comment`, `order-rating-submit`,
  `order-rating-given`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('ofrece calificar sólo un pedido entregado y sin calificar', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'delivered', rating: null });
  expect(screen.getByTestId('order-rating-form')).toBeOnTheScreen();
});

it('no ofrece calificar un pedido en camino', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'on_the_way' });
  expect(screen.queryByTestId('order-rating-form')).toBeNull();
});

it('manda las estrellas y el comentario', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'delivered', rating: null });
  fireEvent.press(screen.getByTestId('order-rating-star-4'));
  fireEvent.changeText(screen.getByTestId('order-rating-comment'), 'muy rica');
  fireEvent.press(screen.getByTestId('order-rating-submit'));
  await waitFor(() => expect(api.rateOrder).toHaveBeenCalledWith('ord-1', 4, 'muy rica'));
});

it('se puede calificar sin escribir nada', async () => {
  // ... presionar estrella y enviar
  await waitFor(() => expect(api.rateOrder).toHaveBeenCalledWith('ord-1', 5, null));
});

it('dos toques seguidos mandan una sola calificación', async () => {
  // Review Focus 5.
  fireEvent.press(screen.getByTestId('order-rating-submit'));
  fireEvent.press(screen.getByTestId('order-rating-submit'));
  await waitFor(() => expect(api.rateOrder).toHaveBeenCalledTimes(1));
});

it('un 409 no le muestra un error al cliente: el pedido ya está calificado', async () => {
  (api.rateOrder as jest.Mock).mockRejectedValue(new ApiError(409, 'ya fue calificado'));
  // ... enviar
  await waitFor(() => expect(screen.getByTestId('order-rating-given')).toBeOnTheScreen());
  expect(screen.queryByText(/no pudimos/i)).toBeNull();
});

it('muestra las estrellas ya puestas en vez del formulario', async () => {
  render(<OrderScreen />); await pantallaLista({ status: 'delivered', rating: { stars: 4, comment: null, createdAt: AYER } });
  expect(screen.getByTestId('order-rating-given')).toBeOnTheScreen();
  expect(screen.queryByTestId('order-rating-form')).toBeNull();
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/order-rating.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Construir el formulario y el endpoint**

`api.rateOrder` con la firma del bloque Interfaces. Las estrellas son cinco
elementos presionables; el comentario es opcional y vacío viaja como `null`,
no como `''`. El botón se deshabilita mientras la llamada está en vuelo (es lo
que hace que el doble toque mande una sola). Un 409 se trata como éxito.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/order-rating.test.tsx`
Expected: PASS.

- [ ] **Step 5: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
git checkout -- package.json package-lock.json && rm -f eslint.config.js
git add mobile-app/components/order/rating-form.tsx mobile-app/lib/api/endpoints.ts mobile-app/app/\(customer\)/order mobile-app/test/order-rating.test.tsx
git commit -m "feat(mobile): calificación del pedido entregado"
```

---

## Task 9: La franja del pedido en curso

**Files:**
- Create: `mobile-app/hooks/use-active-order.ts`
- Create: `mobile-app/components/order/active-order-banner.tsx`
- Modify: `mobile-app/app/(customer)/index.tsx`
- Modify: `mobile-app/lib/api/endpoints.ts`
- Test: `mobile-app/test/active-order-banner.test.tsx`

**Interfaces:**
- Consumes: `isLiveOrder`, `statusHeadline`, `estimatedWindow` (Task 4).
- Produces: `api.myOrders(): Promise<OrderDto[]>` (`GET /orders/mine`),
  `useActiveOrder(): { order: OrderDto | null }`, `testID` `home-active-order`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra el pedido en curso y lleva a su pantalla', async () => {
  render(<HomeScreen />);
  await waitFor(() => expect(screen.getByTestId('home-active-order')).toHaveTextContent('#24839'));
  fireEvent.press(screen.getByTestId('home-active-order'));
  expect(mockPush).toHaveBeenCalledWith('/(customer)/order/ord-1');
});

it('no anuncia un pedido que todavía está esperando el pago', async () => {
  conPedidos([{ ...ORDER, status: 'pending_payment' }]);
  render(<HomeScreen />);
  await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
});

it('no anuncia un pedido cuyo pago fue rechazado', async () => {
  conPedidos([{ ...ORDER, status: 'pending_payment', paymentStatus: 'rejected' }]);
  render(<HomeScreen />);
  await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
});

it('no anuncia nada con todos los pedidos terminados', async () => {
  conPedidos([{ ...ORDER, status: 'delivered' }]);
  render(<HomeScreen />);
  await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
});

it('toma el más nuevo cuando hay más de uno en curso', async () => { /* ... */ });

it('sin sesión no pide nada ni cierra la sesión', async () => {
  // Review Focus 4: apiFetch dispara el signOut global ante cualquier 401.
  render(<HomeScreen />, { session: { user: null, isHydrated: true } });
  await waitFor(() => expect(screen.queryByTestId('home-active-order')).toBeNull());
  expect(api.myOrders).not.toHaveBeenCalled();
  expect(mockSignOut).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/active-order-banner.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementar el hook, la franja y el enganche en el inicio**

`useActiveOrder` pide `GET /orders/mine` **sólo** con `user != null` y la
sesión hidratada, y se queda con el más nuevo cuyo estado pasa `isLiveOrder` —
descartando además el pago rechazado, que se queda en `pending_payment` hasta
media hora (hay un `isPaymentRejected` en `hooks/use-order.ts` que ya resuelve
ese chequeo: se reutiliza, no se reescribe).

El texto sale de `statusHeadline`; la hora, de `estimatedWindow` si hay. La
franja va arriba de todo en el inicio.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/active-order-banner.test.tsx test/home-screen.test.tsx`
Expected: PASS las dos.

- [ ] **Step 5: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
git checkout -- package.json package-lock.json && rm -f eslint.config.js
git add mobile-app/hooks/use-active-order.ts mobile-app/components/order/active-order-banner.tsx mobile-app/app/\(customer\)/index.tsx mobile-app/lib/api/endpoints.ts mobile-app/test/active-order-banner.test.tsx
git commit -m "feat(mobile): franja del pedido en curso en el inicio"
```

---

## Task 10: Mis pedidos

**Files:**
- Create: `mobile-app/hooks/use-my-orders.ts`
- Create: `mobile-app/app/(customer)/orders/index.tsx`
- Modify: `mobile-app/app/(customer)/index.tsx`
- Test: `mobile-app/test/my-orders-screen.test.tsx`

**Interfaces:**
- Consumes: `api.myOrders()` (Task 9), `statusHeadline` (Task 4).
- Produces: `testID`s `my-orders-list`, `my-orders-item-<id>`,
  `my-orders-empty`, `home-my-orders-link`.

> **Cuidado con la ruta:** ya existe `app/(customer)/orders/[id].tsx`, que
> **no dibuja pantalla** — sólo redirige el deep link de Mercado Pago
> (`pizzeria://orders/<id>`) a `/(customer)/order/<id>`. Agregar
> `orders/index.tsx` al lado no lo afecta; no hay que unificarlas ni tocar esa
> redirección.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('lista los pedidos, más nuevo primero, y entra al detalle', async () => {
  render(<MyOrdersScreen />);
  await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toBeOnTheScreen());
  fireEvent.press(screen.getByTestId('my-orders-item-ord-1'));
  expect(mockPush).toHaveBeenCalledWith('/(customer)/order/ord-1');
});

it('marca los entregados que quedaron sin calificar', async () => {
  conPedidos([{ ...ORDER, status: 'delivered', rating: null }]);
  render(<MyOrdersScreen />);
  await waitFor(() => expect(screen.getByTestId('my-orders-item-ord-1')).toHaveTextContent(/calific/i));
});

it('sin pedidos invita a ver el menú', async () => {
  conPedidos([]);
  render(<MyOrdersScreen />);
  await waitFor(() => expect(screen.getByTestId('my-orders-empty')).toBeOnTheScreen());
});

it('el inicio tiene el enlace a mis pedidos', async () => {
  render(<HomeScreen />);
  fireEvent.press(await screen.findByTestId('home-my-orders-link'));
  expect(mockPush).toHaveBeenCalledWith('/(customer)/orders');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npx jest --runInBand test/my-orders-screen.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implementar el hook, la pantalla y el enlace**

Cada fila: fecha, número, total y estado. Los entregados sin calificar se
marcan como tales; tocarlos lleva al detalle, que es donde vive la calificación
(Task 8) — no se duplica el formulario acá. La cabecera de la pantalla la pone
el `Stack` del layout, que ya trae el botón de volver.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd mobile-app && npx jest --runInBand test/my-orders-screen.test.tsx test/home-screen.test.tsx test/initial-route.test.tsx`
Expected: PASS las tres. La última importa: la app tiene que seguir abriendo en
el inicio.

- [ ] **Step 5: Correr toda la suite de la app y del backend**

Run: `cd mobile-app && npx jest --runInBand` y `cd backend && npm test`
Expected: verde las dos.

- [ ] **Step 6: Typecheck, lint y commit**

```bash
cd mobile-app && npx @expo/agent-cli typecheck && npx @expo/agent-cli lint
git checkout -- package.json package-lock.json && rm -f eslint.config.js
git add mobile-app/hooks/use-my-orders.ts mobile-app/app/\(customer\)/orders/index.tsx mobile-app/app/\(customer\)/index.tsx mobile-app/test/my-orders-screen.test.tsx
git commit -m "feat(mobile): historial de pedidos del cliente"
```

---

## Lo que queda sin verificar al terminar

Sin un dispositivo en la misma red que la máquina de desarrollo, tres cosas
quedan probadas sólo por tests y hay que anotarlas como pendientes: que el
canal en vivo atraviesa el túnel de Expo en un celular real, que la reconexión
funciona después de que el celular se duerme de verdad, y cómo se ve todo esto
en una pantalla física.
