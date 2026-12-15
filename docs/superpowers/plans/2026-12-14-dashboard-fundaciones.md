# Dashboard: fundaciones y huecos del backend — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tapar los tres huecos del backend que dejan pantallas muertas y dejar
el dashboard en pie: alguien entra con Google, el sistema sabe si es dueño o
cocina, ve el shell con lo suyo, y si su sesión vence se entera de golpe.

**Architecture:** Dos mitades. Primero tres endpoints en el backend existente
(NestJS + SQL crudo parametrizado), siguiendo la casa que ya está:
`@Controller` + `@UseGuards(RolesGuard)` + `@Roles(...)` a nivel de clase.
Después el proyecto `dashboard/` de cero: Next.js con App Router, los tokens de
diseño como variables CSS, cliente de API tipado, login con Google, shell con
navegación por rol, y el bloqueo de sesión vencida.

**Tech Stack:** NestJS 11 + TypeORM (backend, ya existente) · Next.js 15 (App
Router) + TypeScript + Tailwind v4 + Urbanist · Vitest + React Testing Library
+ MSW (tests del dashboard) · Jest + Supertest (tests del backend, ya existente)

**Spec:** `docs/superpowers/specs/2026-12-14-dashboard-design.md`

## Global Constraints

- **Plata siempre en centavos enteros.** Columnas y campos terminan en
  `_cents` / `Cents`. Se formatea únicamente al mostrar; nunca aritmética en
  coma flotante.
- **Backend: SQL crudo parametrizado** (`dataSource.query` / `manager.query`),
  nunca repositorios de TypeORM. Es la convención de todo el repo.
- **Backend: `dataSource.query` de un `UPDATE`/`DELETE` devuelve la tupla
  `[rows, rowCount]`**, a diferencia de `INSERT`/`SELECT`. Desestructurar
  `const [rows] = ...` y después `rows[0]`.
- **Backend: los tests solo corren si el archivo termina en `*.e2e-spec.ts`**
  (es el `testRegex` del proyecto), incluso los unitarios puros. La suite
  completa necesita `--maxWorkers=2`.
- **El backend es la autoridad de permisos.** La interfaz oculta lo que no
  corresponde, pero esconder un botón no es seguridad.
- **Hora local del local** vía `store_settings.timezone`, nunca la del
  navegador. El día comercial corta a las 06:00 configurables.
- **Interfaz en español.** Todo el texto visible, incluidos errores y estados
  vacíos.
- **Tema solo oscuro.** Sin toggle.
- **Tokens de diseño exactos** del design doc (sección "Dirección visual"): no
  se inventan colores ni radios nuevos.

## Review Focus

1. **Empleado dado de baja a mitad de turno:** el backend devuelve 403 en el
   siguiente request; la interfaz tiene que echarlo, no seguir mostrando el
   tablero. Test en Task 8.
2. **Token vencido con la pestaña en segundo plano** (la tablet pasó la noche
   encendida): al volver, bloqueo inmediato, no una fila de requests fallando
   en silencio. Test en Task 8.
3. **Filtro de fechas cruzando el corte del día comercial:** "hoy" a las 02:00
   es el día anterior, igual que en el reporte financiero. Test en Task 1.
4. **Repartidor que dejó de estar disponible** entre que se cargó la lista y se
   lo eligió: la asignación falla con un mensaje claro, no con un 500. Test en
   Task 2.
5. **Producto borrado lógicamente en el listado de admin:** aparece marcado
   como borrado y no se ofrece editarlo como si estuviera vivo. Test en Task 3.

---

## Estructura de archivos

**Backend** (se agrega a lo existente):

```
backend/src/modules/orders/
├── orders-history.controller.ts      # GET /admin/orders/history (nuevo)
├── riders-admin.controller.ts        # ABM + listado de repartidores (nuevo)
└── orders.service.ts                 # + findHistory(); riders en su propio service
backend/src/modules/orders/riders.service.ts   # nuevo
backend/src/modules/catalog/
└── catalog-admin.controller.ts       # + GET /admin/products
```

**Dashboard** (proyecto nuevo):

```
dashboard/
├── app/
│   ├── layout.tsx                    # html/body, fuente, tokens
│   ├── page.tsx                      # redirige según rol
│   ├── login/page.tsx
│   └── (shell)/layout.tsx            # sidebar + topbar, rutas protegidas
├── components/
│   ├── shell/{sidebar,topbar,nav-items}.tsx
│   └── session/{session-gate,expiry-overlay}.tsx
├── lib/
│   ├── api/{client,errors}.ts        # apiFetch, SessionExpiredError, ForbiddenError
│   ├── auth/{session,google}.ts      # exchange, storage, exp
│   └── format/{money,time}.ts        # centavos → texto, tiempo relativo
├── styles/tokens.css                 # las variables del design doc
└── test/setup.ts                     # Vitest + RTL + MSW
```

Cada archivo de `lib/` es puro y testeable sin DOM; los componentes solo
componen. Es lo que permite que las tareas 4 a 8 tengan tests de verdad sin
montar la app entera.

---

### Task 1: Listado de pedidos con filtros (backend)

**Files:**
- Create: `backend/src/modules/orders/orders-history.controller.ts`
- Modify: `backend/src/modules/orders/orders.service.ts` (agregar `findHistory`)
- Modify: `backend/src/modules/orders/orders.module.ts` (registrar el controller)
- Test: `backend/test/orders-history.e2e-spec.ts`

**Interfaces:**
- Consumes: `OrdersService`, `RolesGuard`, `@Roles`, y el helper de ventana de
  día comercial del módulo `finance` (existe desde el commit `00492b1`; el
  implementador lo ubica y lo reusa, no lo reimplementa).
- Produces: `OrdersService.findHistory(filter: OrderHistoryFilter): Promise<OrderHistoryPage>`
  donde
  `OrderHistoryFilter = { statuses?: OrderStatus[]; from?: string; to?: string; limit: number; offset: number }`
  y `OrderHistoryPage = { orders: OrderDto[]; total: number }`.
  Endpoint: `GET /admin/orders/history?status=&from=&to=&limit=&offset=`,
  `@Roles(ADMIN, STAFF)`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve pedidos terminales, que la cola de cocina no trae', async () => {
  const entregado = await seedOrder({ status: 'delivered' });
  const res = await request(server).get('/admin/orders/history').set(auth(adminToken));
  expect(res.body.orders.map((o: any) => o.id)).toContain(entregado.id);
});

it('filtra por estado', async () => {
  await seedOrder({ status: 'delivered' });
  const rechazado = await seedOrder({ status: 'rejected' });
  const res = await request(server)
    .get('/admin/orders/history?status=rejected').set(auth(adminToken));
  expect(res.body.orders).toHaveLength(1);
  expect(res.body.orders[0].id).toBe(rechazado.id);
});

it('pagina y devuelve el total sin paginar', async () => {
  await seedOrders(5, { status: 'delivered' });
  const res = await request(server)
    .get('/admin/orders/history?limit=2&offset=0').set(auth(adminToken));
  expect(res.body.orders).toHaveLength(2);
  expect(res.body.total).toBeGreaterThanOrEqual(5);
});

// Review Focus 3
it('el filtro de fecha usa el día comercial, no la medianoche', async () => {
  // store_settings.report_day_cutoff_hour = 6
  const madrugada = await seedOrder({ status: 'delivered', createdAt: localDate('martes 02:00') });
  const res = await request(server)
    .get(`/admin/orders/history?from=${businessDay('lunes')}&to=${businessDay('lunes')}`)
    .set(auth(adminToken));
  expect(res.body.orders.map((o: any) => o.id)).toContain(madrugada.id);
});

it('staff también puede ver el historial', async () => {
  await request(server).get('/admin/orders/history').set(auth(staffToken)).expect(200);
});

it('un cliente no puede', async () => {
  await request(server).get('/admin/orders/history').set(auth(customerToken)).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npx jest orders-history --maxWorkers=2`
Expected: FAIL — la ruta no existe (404).

- [ ] **Step 3: Implementar `OrdersService.findHistory`**

SQL crudo parametrizado. `limit` por defecto 50, techo 200; `offset` por
defecto 0. Sin `status` devuelve todos los estados. `from`/`to` son días
comerciales (`YYYY-MM-DD`), traducidos a ventana con el helper de finanzas.
Orden: `created_at DESC`. El `total` sale de un `count(*)` con los mismos
filtros y sin paginar.

- [ ] **Step 4: Implementar `OrdersHistoryController` y registrarlo en el módulo**

`@Controller('admin/orders')` con `@Get('history')`, `@UseGuards(RolesGuard)`,
`@Roles(UserRole.ADMIN, UserRole.STAFF)`. Valida que `limit`/`offset` sean
enteros y que `status` sea un valor del enum; cualquier otra cosa es 400.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest orders-history --maxWorkers=2`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/orders backend/test/orders-history.e2e-spec.ts
git commit -m "feat(orders): listado de pedidos con filtros por estado y día comercial"
```

---

### Task 2: ABM y listado de repartidores (backend)

**Files:**
- Create: `backend/src/modules/orders/riders.service.ts`
- Create: `backend/src/modules/orders/riders-admin.controller.ts`
- Modify: `backend/src/modules/orders/orders.module.ts`
- Test: `backend/test/riders-admin.e2e-spec.ts`

**Interfaces:**
- Consumes: entidad `Rider` (`riders`: `user_id`, `vehicle_type`, `available`),
  tabla `users`, `staff_allowed_emails`, `RolesGuard`.
- Produces: `RidersService.list(): Promise<RiderDto[]>`,
  `RidersService.create(input: { userId: string; vehicleType: string }): Promise<RiderDto>`,
  `RidersService.update(userId: string, input: { vehicleType?: string; available?: boolean }): Promise<RiderDto>`,
  con `RiderDto = { userId: string; name: string; email: string; vehicleType: string; available: boolean }`.
  Endpoints bajo `@Controller('admin/riders')`: `GET` con
  `@Roles(ADMIN, STAFF)` (cocina necesita elegir uno al asignar), `POST` y
  `PATCH :userId` con `@Roles(ADMIN)` (dar de alta personal es del dueño).

**Por qué existe esta tarea:** hoy no hay una sola línea en el backend que
inserte en `riders`. La tabla existe y `assign-rider` valida contra ella, así
que la acción falla para cualquier id. Sin esto, una de las cuatro acciones del
kanban está muerta.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('da de alta como repartidor a un usuario habilitado', async () => {
  const user = await seedUserWithWhitelist({ email: 'moto@pizzeria.com', role: 'rider' });
  const res = await request(server).post('/admin/riders').set(auth(adminToken))
    .send({ userId: user.id, vehicleType: 'moto' });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ userId: user.id, vehicleType: 'moto', available: true });
});

it('rechaza dar de alta a alguien que no está en la lista blanca como rider', async () => {
  const user = await seedCustomer();
  await request(server).post('/admin/riders').set(auth(adminToken))
    .send({ userId: user.id, vehicleType: 'moto' }).expect(400);
});

it('el listado trae el nombre, para poder elegirlo', async () => {
  const user = await seedUserWithWhitelist({ email: 'moto@pizzeria.com', role: 'rider', name: 'Juan' });
  await seedRider(user.id);
  const res = await request(server).get('/admin/riders').set(auth(staffToken));
  expect(res.body[0]).toMatchObject({ name: 'Juan', email: 'moto@pizzeria.com' });
});

it('staff puede listar pero no dar de alta', async () => {
  await request(server).get('/admin/riders').set(auth(staffToken)).expect(200);
  await request(server).post('/admin/riders').set(auth(staffToken))
    .send({ userId: 'x', vehicleType: 'moto' }).expect(403);
});

// Review Focus 4
it('asignar un repartidor no disponible falla con 409, no con 500', async () => {
  const user = await seedUserWithWhitelist({ email: 'moto@pizzeria.com', role: 'rider' });
  await seedRider(user.id, { available: false });
  const order = await seedOrder({ status: 'ready' });
  const res = await request(server).post(`/admin/orders/${order.id}/assign-rider`)
    .set(auth(staffToken)).send({ riderUserId: user.id });
  expect(res.status).toBe(409);
});

it('después del alta, asignar ese repartidor funciona de punta a punta', async () => {
  const user = await seedUserWithWhitelist({ email: 'moto@pizzeria.com', role: 'rider' });
  await request(server).post('/admin/riders').set(auth(adminToken))
    .send({ userId: user.id, vehicleType: 'moto' }).expect(201);
  const order = await seedOrder({ status: 'ready' });
  await request(server).post(`/admin/orders/${order.id}/assign-rider`)
    .set(auth(staffToken)).send({ riderUserId: user.id }).expect(200);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npx jest riders-admin --maxWorkers=2`
Expected: FAIL — las rutas no existen.

- [ ] **Step 3: Implementar `RidersService`**

`create` valida contra `staff_allowed_emails` que el email del usuario esté
activo con rol `rider`; si no, `BadRequestException`. El alta es idempotente
por `user_id` (`ON CONFLICT DO UPDATE`): dar de alta dos veces no explota.
`list` hace join con `users` para el nombre y el email.

- [ ] **Step 4: Implementar `RidersAdminController` y registrarlo**

Roles como dice el bloque de Interfaces.

- [ ] **Step 5: Hacer que asignar un repartidor no disponible devuelva 409**

En `OrdersService`, donde hoy valida que exista fila en `riders`, agregar que
`available` sea `true`; si no, `ConflictException` con mensaje en español.

- [ ] **Step 6: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest riders-admin --maxWorkers=2`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add backend/src/modules/orders backend/test/riders-admin.e2e-spec.ts
git commit -m "feat(orders): alta y listado de repartidores, y 409 al asignar uno no disponible"
```

---

### Task 3: Listado de productos para admin (backend)

**Files:**
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Modify: `backend/src/modules/catalog/catalog.service.ts`
- Test: `backend/test/catalog-admin-list.e2e-spec.ts`

**Interfaces:**
- Produces: `CatalogService.listProductsForAdmin(options: { includeDeleted: boolean }): Promise<AdminProductListItem[]>`
  con `AdminProductListItem = { id: string; categoryId: string; categoryName: string; name: string; imageThumbUrl: string | null; active: boolean; deletedAt: string | null; fromPriceCents: number | null }`.
  Endpoint `GET /admin/products?includeDeleted=`, `@Roles(ADMIN, STAFF)`.

**Por qué:** el listado público filtra inactivos y borrados, así que hoy un
producto desactivado desaparece de toda interfaz posible y no hay forma de
reactivarlo.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('incluye productos inactivos, que el catálogo público esconde', async () => {
  const pausado = await seedProduct({ name: 'Pausada', active: false });
  const res = await request(server).get('/admin/products').set(auth(adminToken));
  const ids = res.body.map((p: any) => p.id);
  expect(ids).toContain(pausado.id);
  expect(res.body.find((p: any) => p.id === pausado.id).active).toBe(false);
});

it('excluye los borrados salvo que se pidan', async () => {
  const borrado = await seedProduct({ name: 'Vieja', deletedAt: new Date() });
  const sin = await request(server).get('/admin/products').set(auth(adminToken));
  expect(sin.body.map((p: any) => p.id)).not.toContain(borrado.id);
  const con = await request(server).get('/admin/products?includeDeleted=true').set(auth(adminToken));
  expect(con.body.map((p: any) => p.id)).toContain(borrado.id);
});

// Review Focus 5
it('marca los borrados para que la interfaz no los ofrezca como vivos', async () => {
  const borrado = await seedProduct({ name: 'Vieja', deletedAt: new Date() });
  const res = await request(server).get('/admin/products?includeDeleted=true').set(auth(adminToken));
  expect(res.body.find((p: any) => p.id === borrado.id).deletedAt).not.toBeNull();
});

it('staff puede listar (necesita verlos para activar y desactivar)', async () => {
  await request(server).get('/admin/products').set(auth(staffToken)).expect(200);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npx jest catalog-admin-list --maxWorkers=2`
Expected: FAIL

- [ ] **Step 3: Implementar `listProductsForAdmin` y el endpoint**

`fromPriceCents` es el `base_price_cents` activo más bajo del producto, o
`null` si no tiene ninguno — un producto sin precio es exactamente el caso que
el admin necesita ver para arreglarlo.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest catalog-admin-list --maxWorkers=2`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog backend/test/catalog-admin-list.e2e-spec.ts
git commit -m "feat(catalog): listado de productos para admin, con inactivos y borrados"
```

---

### Task 4: Proyecto del dashboard, tokens y formateo

**Files:**
- Create: `dashboard/` (package.json, tsconfig, next.config, tailwind, vitest.config)
- Create: `dashboard/styles/tokens.css`
- Create: `dashboard/app/layout.tsx`, `dashboard/app/page.tsx`
- Create: `dashboard/lib/format/money.ts`, `dashboard/lib/format/time.ts`
- Create: `dashboard/test/setup.ts`
- Test: `dashboard/lib/format/money.test.ts`, `dashboard/lib/format/time.test.ts`

**Interfaces:**
- Produces: `formatMoneyFromCents(cents: number): string` (ej. `1840000` →
  `"$ 18.400"`, formato argentino, sin decimales cuando son `00`);
  `formatRelativeMinutes(from: Date, now: Date): string` (ej. `"hace 8'"`,
  `"recién"` bajo un minuto); las variables CSS de `tokens.css`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// money.test.ts
it('formatea centavos como pesos argentinos', () => {
  expect(formatMoneyFromCents(1840000)).toBe('$ 18.400');
});
it('muestra los centavos solo cuando no son cero', () => {
  expect(formatMoneyFromCents(1840050)).toBe('$ 18.400,50');
});
it('formatea el cero', () => {
  expect(formatMoneyFromCents(0)).toBe('$ 0');
});

// time.test.ts
it('dice "recién" abajo de un minuto', () => {
  expect(formatRelativeMinutes(at('20:00:30'), at('20:01:00'))).toBe('recién');
});
it('cuenta los minutos', () => {
  expect(formatRelativeMinutes(at('19:52'), at('20:00'))).toBe("hace 8'");
});
it('pasa a horas arriba de 90 minutos', () => {
  expect(formatRelativeMinutes(at('18:00'), at('20:00'))).toBe('hace 2 h');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd dashboard && npx vitest run format`
Expected: FAIL — los módulos no existen.

- [ ] **Step 3: Crear el proyecto Next.js con Tailwind, Vitest y RTL**

App Router, TypeScript estricto. `vitest.config.ts` con entorno `jsdom` y
`test/setup.ts` cargando `@testing-library/jest-dom` y el server de MSW.

- [ ] **Step 4: Escribir `tokens.css` con las variables del design doc**

Las de la tabla "Dirección visual", tal cual: fondo, degradado, tarjeta,
acento y sus variantes, semánticos (bien/mal/aviso/info) con sus versiones
suaves, series de datos, textos, líneas, radios, escala tipográfica, medidas
del shell y el easing. `layout.tsx` carga Urbanist con `next/font` y aplica
el degradado de fondo al `body`.

- [ ] **Step 5: Implementar los formateadores**

`Intl.NumberFormat('es-AR')` para la plata.

- [ ] **Step 6: Correr los tests y el build**

Run: `cd dashboard && npx vitest run format && npm run build`
Expected: PASS y build limpio.

- [ ] **Step 7: Commit**

```bash
git add dashboard/
git commit -m "feat(dashboard): proyecto Next.js con los tokens de diseño y formateo de plata y tiempo"
```

---

### Task 5: Cliente de API tipado

**Files:**
- Create: `dashboard/lib/api/client.ts`, `dashboard/lib/api/errors.ts`
- Create: `dashboard/.env.example`
- Test: `dashboard/lib/api/client.test.ts`

**Interfaces:**
- Consumes: nada de tareas anteriores.
- Produces: `apiFetch<T>(path: string, init?: ApiRequestInit): Promise<T>`, que
  antepone `NEXT_PUBLIC_API_URL`, manda `Authorization: Bearer` cuando hay
  sesión, y traduce el estado HTTP a error tipado:
  `SessionExpiredError` (401), `ForbiddenError` (403), `NotFoundError` (404),
  `ApiError` (resto, con `status` y el mensaje del backend).
  Además, el canal que consume la Task 8: `onApiAuthError(cb: (e: Error) => void): () => void`
  para suscribirse, y `reportApiAuthError(e: Error): void` para emitir — lo
  llama `apiFetch` ante 401/403, y los tests para simularlo.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve el cuerpo parseado en un 200', async () => {
  server.use(http.get('*/store/status', () => HttpResponse.json({ open: true })));
  await expect(apiFetch('/store/status')).resolves.toEqual({ open: true });
});

it('un 401 es SessionExpiredError', async () => {
  server.use(http.get('*/admin/orders', () => new HttpResponse(null, { status: 401 })));
  await expect(apiFetch('/admin/orders')).rejects.toBeInstanceOf(SessionExpiredError);
});

it('un 403 es ForbiddenError', async () => {
  server.use(http.get('*/admin/finance/report', () => new HttpResponse(null, { status: 403 })));
  await expect(apiFetch('/admin/finance/report')).rejects.toBeInstanceOf(ForbiddenError);
});

it('conserva el mensaje del backend en un 400', async () => {
  server.use(http.post('*/admin/riders', () =>
    HttpResponse.json({ message: 'El usuario no está habilitado como repartidor' }, { status: 400 })));
  await expect(apiFetch('/admin/riders', { method: 'POST' }))
    .rejects.toThrow('El usuario no está habilitado como repartidor');
});

it('manda el token cuando hay sesión', async () => {
  let authHeader: string | null = null;
  server.use(http.get('*/auth/me', ({ request }) => {
    authHeader = request.headers.get('authorization');
    return HttpResponse.json({ id: 'u1' });
  }));
  await apiFetch('/auth/me', { token: 'jwt-123' });
  expect(authHeader).toBe('Bearer jwt-123');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd dashboard && npx vitest run api`
Expected: FAIL

- [ ] **Step 3: Implementar los errores y `apiFetch`**

Las clases de error extienden `Error` y llevan `status`. Un cuerpo vacío en un
2xx devuelve `undefined` sin intentar parsear JSON.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run api`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/api dashboard/.env.example dashboard/lib/api/client.test.ts
git commit -m "feat(dashboard): cliente de API tipado con errores por estado"
```

---

### Task 6: Login con Google y sesión

**Files:**
- Create: `dashboard/lib/auth/session.ts`, `dashboard/lib/auth/google.ts`
- Create: `dashboard/app/login/page.tsx`
- Test: `dashboard/lib/auth/session.test.ts`, `dashboard/app/login/login.test.tsx`

**Interfaces:**
- Consumes: `apiFetch` (Task 5).
- Produces: `exchangeGoogleToken(idToken: string): Promise<Session>` (llama
  `POST /auth/google`), con
  `Session = { accessToken: string; expiresAt: number; user: { id: string; email: string; name: string; role: 'admin'|'staff'|'customer'|'rider' } }`;
  `saveSession(s: Session): void`, `loadSession(): Session | null`,
  `clearSession(): void`, `sessionState(s: Session | null, now: number): 'none'|'active'|'expiring'|'expired'`
  (`expiring` dentro de los 30 minutos previos al vencimiento).

**Decisión fijada:** la sesión se guarda en `localStorage`. El backend está en
otro origen detrás de Cloudflare Tunnel y el dashboard no tiene sesión de
servidor, así que una cookie `httpOnly` no es alcanzable sin agregar un proxy.
El token ya es corto (12 h) y el backend revalida la lista blanca en cada
request, así que una baja corta el acceso sin importar el token guardado.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// session.test.ts
it('guarda y recupera la sesión', () => {
  saveSession(aSession({ expiresAt: 1_000_000 }));
  expect(loadSession()?.expiresAt).toBe(1_000_000);
});
it('clasifica el estado según el vencimiento', () => {
  const s = aSession({ expiresAt: hours(2) });
  expect(sessionState(s, now())).toBe('active');
  expect(sessionState(aSession({ expiresAt: minutes(20) }), now())).toBe('expiring');
  expect(sessionState(aSession({ expiresAt: minutes(-1) }), now())).toBe('expired');
  expect(sessionState(null, now())).toBe('none');
});
it('una sesión guardada ilegible se trata como inexistente', () => {
  localStorage.setItem('session', 'no es json');
  expect(loadSession()).toBeNull();
});

// login.test.tsx
it('cambia el idToken de Google por una sesión y guarda el rol', async () => {
  server.use(http.post('*/auth/google', () =>
    HttpResponse.json({ accessToken: 'jwt', user: { id: 'u1', role: 'admin', email: 'a@b.c', name: 'Ana' } })));
  render(<LoginPage />);
  await completeGoogleSignIn('id-token-de-google');
  await waitFor(() => expect(loadSession()?.user.role).toBe('admin'));
});
it('un email que no está en la lista blanca entra como customer y ve un mensaje, no el dashboard', async () => {
  server.use(http.post('*/auth/google', () =>
    HttpResponse.json({ accessToken: 'jwt', user: { id: 'u9', role: 'customer', email: 'x@y.z', name: 'X' } })));
  render(<LoginPage />);
  await completeGoogleSignIn('id-token-de-google');
  expect(await screen.findByText(/no tenés acceso/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd dashboard && npx vitest run auth login`
Expected: FAIL

- [ ] **Step 3: Implementar `session.ts`**

`expiresAt` sale del `exp` del JWT, en milisegundos. Cualquier error leyendo o
parseando lo guardado devuelve `null` en vez de propagar.

- [ ] **Step 4: Implementar `google.ts` y la pantalla de login**

Google Identity Services. La pantalla es solo el botón, el logo y el error; un
rol `customer` o `rider` no entra al dashboard y ve un mensaje claro.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run auth login`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib/auth dashboard/app/login
git commit -m "feat(dashboard): login con Google y manejo de sesión"
```

---

### Task 7: Shell y navegación por rol

**Files:**
- Create: `dashboard/app/(shell)/layout.tsx`
- Create: `dashboard/components/shell/sidebar.tsx`, `topbar.tsx`, `nav-items.ts`
- Test: `dashboard/components/shell/sidebar.test.tsx`

**Interfaces:**
- Consumes: `Session` (Task 6), tokens (Task 4).
- Produces: `NAV_SECTIONS: NavSection[]` con
  `NavSection = { label: string; items: NavItem[] }` y
  `NavItem = { href: string; label: string; roles: Array<'admin'|'staff'> }`;
  `<Shell>` con sidebar de 252px y topbar.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('el dueño ve todas las secciones', () => {
  render(<Sidebar role="admin" />);
  for (const label of ['Pedidos', 'Productos', 'Stock', 'Finanzas', 'Marketing', 'Configuración']) {
    expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
  }
});

it('cocina solo ve Pedidos', () => {
  render(<Sidebar role="staff" />);
  expect(screen.getByRole('link', { name: 'Pedidos' })).toBeInTheDocument();
  for (const label of ['Finanzas', 'Marketing', 'Stock', 'Configuración']) {
    expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument();
  }
});

it('marca la sección actual', () => {
  render(<Sidebar role="admin" pathname="/productos" />);
  expect(screen.getByRole('link', { name: 'Productos' })).toHaveAttribute('aria-current', 'page');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd dashboard && npx vitest run sidebar`
Expected: FAIL

- [ ] **Step 3: Implementar `nav-items.ts`, `Sidebar` y `Topbar`**

Secciones agrupadas con etiquetas en mayúsculas chicas, como el original. El
item activo va con el pill de acento y `aria-current="page"`. La topbar lleva
migas, el estado del local y el menú de cuenta; el buscador ⌘K queda para la
tarea que tenga algo que buscar.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run sidebar`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/app dashboard/components/shell
git commit -m "feat(dashboard): shell con navegación según el rol"
```

---

### Task 8: Rutas protegidas y sesión vencida

**Files:**
- Create: `dashboard/components/session/session-gate.tsx`, `expiry-overlay.tsx`
- Modify: `dashboard/app/(shell)/layout.tsx` (envolver con el gate)
- Modify: `dashboard/lib/api/client.ts` (avisar del 401/403 al gate)
- Test: `dashboard/components/session/session-gate.test.tsx`

**Interfaces:**
- Consumes: `sessionState`, `loadSession`, `clearSession` (Task 6);
  `SessionExpiredError`, `ForbiddenError` (Task 5).
- Produces: `<SessionGate requiredRoles={...}>`, que decide entre mostrar los
  hijos, redirigir a `/login`, mostrar el bloqueo de vencida, o mostrar el
  cartel de sin permiso.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('sin sesión manda al login', () => {
  render(<SessionGate><div>tablero</div></SessionGate>);
  expect(screen.queryByText('tablero')).not.toBeInTheDocument();
  expect(redirectSpy).toHaveBeenCalledWith('/login');
});

// Review Focus 2
it('con el token vencido bloquea la pantalla, no muestra datos viejos', () => {
  saveSession(aSession({ expiresAt: minutes(-1) }));
  render(<SessionGate><div>tablero</div></SessionGate>);
  expect(screen.queryByText('tablero')).not.toBeInTheDocument();
  expect(screen.getByText(/sesión vencida/i)).toBeInTheDocument();
});

it('avisa antes de vencer sin tapar el tablero', () => {
  saveSession(aSession({ expiresAt: minutes(20) }));
  render(<SessionGate><div>tablero</div></SessionGate>);
  expect(screen.getByText('tablero')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(/vence/i);
});

// Review Focus 1
it('un 403 del backend echa al usuario aunque su token no haya vencido', async () => {
  saveSession(aSession({ expiresAt: hours(5) }));
  render(<SessionGate><div>tablero</div></SessionGate>);
  act(() => reportApiAuthError(new ForbiddenError()));
  expect(await screen.findByText(/ya no tenés acceso/i)).toBeInTheDocument();
  expect(screen.queryByText('tablero')).not.toBeInTheDocument();
});

it('staff en una ruta de admin ve un cartel, no una pantalla en blanco', () => {
  saveSession(aSession({ user: { role: 'staff' } }));
  render(<SessionGate requiredRoles={['admin']}><div>finanzas</div></SessionGate>);
  expect(screen.queryByText('finanzas')).not.toBeInTheDocument();
  expect(screen.getByText(/no tenés permiso/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd dashboard && npx vitest run session-gate`
Expected: FAIL

- [ ] **Step 3: Implementar el canal de errores de API hacia el gate**

`client.ts` expone `onApiAuthError(cb)` / `reportApiAuthError(e)` (firmas en el
bloque de Interfaces de la Task 5) y `apiFetch` emite ante
`SessionExpiredError` y `ForbiddenError`. Es lo que permite que un empleado
dado de baja quede fuera en el siguiente request, sin esperar a que venza el
token.

- [ ] **Step 4: Implementar `SessionGate` y `ExpiryOverlay`**

El bloqueo de vencida tapa la pantalla entera y el único camino es volver a
entrar. El aviso previo es un `role="status"` que no tapa nada. Al re-evaluar
el estado se usa el reloj, no un temporizador que la pestaña en segundo plano
pudo no haber corrido.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run session-gate`
Expected: PASS

- [ ] **Step 6: Correr toda la suite del dashboard y el build**

Run: `cd dashboard && npx vitest run && npm run build`
Expected: PASS y build limpio.

- [ ] **Step 7: Commit**

```bash
git add dashboard
git commit -m "feat(dashboard): rutas protegidas y bloqueo visible de sesión vencida"
```
