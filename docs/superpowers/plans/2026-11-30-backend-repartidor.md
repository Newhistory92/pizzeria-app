# Backend: rol repartidor — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un repartidor pueda ver y mover **sólo los pedidos que le
asignaron**, por HTTP y por socket, y que ningún rol no-cliente pueda seguir
leyendo pedidos ajenos como pasa hoy.

**Architecture:** El rol `rider` ya existe en el enum, ya entra por la lista
blanca y ya recibe un JWT con `role: 'rider'` — lo que falta es
autorización. Este plan agrega el acotamiento "sólo los propios" en los dos
lugares donde se decide quién ve qué (`OrdersService.findByIdFor` y
`OrdersGateway.handleSubscribeOrder`) y un controller nuevo
(`RiderOrdersController`) con la lista y las tres acciones de la matriz de
permisos. Las acciones delegan en los métodos que ya existen
(`markOnTheWay`/`markDelivered`/`markCashCollected`): este plan no agrega un
segundo camino de transición ni toca la máquina de estados.

**Tech Stack:** NestJS 11, TypeORM 0.3 con SQL crudo parametrizado,
PostgreSQL, Socket.IO (gateway del plan 3), Jest + Supertest.

**Spec:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

**Planes previos:** `2026-11-27-backend-base-auth-catalogo.md` (auth, catálogo,
zonas), `2026-11-28-backend-pricing-pedidos-pagos.md` (precios, pedidos,
pagos, `assignRider`) y `2026-11-29-backend-realtime-push.md` (sockets, push).
Los tres están mergeados en `main`. Este es el primer plan de la fase 2.

## Global Constraints

- **Matriz de permisos del diseño, fila `rider`:** "solo los propios" en *ver
  y mover pedidos en el kanban*, *marcar retirado / entregado* y *marcar
  efectivo cobrado*; **no** en aceptar/rechazar, asignar repartidor,
  activar/desactivar productos, cambiar precios, pausar pedidos, ver
  finanzas, cancelar/reembolsar y alta/baja de personal.
- **Un pedido ajeno y uno inexistente son indistinguibles:** 404, nunca 403,
  por HTTP; `{ ok: false }` por socket. Misma regla de resistencia a
  enumeración que el plan 2 ya aplica al `customer`.
- **`transition()` sigue siendo el único que escribe `orders.status`.** Este
  plan no lo toca ni agrega transiciones: reusa `markOnTheWay`/
  `markDelivered`, que ya pasan por ahí.
- **`OrderDto` no expone `userId` ni `riderId`.** Son datos de autorización
  del lado del servidor; el DTO público no los declara (ver Task 1, que es
  donde esto se puede romper por accidente).
- **El repartidor se provisiona por `staff_allowed_emails` con
  `role = 'rider'`**, igual que el personal. No hay endpoint de alta de
  repartidores en este plan. `RolesGuard` ya revalida la lista blanca en cada
  request para todo rol que no sea `customer`, y el barrido de sockets del
  plan 3 (`disconnectRevokedStaff`) ya desconecta a un repartidor dado de
  baja porque tampoco es `customer` — ninguna de las dos cosas hay que
  agregarla acá.
- **Fuera de alcance, a propósito:** las pantallas móviles del repartidor (son
  el proyecto de la app, no el backend); `riders.available` (nada en el
  servidor lo lee todavía — no hay asignación automática por disponibilidad,
  el dashboard asigna a mano, así que un endpoint para prenderlo y apagarlo no
  controlaría nada); y el push al repartidor cuando le asignan un pedido (el
  spec no lo pide y la app del repartidor todavía no existe).
- **Hueco preexistente que este plan deja igual:** `payments.cash_change_for`
  se guarda al crear el pedido pero ningún DTO lo devuelve, así que hoy nadie
  —ni el dashboard, ni el repartidor— puede ver con cuánto va a pagar el
  cliente para llevar el vuelto. `OrderDto.totalCents` dice cuánto cobrar,
  pero no cuánto vuelto preparar. Exponerlo es un cambio en `OrderDto`, que
  comparten el cliente, el kanban y el repartidor, y afecta al dashboard
  igual que a la app del repartidor: entra con las pantallas que lo
  necesiten, no acá.
- **Deuda preexistente que este plan NO arregla:** `RolesGuard` valida que el
  email siga en la lista blanca, pero no compara el rol de la lista contra el
  `role` del token, así que alguien movido de `staff` a `rider` conserva los
  permisos del token hasta que venza (12 h). Es del plan 1, ya quedó señalado
  en la revisión final del plan 3, y arreglarlo es un cambio de auth que
  merece su propio plan.

## Review Focus

1. **Un repartidor actuando sobre el pedido de otro repartidor.** Las tres
   acciones y el detalle responden 404, idéntico a un pedido inexistente.
   Tests en Task 1 (lectura) y Task 3 (acciones).
2. **El agujero que existe hoy en `main`:** `findByIdFor` sólo acota al
   `customer`, así que cualquier rol no-cliente lee cualquier pedido por
   `GET /orders/:id`. Test en Task 1.
3. **Un repartidor llamando a los endpoints de admin.** `accept`, `reject`,
   `cancel` y `assign-rider` tienen que seguir dando 403 después de este
   plan: el repartidor gana endpoints propios, no acceso al kanban. Test en
   Task 3.
4. **Un repartidor suscribiéndose a la sala de un pedido ajeno.** No entra y
   no recibe los eventos de ese pedido. Test en Task 4.
5. **Un repartidor marcando entregado desde un estado que no lo permite**
   (p. ej. `accepted`, todavía en el horno): 409 de la máquina de estados, no
   un 200 silencioso. Test en Task 3.

---

## Estructura de archivos

Sólo lo que este plan crea o modifica.

```
backend/
├── src/modules/orders/
│   ├── orders.service.ts            # + findForRider, assertRiderAssigned;
│   │                                #   riderId en la fila cargada; findByIdFor acota rider
│   ├── rider-orders.controller.ts   # NUEVO: /rider/orders (lista + 3 acciones)
│   └── orders.module.ts             # + RiderOrdersController
├── src/modules/payments/
│   └── payments.service.ts          # 1 destructuring (no filtrar riderId al DTO)
├── src/modules/realtime/
│   └── orders.gateway.ts            # rider entra a la sala de SUS pedidos
└── test/
    ├── orders-tracking.e2e-spec.ts  # + casos de lectura del rider
    ├── rider-orders.e2e-spec.ts     # NUEVO
    └── realtime-rooms.e2e-spec.ts   # reemplaza el caso "el rider no entra a ninguna sala"
```

---

### Task 1: Acotar `findByIdFor` al repartidor dueño

Cierra el agujero del Review Focus 2 y deja `riderId` disponible para que
Task 2/3 puedan acotar sin una consulta extra.

**Files:**
- Modify: `backend/src/modules/orders/orders.service.ts`
- Modify: `backend/src/modules/payments/payments.service.ts:362`
- Test: `backend/test/orders-tracking.e2e-spec.ts`

**Interfaces:**
- Consumes: `AccessTokenPayload` (`{ sub, email, role }`, de
  `src/common/roles.guard.ts`).
- Produces: `loadOrderDto(orderId): Promise<(OrderDto & { userId: string; riderId: string | null }) | null>`
  y el mismo ensanchamiento en el `Map` que devuelve `loadOrderDtos`.
  `findByIdFor(orderId, requester)` no cambia de firma.

**El `riderId` no puede filtrarse al DTO público.** Cinco lugares arman el
DTO que se responde con un spread de la fila cargada
(`const { userId: _userId, ...dto } = order`): `orders.service.ts` líneas
422 (`findByIdFor`), 469 (`loadOrderDtoList`), 524 (`transition`) y 894, y
`payments.service.ts:362` (`refundOrder`). Al agregar `riderId` a la fila,
cada uno de esos cinco spreads lo arrastra al DTO si no se lo descarta
explícitamente también. Hay que tocar los cinco.

- [ ] **Step 1: Escribir los tests que fallan**

Scaffolding como el resto del archivo. Ojo con el fixture: el `staff` de
este archivo sólo inserta la fila de lista blanca y firma un token con un
`sub` inventado, pero el repartidor necesita además fila real en `users` y en
`riders` (`seedUser` + `insert into riders`), porque `orders.rider_id` tiene
FK y el chequeo compara contra ese id. Asignar el pedido con
`update orders set rider_id = $1`.

```ts
it('el repartidor asignado ve su pedido', async () => {
  await request(server).get(`/orders/${orderId}`).set(auth(riderToken)).expect(200);
});

// Review Focus 1
it('un repartidor no ve el pedido de otro repartidor', async () => {
  await request(server).get(`/orders/${orderId}`).set(auth(otroRiderToken)).expect(404);
});

// Review Focus 2
it('un repartidor sin pedido asignado no ve ninguno', async () => {
  await request(server).get(`/orders/${orderSinRider}`).set(auth(riderToken)).expect(404);
});

it('el DTO no expone userId ni riderId', async () => {
  const res = await request(server).get(`/orders/${orderId}`).set(auth(customerToken));
  expect(res.body).not.toHaveProperty('userId');
  expect(res.body).not.toHaveProperty('riderId');
});
```

Los casos ya existentes del archivo (`staff puede ver cualquier pedido`, `un
pedido de otro cliente no se ve`, `el dueño ve su pedido…`) quedan como
están y tienen que seguir pasando sin tocarlos: `admin`/`staff` siguen viendo
cualquier pedido.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-tracking`
Expected: FAIL (los dos primeros dan 200 donde se espera 404)

- [ ] **Step 3: Cargar `rider_id` y acotar**

En `orders.service.ts`: agregar `rider_id` al `select` de `loadOrderDtos`, al
tipo `OrderSnapshotRow`, y al objeto que arma el builder de la línea 1084
(como `riderId: row.rider_id`). Ensanchar los dos tipos de retorno. En
`findByIdFor`, después del chequeo que ya existe para `CUSTOMER`, agregar el
de `UserRole.RIDER` contra `order.riderId`, con el **mismo**
`NotFoundException` y el mismo mensaje — no un 403, no un mensaje distinto.
Y descartar `riderId` en los cinco spreads listados arriba.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- orders-tracking`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `npm test`
Expected: PASS — los cinco spreads tocan los caminos más cubiertos del plan
2 y 3 (`transition`, `refundOrder`, las listas); si alguno quedó mal, rompe
ahí.

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/orders-tracking.e2e-spec.ts
git commit -m "fix(orders): el repartidor sólo ve los pedidos que tiene asignados"
```

---

### Task 2: Lista de pedidos del repartidor

**Files:**
- Create: `backend/src/modules/orders/rider-orders.controller.ts`
- Modify: `backend/src/modules/orders/orders.service.ts`
- Modify: `backend/src/modules/orders/orders.module.ts`
- Test: `backend/test/rider-orders.e2e-spec.ts`

**Interfaces:**
- Consumes: `loadOrderDtoList` y el patrón de `findForKitchen`/`findForUser`
  (`select id from orders where … order by …` y después la carga por lotes).
- Produces: `GET /rider/orders` → `OrderDto[]`;
  `OrdersService.findForRider(riderUserId: string): Promise<OrderDto[]>`;
  `OrdersService.assertRiderAssigned(orderId: string, riderUserId: string): Promise<void>`,
  que tira `NotFoundException` con el mismo mensaje que `findByIdFor` si el
  pedido no existe o no es de ese repartidor, y que Task 3 usa en sus tres
  endpoints.

**Qué pedidos lista:** sólo los suyos en `READY` y `ON_THE_WAY`, del más
viejo al más nuevo (una cola, igual criterio que el kanban de cocina).
Declararlo como `const RIDER_STATUSES: OrderStatus[]` al lado de
`KITCHEN_STATUSES`. `ACCEPTED` queda afuera a propósito (todavía se está
cocinando: no hay nada que el repartidor pueda hacer) y los terminales
también, igual que en el kanban. Un pedido ya entregado deja de aparecer en
la lista pero sigue siendo legible por `GET /orders/:id` (Task 1).

**No se agrega `GET /rider/orders/:id`:** Task 1 ya hace que
`GET /orders/:id` funcione para los pedidos del propio repartidor, y
`OrdersController` no tiene `@Roles(...)`, así que el repartidor ya lo puede
llamar. Un segundo endpoint para lo mismo sería superficie sin comportamiento
nuevo.

**Controller nuevo, no métodos en `OrdersAdminController`:** ese controller es
`@Roles(ADMIN, STAFF)` a nivel de clase y todas sus acciones son sobre
cualquier pedido; las del repartidor están acotadas a los propios. Mismo
patrón de split que `StoreController`/`StoreAdminController` y
`ZonesController`/`ZonesAdminController`. `@Roles(UserRole.RIDER)` a nivel de
clase: ni `admin` ni `staff` entran acá (ya tienen sus propios endpoints sin
acotar).

- [ ] **Step 1: Escribir los tests que fallan**

Fixtures de este archivo (lo usan también Task 3): dos repartidores, cada uno
con fila en `users` (`seedUser`), en `staff_allowed_emails` con
`role = 'rider'` y en `riders` — sin la fila de lista blanca el `RolesGuard`
responde 403 y sin la de `riders` la FK de `orders.rider_id` falla. El orden
de creación de los pedidos importa para el primer test, que afirma el orden
de la cola: sembrar `pedidoReady` antes que `pedidoEnCamino`.

```ts
it('lista sólo los pedidos asignados a este repartidor', async () => {
  const res = await request(server).get('/rider/orders').set(auth(riderToken));
  expect(res.status).toBe(200);
  expect(res.body.map((o: OrderDto) => o.id)).toEqual([pedidoReady, pedidoEnCamino]);
});

it('no lista los pedidos de otro repartidor', async () => {
  const res = await request(server).get('/rider/orders').set(auth(otroRiderToken));
  expect(res.body).toEqual([]);
});

it('no lista un pedido todavía en preparación ni uno ya entregado', async () => {
  const res = await request(server).get('/rider/orders').set(auth(riderToken));
  const ids = res.body.map((o: OrderDto) => o.id);
  expect(ids).not.toContain(pedidoAccepted);
  expect(ids).not.toContain(pedidoEntregado);
});

it.each([
  ['customer', () => customerToken],
  ['staff', () => staffToken],
  ['admin', () => adminToken],
])('%s no entra a /rider/orders', async (_rol, token) => {
  await request(server).get('/rider/orders').set(auth(token())).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- rider-orders`
Expected: FAIL (404, la ruta no existe)

- [ ] **Step 3: Implementar `findForRider`, `assertRiderAssigned` y el controller**

`findForRider` sigue el patrón de `findForKitchen` con
`where rider_id = $1 and status = any($2) order by created_at asc`.
`assertRiderAssigned` consulta `select rider_id from orders where id = $1` y
tira `NotFoundException` si no hay fila o si `rider_id` no coincide — los dos
casos con el mismo mensaje, para que no se distingan.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- rider-orders`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/test/rider-orders.e2e-spec.ts
git commit -m "feat(orders): lista de pedidos del repartidor"
```

---

### Task 3: Las tres acciones del repartidor

**Files:**
- Modify: `backend/src/modules/orders/rider-orders.controller.ts`
- Test: `backend/test/rider-orders.e2e-spec.ts`

**Interfaces:**
- Consumes: `assertRiderAssigned` (Task 2), y los tres métodos que ya
  existen: `markOnTheWay(orderId, changedBy)`, `markDelivered(orderId,
  changedBy)`, `markCashCollected(orderId)`.
- Produces: `POST /rider/orders/:id/on-the-way` y `/delivered` → `OrderDto`;
  `POST /rider/orders/:id/cash-collected` → `{ ok: true }`. Los tres con
  `@HttpCode(200)`, mismos contratos que sus gemelos de
  `OrdersAdminController`.

Cada endpoint hace `assertRiderAssigned(id, request.user.sub)` y después
delega. `changedBy` es `request.user.sub`, así que
`order_status_history.changed_by_user_id` queda con el repartidor y no con un
`staff`.

**Chequear y después actuar, sin lock compartido:** entre el
`assertRiderAssigned` y la transición hay una ventana en la que el dashboard
podría reasignar el pedido a otro repartidor. No se defiende esa ventana a
propósito: lo que el chequeo evita es que un repartidor **distinto** toque un
pedido que no es suyo, no que una reasignación justo en ese milisegundo
invalide una entrega que el repartidor está físicamente haciendo. Meter el
chequeo dentro del lock de `lockForTransition` obligaría a un segundo camino
de transición en paralelo al que ya existe, por un escenario cuyo peor caso es
que una entrega real se registre.

- [ ] **Step 1: Escribir los tests que fallan**

Los tres primeros casos mutan el estado del pedido que usan, y varios de los
de abajo reusan los mismos nombres de fixture. Sembrar los pedidos por test
(o en un `beforeEach`), no una sola vez en el `beforeAll`: si comparten fila,
el resultado depende del orden en que Jest los corra.

```ts
it('marca retirado un pedido propio en ready', async () => {
  const res = await request(server)
    .post(`/rider/orders/${pedidoReady}/on-the-way`).set(auth(riderToken));
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('on_the_way');
  const [d] = await dataSource.query(
    `select picked_up_at from deliveries where order_id = $1`, [pedidoReady]);
  expect(d.picked_up_at).not.toBeNull();
});

it('marca entregado un pedido propio en camino', async () => {
  const res = await request(server)
    .post(`/rider/orders/${pedidoEnCamino}/delivered`).set(auth(riderToken));
  expect(res.body.status).toBe('delivered');
});

it('marca el efectivo cobrado de un pedido propio', async () => {
  await request(server)
    .post(`/rider/orders/${pedidoEfectivo}/cash-collected`).set(auth(riderToken)).expect(200);
  const [p] = await dataSource.query(
    `select status from payments where order_id = $1`, [pedidoEfectivo]);
  expect(p.status).toBe('approved');
});

// Review Focus 1
it.each([
  ['on-the-way', () => pedidoReady],
  ['delivered', () => pedidoEnCamino],
  ['cash-collected', () => pedidoEfectivo],
])('un repartidor no puede %s un pedido ajeno', async (accion, pedido) => {
  await request(server)
    .post(`/rider/orders/${pedido()}/${accion}`).set(auth(otroRiderToken)).expect(404);
});

// Review Focus 5
it('no puede marcar entregado un pedido que todavía está en preparación', async () => {
  await request(server)
    .post(`/rider/orders/${pedidoAccepted}/delivered`).set(auth(riderToken)).expect(409);
});

// Review Focus 3
it.each(['accept', 'reject', 'cancel'])(
  'un repartidor no puede %s por los endpoints de admin',
  async (accion) => {
    await request(server)
      .post(`/admin/orders/${pedidoReady}/${accion}`)
      .set(auth(riderToken)).send({ reason: 'x' }).expect(403);
  },
);

it('un repartidor no puede asignarse un pedido a sí mismo', async () => {
  await request(server)
    .post(`/admin/orders/${pedidoSinRider}/assign-rider`)
    .set(auth(riderToken)).send({ riderUserId: riderUserId }).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- rider-orders`
Expected: FAIL (404 en las rutas nuevas; los de 403 ya pasan desde el plan 2
y son guardas de regresión)

- [ ] **Step 3: Implementar los tres endpoints**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- rider-orders`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/rider-orders.e2e-spec.ts
git commit -m "feat(orders): el repartidor marca retirado, entregado y efectivo cobrado"
```

---

### Task 4: El repartidor en la sala de sus pedidos

**Files:**
- Modify: `backend/src/modules/realtime/orders.gateway.ts:160-171`
- Test: `backend/test/realtime-rooms.e2e-spec.ts`

**Interfaces:**
- Consumes: `socket.data.user` y el `@InjectDataSource` que el gateway ya
  tiene.
- Produces: nada nuevo hacia otros tasks — cambia el resultado de
  `subscribe:order` para el rol `rider`.

Hoy el `else if` de `handleSubscribeOrder` rechaza al `rider` en toda sala de
pedido. Pasa a consultar `orders` igual que el `customer`, pero contra
`rider_id`. Conviene una sola consulta
(`select user_id, rider_id from orders where id = $1`) y decidir con el rol
cuál de las dos columnas comparar, en vez de dos consultas distintas según la
rama. La sala `kitchen` **no** cambia: sigue siendo sólo de `admin`/`staff`,
porque la matriz le da al repartidor los propios pedidos, no el kanban.

**Hay un test que este task tiene que reemplazar, no agregar:**
`realtime-rooms.e2e-spec.ts` tiene hoy `it('un rider todavía no entra a
ninguna sala de pedido')`, que afirma lo contrario de lo que este task
implementa. Se reemplaza por los dos casos de abajo. La tabla `it.each` de
`kitchen` queda igual, con `rider → false`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('el repartidor asignado entra a la sala de su pedido', async () => {
  const socket = await connect(riderToken);
  await expect(subscribeOrder(socket, pedidoAsignado)).resolves.toMatchObject({ ok: true });
});

// Review Focus 4
it('un repartidor no entra a la sala de un pedido ajeno y no recibe sus eventos', async () => {
  const socket = await connect(otroRiderToken);
  await expect(subscribeOrder(socket, pedidoAsignado)).resolves.toMatchObject({ ok: false });
  const recibido = await raceEvent(socket, 'order:status', emitirCambioDeEstado);
  expect(recibido).toBeNull();
});
```

El caso negativo registra el listener **antes** del trigger, como el resto
del archivo.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- realtime-rooms`
Expected: FAIL (el primero da `{ ok: false }`)

- [ ] **Step 3: Implementar la rama del `rider`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- realtime-rooms`
Expected: PASS

- [ ] **Step 5: Correr la suite completa, dos veces**

Run: `npm test`
Expected: PASS — este archivo abre sockets reales y la suite arrastra
flakiness conocida entre workers en paralelo; si falla algo acá, confirmarlo
con `npx jest --runInBand` antes de tratarlo como regresión.

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/realtime-rooms.e2e-spec.ts
git commit -m "feat(realtime): el repartidor se suscribe a la sala de sus pedidos"
```
