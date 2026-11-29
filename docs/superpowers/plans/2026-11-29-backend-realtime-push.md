# Backend: tiempo real y notificaciones push — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la cocina vea cada pedido nuevo al instante (con un evento propio
para disparar la alerta sonora) y que el cliente sepa en qué estado está su
pedido con la app abierta (Socket.IO) y con la app cerrada (push de Expo), sin
tener que llamar por teléfono.

**Architecture:** Un solo punto de emisión. Todo cambio de estado de un pedido
ya pasa por `OrdersService.transition()` — salvo dos caminos que no:
`PaymentsService.refundOrder()` (que usa `lockForTransition`/`writeTransition`
directo dentro de su propia transacción) y el nacimiento de un pedido en
efectivo (un `INSERT` que ya arranca en `pending_acceptance`). Los tres
llaman a `OrderEventsService.emitStatusChanged(...)` **después** de que su
transacción commitea, y ese servicio es el único que habla con el gateway de
Socket.IO y con el servicio de push. Emitir desde dentro de la transacción
sería anunciar (y pushear, que no se puede deshacer) un cambio que todavía
puede hacer rollback.

**Tech Stack:** NestJS 11, `@nestjs/websockets` + `@nestjs/platform-socket.io`
+ `socket.io` (servidor), `socket.io-client` (sólo tests), `fetch` nativo de
Node 22 contra la API HTTP de Expo (sin `expo-server-sdk`, mismo criterio que
el cliente de Mercado Pago del plan 2), `@nestjs/schedule` (ya instalado),
Jest + Supertest.

**Spec:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

**Planes previos:** `docs/superpowers/plans/2026-11-27-backend-base-auth-catalogo.md`
(auth, catálogo, zonas, configuración del local) y
`docs/superpowers/plans/2026-11-28-backend-pricing-pedidos-pagos.md`
(precios, pedidos, pagos). Los dos están implementados y mergeados en `main`.
Este es el "plan 3" que ambos anticipan como fuera de su alcance.

## Global Constraints

- **Un solo punto de emisión.** `OrderEventsService` es el único código que
  emite por socket o manda push. Ningún controller, ningún otro service,
  emite por su cuenta.
- **Se emite después del commit, nunca dentro de la transacción.** Un push no
  se puede desenviar: anunciar un cambio que después hace rollback es peor
  que anunciarlo tarde.
- **Un fallo de push o de socket nunca rompe el flujo del pedido.** El cambio
  de estado ya está commiteado; el efecto secundario se loguea y se sigue.
  Nunca se propaga la excepción hacia el caller.
- **`transition()` sigue siendo el único que escribe `orders.status`** (plan 2,
  Task 6/10). Este plan no lo toca: sólo agrega una llamada después de su
  transacción.
- **Autorización de salas, del lado del servidor, nunca del cliente.** Un
  cliente no puede unirse a la sala de un pedido ajeno aunque adivine el id;
  la sala `kitchen` es sólo de `admin` y `staff` (la matriz de permisos del
  diseño deja al `rider` fuera del kanban).
- **El mismo JWT que la API HTTP**, verificado con el mismo código: un solo
  `verifyAccessToken` compartido entre `RolesGuard` y el gateway, para que no
  puedan divergir dos copias de lógica de seguridad.
- **Dinero: no aplica acá** — este plan no toca ninguna columna monetaria.
- **Fuera de alcance, a propósito:** los *push receipts* de Expo (endpoint
  `getReceipts`). La doc de Expo dice que hay que chequearlos, pero su valor
  práctico principal — enterarse de que un token murió — ya llega de forma
  sincrónica en el *ticket* (`DeviceNotRegistered`), que sí manejamos. El
  subsistema de receipts (guardar ids de ticket, un job 15 minutos después,
  reintentos con backoff) es un plan aparte si alguna vez hace falta.
- **Fuera de alcance, a propósito:** la app móvil y el dashboard. Este plan
  deja el servidor listo; los clientes son otros proyectos.
- **Prerrequisito operativo, no de código:** el push no llega a un teléfono
  real hasta que existan las credenciales APNs y FCM y un build con EAS (está
  en "Prerrequisitos de acceso" del diseño). Este plan se testea entero
  contra un doble de la API de Expo: que la suite pase en verde no prueba que
  una notificación haya llegado a un dispositivo.
- **Nota de deuda preexistente (no se arregla acá):** `main.ts` hace
  `app.listen(port, '0.0.0.0')`, y Socket.IO viaja sobre ese mismo servidor
  HTTP. El diseño dice "sin puertos abiertos … detrás de Cloudflare Tunnel",
  que sólo necesita `127.0.0.1`. Es del plan 1 y cambiarlo puede romper cómo
  se prueba hoy desde un teléfono en la LAN, así que queda señalado, no
  tocado.

## Review Focus

1. **Un cliente adivinando el id de un pedido ajeno.** `subscribe:order` con
   el id de otro: no se une, no recibe nada, y no se le confirma que el id
   exista. Es el equivalente en socket de la regla 404-no-403 del plan 2.
   Test en Task 2.
2. **Una cancelación por reembolso no emite.** `refundOrder` es el único
   camino que no pasa por `transition()`: la implementación obvia (enganchar
   sólo en `transition()`) deja al cliente sin aviso justo cuando le
   devolvieron la plata. Test en Task 3.
3. **Un pedido en efectivo nace sin avisarle a la cocina.** Nace con un
   `INSERT` en `pending_acceptance`, sin pasar por `transition()`: si sólo se
   engancha ahí, la cocina nunca escucha la alerta del pedido que más rápido
   tiene que cocinar. Test en Task 3.
4. **Expo caído, lento o devolviendo basura.** El pedido ya cambió de estado:
   el push falla, se loguea, y el `POST /admin/orders/:id/accept` igual
   responde 200. Test en Task 6.
5. **Un empleado dado de baja con el socket abierto.** La API HTTP revalida la
   lista blanca en cada request, pero un socket se chequea una vez al
   conectar: sin algo más, un empleado despedido sigue viendo el kanban en
   vivo hasta que cierre la pestaña. Test en Task 2.

---

## Estructura de archivos

Sólo lo que este plan crea o modifica.

```
backend/
├── package.json                  # + @nestjs/websockets, @nestjs/platform-socket.io,
│                                 #   socket.io; dev: socket.io-client
├── .env.example                  # + EXPO_ACCESS_TOKEN (opcional, ver Task 5)
├── src/
│   ├── main.ts                   # + useWebSocketAdapter(new IoAdapter(app))
│   ├── app.module.ts             # + RealtimeModule, NotificationsModule
│   ├── config/env.ts             # + EXPO_ACCESS_TOKEN
│   ├── common/
│   │   ├── access-token.ts       # verifyAccessToken compartido (extraído de RolesGuard)
│   │   └── roles.guard.ts        # usa el helper extraído, sin cambio de comportamiento
│   └── modules/
│       ├── realtime/
│       │   ├── realtime.module.ts
│       │   ├── orders.gateway.ts        # conexión, salas, autorización, kick de bajas
│       │   └── order-events.service.ts  # el ÚNICO emisor (sockets + push)
│       ├── notifications/
│       │   ├── notifications.module.ts
│       │   ├── expo-push.client.ts      # EXPO_PUSH_CLIENT + impl sobre fetch
│       │   ├── order-push.service.ts    # a quién, con qué texto, y la higiene de tokens
│       │   └── device-tokens.controller.ts  # POST /device-tokens
│       ├── orders/
│       │   ├── orders.service.ts        # + 2 llamadas a emitStatusChanged
│       │   └── orders.module.ts         # + import de RealtimeModule
│       └── payments/
│           └── payments.service.ts      # + 1 llamada a emitStatusChanged
└── test/
    ├── realtime-connection.e2e-spec.ts
    ├── realtime-rooms.e2e-spec.ts
    ├── realtime-events.e2e-spec.ts
    ├── device-tokens.e2e-spec.ts
    ├── expo-push-client.e2e-spec.ts
    └── order-push.e2e-spec.ts
```

**Decisión de wiring (por qué no hay `forwardRef` en este plan):** el gateway
necesita saber de quién es un pedido para autorizar la sala, y `OrdersService`
necesita emitir — eso pide un ciclo `OrdersModule ⟷ RealtimeModule` como el
que el plan 2 tuvo que resolver con `forwardRef` entre orders y payments.
Se evita de entrada: el gateway **no** inyecta `OrdersService`, hace su propia
consulta angosta (`select user_id from orders where id = $1`) vía
`@InjectDataSource`. Así `RealtimeModule` sólo importa `AuthModule` (por
`StaffWhitelistService`) y `OrdersModule`/`PaymentsModule` importan
`RealtimeModule` en una sola dirección, sin ciclo.

---

### Task 1: Verificación de token compartida y gateway autenticado

**Files:**
- Create: `backend/src/common/access-token.ts`
- Modify: `backend/src/common/roles.guard.ts` (usar el helper, sin cambiar comportamiento)
- Create: `backend/src/modules/realtime/realtime.module.ts`
- Create: `backend/src/modules/realtime/orders.gateway.ts`
- Modify: `backend/src/main.ts` (`useWebSocketAdapter`)
- Modify: `backend/src/app.module.ts` (importar `RealtimeModule`)
- Modify: `backend/package.json` (dependencias)
- Test: `backend/test/realtime-connection.e2e-spec.ts`

**Interfaces:**
- Consumes: `AccessTokenPayload` y `StaffWhitelistService.resolveRole(email)`
  (plan 1), `loadEnv().JWT_SECRET`.
- Produces: `verifyAccessToken(token: string, secret: string): AccessTokenPayload`
  (tira `UnauthorizedException` si el token no verifica) y `OrdersGateway`, que
  deja en cada socket conectado `socket.data.user: AccessTokenPayload`.
  Task 2 y Task 3 construyen sobre `OrdersGateway`.

- [ ] **Step 1: Instalar las dependencias y enganchar el adapter**

Run: `cd backend && npm install @nestjs/websockets @nestjs/platform-socket.io socket.io && npm install --save-dev socket.io-client`
Elegir versiones de la misma generación que `@nestjs/core@^11` (igual que la
decisión de `@nestjs/schedule` en el plan 2: si la línea mayor de un paquete de
Nest salta a 12, usar la anterior, alineada con 11).
En `main.ts`, después de crear la app: `app.useWebSocketAdapter(new IoAdapter(app))`.

- [ ] **Step 2: Escribir los tests que fallan**

```ts
// test/realtime-connection.e2e-spec.ts
// `app.listen(0)` es obligatorio acá: socket.io-client necesita un puerto real,
// no alcanza el handle en memoria que usa supertest en el resto de la suite.
it('un cliente con un JWT válido se conecta', async () => {
  const socket = await connect(customerToken);
  expect(socket.connected).toBe(true);
});

it('sin token no se conecta', async () => {
  await expect(connect(undefined)).rejects.toThrow();
});

it('con un token que no verifica no se conecta', async () => {
  await expect(connect('no-es-un-jwt')).rejects.toThrow();
});

it('un token firmado con otro secreto no se conecta', async () => {
  const ajeno = jwt.sign({ sub: 'x', email: 'x@x.com', role: 'customer' }, 'otro-secreto');
  await expect(connect(ajeno)).rejects.toThrow();
});

// Mismo criterio que RolesGuard: un rol que no es customer revalida la lista
// blanca, y una baja pierde el acceso en el acto.
it('un staff dado de baja no se conecta aunque su JWT siga vigente', async () => {
  await dataSource.query(
    `update staff_allowed_emails set active = false where email = $1`,
    [staffEmail],
  );
  await expect(connect(staffToken)).rejects.toThrow();
});

it('un customer no paga la consulta extra a la lista blanca', async () => {
  const spy = jest.spyOn(whitelist, 'resolveRole');
  const socket = await connect(customerToken);
  expect(socket.connected).toBe(true);
  expect(spy).not.toHaveBeenCalled();
});
```

- [ ] **Step 3: Correr los tests y verificar que fallan**

Run: `npm test -- realtime-connection`
Expected: FAIL — no hay gateway todavía.

- [ ] **Step 4: Extraer `verifyAccessToken` y refactorizar `RolesGuard`**

`src/common/access-token.ts` exporta `verifyAccessToken(token, secret)`: el
mismo `jwt.verify` + cast que hoy vive dentro de `RolesGuard.verifyToken`,
con el mismo `UnauthorizedException` y el mismo mensaje. `RolesGuard` pasa a
llamarlo; su comportamiento observable no cambia (los tests de auth del plan 1
tienen que seguir pasando sin tocarlos). El punto del refactor es que el
gateway no tenga su propia copia de la verificación.

- [ ] **Step 5: Implementar `OrdersGateway.handleConnection`**

`@WebSocketGateway({ cors: { origin: true } })`. En `handleConnection(socket)`:
lee el token de `socket.handshake.auth.token`, lo verifica con
`verifyAccessToken`, y si el rol no es `customer` revalida
`StaffWhitelistService.resolveRole(email)`; cualquier fallo ⇒
`socket.disconnect(true)` sin dejar nada en `socket.data`. En el camino felíz
guarda `socket.data.user = payload`.

- [ ] **Step 6: Correr los tests y verificar que pasan**

Run: `npm test -- realtime-connection && npm test -- auth`
Expected: PASS en los dos (el segundo confirma que el refactor de `RolesGuard`
no cambió nada).

- [ ] **Step 7: Correr la suite completa y commitear**

Run: `npm test`

```bash
git add backend/package.json backend/package-lock.json backend/src backend/test
git commit -m "feat(realtime): gateway de Socket.IO con autenticación por JWT"
```

---

### Task 2: Salas, autorización y baja de personal en vivo

**Files:**
- Modify: `backend/src/modules/realtime/orders.gateway.ts`
- Test: `backend/test/realtime-rooms.e2e-spec.ts`

**Interfaces:**
- Consumes: `socket.data.user` (Task 1), `StaffWhitelistService` (plan 1),
  `@InjectDataSource` para la consulta de pertenencia.
- Produces: los mensajes entrantes `subscribe:order` (payload
  `{ orderId: string }`) y `subscribe:kitchen`, los nombres de sala
  `order:<orderId>` y `kitchen`, y
  `OrdersGateway.disconnectRevokedStaff(): Promise<number>` (devuelve cuántos
  sockets desconectó), que Task 3 no usa pero el `@Cron` de este task sí.

Reglas de autorización, de la matriz de permisos del diseño:

| Sala | Quién entra |
|---|---|
| `order:<id>` | el `customer` dueño del pedido, o `admin`/`staff` |
| `kitchen` | sólo `admin` y `staff` |

**Por qué el `rider` no entra a ninguna de las dos** (decisión, no omisión):
la matriz del diseño le da al repartidor sólo "los propios" pedidos, y las
pantallas de repartidor son de fase 2 — no hay cliente que necesite esto
todavía. Dejarlo entrar a cualquier sala de pedido sería construir hoy una
fuga que después hay que cerrar; es además la misma fuga que el plan 2 dejó
anotada en su revisión final del lado HTTP (un `rider` puede hacer
`GET /orders/:id` de cualquier pedido). Cuando la fase 2 traiga las pantallas,
las dos se arreglan juntas con la misma regla de "sólo los propios".

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/realtime-rooms.e2e-spec.ts
it('el dueño se une a la sala de su pedido', async () => {
  const socket = await connect(customerToken);
  await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: true });
});

// Review Focus 1
it('otro cliente no se une a la sala de un pedido ajeno', async () => {
  const socket = await connect(otroClienteToken);
  await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: false });
  // y no recibe nada de ese pedido
  const recibido = await raceEvent(socket, 'order:status', emitirCambioDeEstado);
  expect(recibido).toBeNull();
});

it('staff se une a la sala de cualquier pedido', async () => {
  const socket = await connect(staffToken);
  await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: true });
});

it('un rider todavía no entra a ninguna sala de pedido', async () => {
  const socket = await connect(riderToken);
  await expect(subscribeOrder(socket, orderId)).resolves.toMatchObject({ ok: false });
});

it('un pedido que no existe no abre sala', async () => {
  const socket = await connect(customerToken);
  await expect(subscribeOrder(socket, randomUUID())).resolves.toMatchObject({ ok: false });
});

it.each([
  ['admin', () => adminToken, true],
  ['staff', () => staffToken, true],
  ['customer', () => customerToken, false],
  ['rider', () => riderToken, false],
])('kitchen: %s → %s', async (_rol, token, esperado) => {
  const socket = await connect(token());
  await expect(subscribeKitchen(socket)).resolves.toMatchObject({ ok: esperado });
});

// Review Focus 5
it('un staff dado de baja con el socket abierto es desconectado', async () => {
  const socket = await connect(staffToken);
  await subscribeKitchen(socket);
  await dataSource.query(
    `update staff_allowed_emails set active = false where email = $1`, [staffEmail]);
  expect(await gateway.disconnectRevokedStaff()).toBe(1);
  await waitFor(() => expect(socket.connected).toBe(false));
});

it('no desconecta a los clientes ni al personal vigente', async () => {
  const cliente = await connect(customerToken);
  const staff = await connect(staffToken);
  expect(await gateway.disconnectRevokedStaff()).toBe(0);
  expect(cliente.connected).toBe(true);
  expect(staff.connected).toBe(true);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- realtime-rooms`
Expected: FAIL

- [ ] **Step 3: Implementar los handlers de suscripción**

`@SubscribeMessage('subscribe:order')`: con `socket.data.user`, si el rol es
`customer` consulta `select user_id from orders where id = $1` y exige que
coincida con `user.sub`; cualquier otro rol entra sin esa consulta. Un pedido
inexistente responde lo mismo que uno ajeno — no se distingue, por la misma
razón que el plan 2 devuelve 404 y no 403. Devuelve un ack
`{ ok: boolean }` y, cuando es `true`, `socket.join('order:' + orderId)`.
`@SubscribeMessage('subscribe:kitchen')`: entra sólo si el rol es `admin` o
`staff`; mismo ack.

- [ ] **Step 4: Implementar `disconnectRevokedStaff` y su `@Cron`**

Recorre los sockets conectados cuyo `socket.data.user.role !== 'customer'`,
revalida cada email con `StaffWhitelistService.resolveRole` y desconecta los
que ya no están activos; devuelve cuántos desconectó. Un `@Cron` cada minuto
lo llama y nada más (igual que `OrderExpiryService` en el plan 2: el reloj no
se testea, el método sí).

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- realtime-rooms`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/realtime backend/test/realtime-rooms.e2e-spec.ts
git commit -m "feat(realtime): salas por pedido y cocina con autorización por rol"
```

---

### Task 3: El único emisor, enganchado en los tres caminos

**Files:**
- Create: `backend/src/modules/realtime/order-events.service.ts`
- Modify: `backend/src/modules/realtime/orders.gateway.ts` (`emitToOrder`, `emitToKitchen`)
- Modify: `backend/src/modules/realtime/realtime.module.ts` (proveer y exportar)
- Modify: `backend/src/modules/orders/orders.service.ts` (2 llamadas)
- Modify: `backend/src/modules/orders/orders.module.ts` (importar `RealtimeModule`)
- Modify: `backend/src/modules/payments/payments.service.ts` (1 llamada)
- Modify: `backend/src/modules/payments/payments.module.ts` (importar `RealtimeModule`)
- Test: `backend/test/realtime-events.e2e-spec.ts`

**Interfaces:**
- Consumes: `OrderDto` (plan 2, Task 4) y dos métodos que este task agrega al
  gateway de Task 1/2 para que `OrderEventsService` sea el único que los use:
  `OrdersGateway.emitToOrder(orderId: string, event: string, payload: unknown): void`
  y `OrdersGateway.emitToKitchen(event: string, payload: unknown): void`.
- Produces: `OrderEventsService.emitStatusChanged(order: OrderDto, customerUserId: string): Promise<void>`,
  y los eventos salientes:

| Evento | Sala | Cuándo |
|---|---|---|
| `order:status` | `order:<id>` | en todo cambio de estado |
| `kitchen:order-new` | `kitchen` | cuando el estado pasa a `pending_acceptance` |
| `kitchen:order-updated` | `kitchen` | en cualquier otro cambio |

Payload de los tres: el `OrderDto` completo. El cliente de cocina usa
`kitchen:order-new` para la alerta sonora y `kitchen:order-updated` para
refrescar o sacar del tablero un pedido que llegó a un estado terminal.

Los tres puntos de llamada, todos **después** del commit de su transacción.
En los tres, `emitStatusChanged` necesita el `userId` del dueño del pedido
además del DTO — y los tres ya tienen esa fila completa disponible, de un
`select`/`loadOrderDto` que corrió ANTES de descartar `userId` para devolver
el DTO público:

1. `OrdersService.transition()` — ya hace
   `const order = await this.loadOrderDto(orderId); const { userId, ...dto } = order!;`
   antes de `return dto`. Llamar a `emitStatusChanged(dto, userId)` con esas
   mismas dos variables, antes del `return`.
2. `OrdersService.createOrder()` — en el camino de efectivo, que nace en
   `pending_acceptance` sin pasar por `transition()`. `userId` ya es un
   parámetro del propio método.
3. `PaymentsService.refundOrder()` — después de su transacción, que usa
   `lockForTransition`/`writeTransition` directo y por eso nunca pasa por
   `transition()`. Mismo patrón que el punto 1: desestructurar `userId` del
   resultado de `loadOrderDto` en vez de descartarlo.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/realtime-events.e2e-spec.ts
it('aceptar un pedido emite a la sala del pedido y a cocina', async () => {
  const cliente = await connectAndSubscribeOrder(customerToken, orderId);
  const cocina = await connectAndSubscribeKitchen(staffToken);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  await expect(nextEvent(cliente, 'order:status')).resolves.toMatchObject({ id: orderId, status: 'accepted' });
  await expect(nextEvent(cocina, 'kitchen:order-updated')).resolves.toMatchObject({ status: 'accepted' });
});

// Review Focus 3
it('un pedido en efectivo recién creado emite kitchen:order-new', async () => {
  const cocina = await connectAndSubscribeKitchen(staffToken);
  const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoEfectivo());
  await expect(nextEvent(cocina, 'kitchen:order-new')).resolves.toMatchObject({
    id: res.body.id, status: 'pending_acceptance',
  });
});

it('un pedido de Mercado Pago no emite a cocina hasta que el pago se aprueba', async () => {
  const cocina = await connectAndSubscribeKitchen(staffToken);
  const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoMercadoPago());
  expect(await raceEvent(cocina, 'kitchen:order-new', noop)).toBeNull();
  await entregarWebhookAprobado(res.body.id);
  await expect(nextEvent(cocina, 'kitchen:order-new')).resolves.toMatchObject({
    id: res.body.id, status: 'pending_acceptance',
  });
});

// Review Focus 2
it('cancelar un pedido pago (que reembolsa) también emite', async () => {
  const cliente = await connectAndSubscribeOrder(customerToken, orderPagoId);
  const cocina = await connectAndSubscribeKitchen(staffToken);
  await request(server).post(`/admin/orders/${orderPagoId}/cancel`)
    .set(auth(adminToken)).send({ reason: 'Sin stock' }).expect(200);
  await expect(nextEvent(cliente, 'order:status')).resolves.toMatchObject({ status: 'cancelled' });
  await expect(nextEvent(cocina, 'kitchen:order-updated')).resolves.toMatchObject({ status: 'cancelled' });
});

it('la expiración por el job también emite', async () => {
  const cliente = await connectAndSubscribeOrder(customerToken, pendingPaymentId);
  await expiry.expireStalePendingPayments(new Date());
  await expect(nextEvent(cliente, 'order:status')).resolves.toMatchObject({ status: 'expired' });
});

it('la sala de un pedido no recibe eventos de otro', async () => {
  const cliente = await connectAndSubscribeOrder(customerToken, orderId);
  await request(server).post(`/admin/orders/${otroOrderId}/accept`).set(auth(staffToken)).expect(200);
  expect(await raceEvent(cliente, 'order:status', noop)).toBeNull();
});

it('un gateway caído no rompe la transición', async () => {
  jest.spyOn(gateway, 'emitToOrder').mockImplementation(() => { throw new Error('socket roto'); });
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
  expect(o.status).toBe('accepted');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- realtime-events`
Expected: FAIL

- [ ] **Step 3: Implementar `OrderEventsService.emitStatusChanged`**

Emite los tres eventos de la tabla de arriba a través de `OrdersGateway`.
Todo el cuerpo va envuelto en un `try/catch` que loguea y no propaga: el
cambio de estado ya está commiteado y un socket roto no puede volverlo atrás
(lo afirma el último test).

- [ ] **Step 4: Enganchar los tres puntos de llamada**

En los tres casos la llamada va después del commit, con el `OrderDto` y el
`userId` del dueño ya disponibles sin una consulta nueva (ver el detalle de
cada uno en el bloque de arriba — los tres ya tienen esa fila cargada antes
de armar el DTO que devuelven). `refundOrder` (`PaymentsService`) usa el
mismo patrón que `transition()`: desestructura `userId` del resultado de
`loadOrderDto` en vez de descartarlo, y lo pasa junto con el DTO.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- realtime-events`
Expected: PASS

- [ ] **Step 6: Correr la suite completa**

Run: `npm test`
Expected: PASS — este task toca `orders.service.ts` y `payments.service.ts`,
los dos archivos más cubiertos del plan 2; sus specs tienen que seguir verdes
sin tocarlas.

- [ ] **Step 7: Commit**

```bash
git add backend/src backend/test/realtime-events.e2e-spec.ts
git commit -m "feat(realtime): emisión de cambios de estado desde los tres caminos"
```

---

### Task 4: Registro del token de push del dispositivo

**Files:**
- Create: `backend/src/modules/notifications/device-tokens.controller.ts`
- Create: `backend/src/modules/notifications/notifications.module.ts`
  (`imports: [AuthModule]`, mismo patrón que `OrdersModule`/`PaymentsModule`
  para obtener `RolesGuard`)
- Modify: `backend/src/app.module.ts` (importar `NotificationsModule`)
- Test: `backend/test/device-tokens.e2e-spec.ts`

**Interfaces:**
- Consumes: entidad `DeviceToken` (plan 1: `userId`, `expoPushToken` unique,
  `platform` enum `ios|android`, `active`, `createdAt`), `RolesGuard`
  (`AuthModule`).
- Produces: `POST /device-tokens` con body
  `{ expoPushToken: string; platform: 'ios' | 'android' }`, que responde el
  `DeviceTokenDto = { id, platform, active }`.

Decisión: el upsert va por `expo_push_token` (la columna unique), no por
usuario, y hace tres cosas de una: reactiva un token dado de baja, y lo
**reapunta al usuario actual** si el mismo teléfono inicia sesión con otra
cuenta (pasa de verdad: un teléfono compartido). Validación del formato: sólo
el prefijo `ExponentPushToken[` y el `]` de cierre — la doc de Expo no define
una gramática ni un largo, así que un regex más estricto sería inventado.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/device-tokens.e2e-spec.ts
it('registra el token de un cliente', async () => {
  const res = await request(server).post('/device-tokens').set(auth(customerToken))
    .send({ expoPushToken: TOKEN_A, platform: 'android' });
  expect(res.status).toBe(201);
  const [row] = await dataSource.query(
    `select user_id, platform, active from device_tokens where expo_push_token = $1`, [TOKEN_A]);
  expect(row).toMatchObject({ user_id: customerId, platform: 'android', active: true });
});

it('registrar dos veces el mismo token no duplica la fila', async () => {
  await registrar(customerToken, TOKEN_A);
  await registrar(customerToken, TOKEN_A);
  const rows = await dataSource.query(
    `select id from device_tokens where expo_push_token = $1`, [TOKEN_A]);
  expect(rows).toHaveLength(1);
});

it('un token dado de baja vuelve a quedar activo al re-registrarse', async () => {
  await registrar(customerToken, TOKEN_A);
  await dataSource.query(
    `update device_tokens set active = false where expo_push_token = $1`, [TOKEN_A]);
  await registrar(customerToken, TOKEN_A);
  const [row] = await dataSource.query(
    `select active from device_tokens where expo_push_token = $1`, [TOKEN_A]);
  expect(row.active).toBe(true);
});

it('el mismo teléfono con otra cuenta reapunta el token al usuario nuevo', async () => {
  await registrar(customerToken, TOKEN_A);
  await registrar(otroClienteToken, TOKEN_A);
  const rows = await dataSource.query(
    `select user_id from device_tokens where expo_push_token = $1`, [TOKEN_A]);
  expect(rows).toHaveLength(1);
  expect(rows[0].user_id).toBe(otroClienteId);
});

it.each([
  ['vacío', ''],
  ['sin el prefijo de Expo', 'abc123'],
  ['sin cerrar el corchete', 'ExponentPushToken[abc'],
])('rechaza un token %s', async (_caso, token) => {
  await request(server).post('/device-tokens').set(auth(customerToken))
    .send({ expoPushToken: token, platform: 'ios' }).expect(400);
});

it('rechaza una plataforma que no existe', async () => {
  await request(server).post('/device-tokens').set(auth(customerToken))
    .send({ expoPushToken: TOKEN_A, platform: 'windows-phone' }).expect(400);
});

it('sin token de acceso es 401', async () => {
  await request(server).post('/device-tokens').send({}).expect(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- device-tokens`
Expected: FAIL

- [ ] **Step 3: Implementar `DeviceTokensController`**

`@UseGuards(RolesGuard)` sin `@Roles(...)` (cualquier usuario autenticado
registra su propio dispositivo), validación del body a mano como en el resto
del proyecto, y un `insert ... on conflict (expo_push_token) do update set
user_id = excluded.user_id, platform = excluded.platform, active = true`.
`userId` sale de `request.user.sub`, nunca del body.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- device-tokens`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/notifications backend/src/app.module.ts backend/test/device-tokens.e2e-spec.ts
git commit -m "feat(notifications): registro del token de push del dispositivo"
```

---

### Task 5: Cliente HTTP de Expo detrás de un token de inyección

**Files:**
- Create: `backend/src/modules/notifications/expo-push.client.ts`
- Modify: `backend/src/modules/notifications/notifications.module.ts`
- Modify: `backend/src/config/env.ts` (`EXPO_ACCESS_TOKEN`)
- Modify: `backend/.env.example`
- Test: `backend/test/expo-push-client.e2e-spec.ts`

**Interfaces:**
- Produces el puerto que Task 6 consume, con el token de inyección que los
  tests sobreescriben (mismo patrón que `MERCADO_PAGO_CLIENT` y
  `GOOGLE_OAUTH_CLIENT`):

```ts
export const EXPO_PUSH_CLIENT = 'EXPO_PUSH_CLIENT';

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: 'default' | null;
}
export interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  /** `DeviceNotRegistered`, `MessageTooBig`, `MessageRateExceeded`, … */
  error?: string;
}
export interface ExpoPushClient {
  /** Devuelve un ticket por mensaje, en el mismo orden. */
  send(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]>;
}
```

Contrato de la API, verificado contra la doc vigente de Expo (no inferido):
`POST https://exp.host/--/api/v2/push/send`, `Content-Type: application/json`,
body = array de **hasta 100** mensajes, respuesta
`{ data: [ { status: 'ok', id } | { status: 'error', message, details: { error } } ] }`
con HTTP 200 incluso cuando un mensaje individual falló, y fallo de request
completo como 4xx/5xx con `{ errors: [{ code, message }] }`. La API no pide
autenticación por defecto; `EXPO_ACCESS_TOKEN` es opcional y sólo hace falta
si en el dashboard de Expo se activa la seguridad reforzada, en cuyo caso va
como `Authorization: Bearer <token>`. `EXPO_ACCESS_TOKEN` se valida como
string opcional en `env.ts` (puede faltar).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/expo-push-client.e2e-spec.ts
// Mismo patrón que mercado-pago-client.e2e-spec.ts: corre el cliente real con
// `fetch` mockeado y mira el request de verdad.
it('manda el body y los headers que documenta Expo', async () => {
  fetchMock.mockResolvedValue(okResponse([{ status: 'ok', id: 't-1' }]));
  await client.send([{ to: TOKEN_A, title: 'T', body: 'B', sound: 'default' }]);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://exp.host/--/api/v2/push/send');
  expect(init.headers['content-type']).toBe('application/json');
  expect(JSON.parse(init.body)).toEqual([
    { to: TOKEN_A, title: 'T', body: 'B', sound: 'default' },
  ]);
});

it('mapea un ticket de error con su código', async () => {
  fetchMock.mockResolvedValue(okResponse([
    { status: 'error', message: 'no registrado', details: { error: 'DeviceNotRegistered' } },
  ]));
  const [ticket] = await client.send([mensaje(TOKEN_A)]);
  expect(ticket).toMatchObject({ status: 'error', error: 'DeviceNotRegistered' });
});

it('parte en lotes de 100 y respeta el orden de los tickets', async () => {
  fetchMock
    .mockResolvedValueOnce(okResponse(ticketsOk(100)))
    .mockResolvedValueOnce(okResponse(ticketsOk(20)));
  const tickets = await client.send(mensajes(120));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toHaveLength(100);
  expect(tickets).toHaveLength(120);
});

it('un fallo de request completo tira', async () => {
  fetchMock.mockResolvedValue(errorResponse(400, { errors: [{ code: 'PUSH_TOO_MANY_NOTIFICATIONS', message: 'x' }] }));
  await expect(client.send([mensaje(TOKEN_A)])).rejects.toThrow(/PUSH_TOO_MANY_NOTIFICATIONS/);
});

it('manda el Authorization sólo si hay EXPO_ACCESS_TOKEN', async () => {
  fetchMock.mockResolvedValue(okResponse([{ status: 'ok', id: 't-1' }]));
  await clientSinToken.send([mensaje(TOKEN_A)]);
  expect(fetchMock.mock.calls[0][1].headers.authorization).toBeUndefined();
  await clientConToken.send([mensaje(TOKEN_A)]);
  expect(fetchMock.mock.calls[1][1].headers.authorization).toBe('Bearer expo-token-de-prueba');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- expo-push-client`
Expected: FAIL

- [ ] **Step 3: Implementar `ExpoPushHttpClient`**

Sobre `fetch` nativo, sin SDK (mismo criterio que el cliente de Mercado Pago:
la superficie que usamos es una sola llamada y conviene verla entera). Parte
`messages` en lotes de 100, concatena los tickets en orden, y mapea
`details.error` del response a `ticket.error`. Un response no-OK tira un
`Error` que incluye el `code` del primer elemento de `errors`.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- expo-push-client`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/.env.example backend/test/expo-push-client.e2e-spec.ts
git commit -m "feat(notifications): cliente HTTP de push de Expo sobre fetch"
```

---

### Task 6: Push al cliente en cada cambio de estado

**Files:**
- Create: `backend/src/modules/notifications/order-push.service.ts`
- Modify: `backend/src/modules/notifications/notifications.module.ts` (exportar)
- Modify: `backend/src/modules/realtime/order-events.service.ts` (llamarlo)
- Modify: `backend/src/modules/realtime/realtime.module.ts` (importar `NotificationsModule`)
- Test: `backend/test/order-push.e2e-spec.ts`

**Interfaces:**
- Consumes: `ExpoPushClient` (Task 5), `OrderDto` (plan 2), entidad
  `DeviceToken` (plan 1).
- Produces: `OrderPushService.notifyStatusChanged(order: OrderDto, customerUserId: string): Promise<void>`,
  llamado desde `OrderEventsService.emitStatusChanged` — así el único punto de
  emisión del plan vale también para el push, no sólo para los sockets.

Copy exacto por estado (el texto es un valor que el implementador no puede
inventar; los estados que no están en la tabla **no** generan push):

| Estado | Título | Cuerpo |
|---|---|---|
| `pending_acceptance` | `Recibimos tu pago` | `Tu pedido está esperando que la pizzería lo confirme.` |
| `accepted` | `¡Tu pedido está en marcha!` | `Ya lo estamos preparando.` |
| `on_the_way` | `Tu pedido salió para allá` | `Llega en {etaMinMinutes} a {etaMaxMinutes} minutos.` |
| `delivered` | `¡Que lo disfrutes!` | `Tu pedido fue entregado.` |
| `rejected` | `No pudimos tomar tu pedido` | `La pizzería no pudo aceptarlo. Si pagaste, te devolvemos la plata.` |
| `cancelled` | `Tu pedido fue cancelado` | `Si ya habías pagado, te devolvemos la plata.` |
| `expired` | `Tu pedido venció` | `No llegó el pago en 30 minutos. Podés volver a pedir cuando quieras.` |

`ready` no manda push a propósito: al cliente le importa cuando sale, no
cuando está sobre el mostrador, y un push de más por pedido es lo que hace
que la gente apague las notificaciones.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/order-push.e2e-spec.ts
it('manda push al dueño del pedido con el copy del estado', async () => {
  await registrarToken(customerToken, TOKEN_A);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0][0]).toEqual([
    expect.objectContaining({
      to: TOKEN_A,
      title: '¡Tu pedido está en marcha!',
      body: 'Ya lo estamos preparando.',
      data: { orderId },
    }),
  ]);
});

it('el cuerpo de "en camino" lleva el ETA del pedido', async () => {
  await registrarToken(customerToken, TOKEN_A);
  await moverA(orderId, 'on-the-way');
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0][0][0].body).toBe('Llega en 30 a 45 minutos.');
});

it('no manda push en un estado que no está en la tabla', async () => {
  await registrarToken(customerToken, TOKEN_A);
  await request(server).post(`/admin/orders/${orderId}/ready`).set(auth(staffToken)).expect(200);
  await esperarUnPoco();
  expect(send).not.toHaveBeenCalled();
});

it('un cliente sin dispositivos registrados no genera ninguna llamada', async () => {
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  await esperarUnPoco();
  expect(send).not.toHaveBeenCalled();
});

it('manda a todos los dispositivos activos del dueño, y a ningún otro', async () => {
  await registrarToken(customerToken, TOKEN_A);
  await registrarToken(customerToken, TOKEN_B);
  await registrarToken(otroClienteToken, TOKEN_C);
  await dataSource.query(`update device_tokens set active = false where expo_push_token = $1`, [TOKEN_B]);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0][0].map((m) => m.to)).toEqual([TOKEN_A]);
});

it('un ticket DeviceNotRegistered da de baja ese token', async () => {
  await registrarToken(customerToken, TOKEN_A);
  send.mockResolvedValue([
    { status: 'error', error: 'DeviceNotRegistered', message: 'no registrado' },
  ]);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  await waitFor(async () => {
    const [row] = await dataSource.query(
      `select active from device_tokens where expo_push_token = $1`, [TOKEN_A]);
    expect(row.active).toBe(false);
  });
});

it('otros errores de ticket no dan de baja el token', async () => {
  await registrarToken(customerToken, TOKEN_A);
  send.mockResolvedValue([{ status: 'error', error: 'MessageRateExceeded', message: 'x' }]);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  await esperarUnPoco();
  const [row] = await dataSource.query(
    `select active from device_tokens where expo_push_token = $1`, [TOKEN_A]);
  expect(row.active).toBe(true);
});

// Review Focus 4
it('Expo caído no rompe el cambio de estado', async () => {
  await registrarToken(customerToken, TOKEN_A);
  send.mockRejectedValue(new Error('exp.host no responde'));
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
  expect(o.status).toBe('accepted');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- order-push`
Expected: FAIL

- [ ] **Step 3: Implementar `OrderPushService.notifyStatusChanged`**

Busca el copy del estado en la tabla; si no está, no hace nada. Lee los
`device_tokens` activos del dueño del pedido; sin tokens, no hace nada.
Arma un `ExpoPushMessage` por token (con `data: { orderId }`, para que la app
abra el seguimiento al tocar la notificación) y llama a `ExpoPushClient.send`.
Recorre los tickets devueltos y, por cada uno con
`error === 'DeviceNotRegistered'`, pone `active = false` en ese token — es lo
que la doc de Expo indica hacer y para lo que existe esa columna.
Todo el cuerpo va envuelto en un `try/catch` que loguea y no propaga.

- [ ] **Step 4: Llamarlo desde el único punto de emisión**

`OrderEventsService.emitStatusChanged` lo llama después de emitir por socket,
dentro del mismo `try/catch` que ya protege al caller, pasándole derecho el
`customerUserId` que ya recibió como parámetro (Task 3) — no hay que volver
a buscarlo.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- order-push`
Expected: PASS

- [ ] **Step 6: Correr la suite completa, varias veces**

Run: `npm test`
Expected: PASS — correrla dos o tres veces: este plan agrega sockets reales y
un `@Cron` nuevo, y el proyecto ya arrastra dos carreras conocidas entre specs
que corren en workers paralelos contra la misma base.

- [ ] **Step 7: Commit**

```bash
git add backend/src backend/test/order-push.e2e-spec.ts
git commit -m "feat(notifications): push al cliente en cada cambio de estado del pedido"
```
