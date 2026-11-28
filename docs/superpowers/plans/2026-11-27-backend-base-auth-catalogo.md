# Backend: base, auth, catálogo y zonas — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dejar en pie la API del backend con base de datos, autenticación por
roles, catálogo con fotos, zonas de entrega PostGIS y configuración del local,
de modo que el dashboard y la app puedan construirse contra endpoints reales.

**Architecture:** Monolito modular NestJS sobre adaptador Fastify. TypeORM con
migraciones versionadas contra PostgreSQL 18 + PostGIS. Autenticación por JWT
emitido tras validar el `idToken` de Google: los clientes entran libremente, el
personal interno solo si su email está en la lista blanca, y el guard de roles
revalida la lista blanca en cada request. Tests de integración contra una base
PostGIS real levantada por Docker Compose, nunca contra una base mockeada.

**Tech Stack:** NestJS 11 + `@nestjs/platform-fastify`, TypeORM 0.3, PostgreSQL
18 + PostGIS, Jest + Supertest, `google-auth-library`, `sharp` (redimensionado
de fotos), `zod` (validación de entorno), Docker Compose.

**Spec:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

## Global Constraints

- **Dinero: enteros en centavos.** Todas las columnas monetarias son `integer`
  y terminan en `_cents` (`base_price_cents`, `delivery_fee_cents`,
  `extra_price_cents`, `price_cents`). El diseño permite `numeric(12,2)` o
  centavos; se eligen centavos para que la aritmética sea exacta y para evitar
  que TypeORM devuelva `numeric` como string. Nunca float.
- **Zona horaria:** todas las marcas de tiempo son `timestamptz`. La lógica de
  negocio evalúa en `America/Argentina/Buenos_Aires`, leída de
  `store_settings.timezone`.
- **PostgreSQL escucha solo en localhost.** Nada en el código ni en el compose
  publica el puerto 5432 hacia afuera.
- **Borrado lógico en catálogo:** `products.deleted_at`. Las consultas públicas
  filtran por `deleted_at IS NULL AND active = true`.
- **Roles:** `customer | admin | staff | rider`. La matriz de permisos del
  diseño es la fuente de verdad: `staff` no cambia precios, no ve finanzas y no
  reembolsa.
- **Vigencia de JWT:** 30 días para `customer`, 12 horas para `admin`, `staff` y
  `rider`. Sin tabla de refresh tokens.
- **Migraciones versionadas**, nunca `synchronize: true`.
- Este plan crea las tablas de identidad, configuración, zonas y catálogo. Las
  de pedidos, pagos, promociones, fidelización, stock y gastos las crea el plan
  2, dentro del mismo MVP. La tabla `addresses` se crea acá (Task 5) pero sus
  endpoints de alta y listado son del plan 2, porque se usan en el paso 10 del
  flujo de checkout.

## Review Focus

1. **Empleado dado de baja con sesión viva.** Se desactiva su fila en
   `staff_allowed_emails` pero su JWT sigue sin vencer: tiene que dejar de
   entrar en el acto, no al expirar el token. Test en Task 4.
2. **Punto en el solape de dos zonas activas.** Dos polígonos que se
   superponen, o un punto exactamente en el borde: tiene que resolver a una
   sola zona siempre igual, no fallar ni cobrar dos envíos. Test en Task 5.
3. **Horario que cruza medianoche.** Con `business_hours` 20:00–01:00,
   preguntar a las 00:30 tiene que decir "abierto". Test en Task 6.
4. **Producto sin precio para un tamaño.** Un `product_sizes` inexistente o
   `active = false` no puede hacer que el catálogo explote ni que se ofrezca un
   tamaño que nadie puede comprar. Test en Task 8.
5. **Producto borrado lógicamente.** Desaparece del catálogo público pero sigue
   existiendo para quien lo consulte por id (los pedidos históricos lo
   necesitan). Test en Task 8.

---

## Estructura de archivos

```
backend/
├── docker-compose.yml              # postgres+postgis, solo en localhost
├── .env.example
├── src/
│   ├── main.ts                     # bootstrap con FastifyAdapter
│   ├── app.module.ts
│   ├── config/
│   │   └── env.ts                  # validación zod del entorno
│   ├── database/
│   │   ├── data-source.ts          # DataSource de TypeORM para migraciones
│   │   └── migrations/
│   ├── common/
│   │   ├── roles.decorator.ts      # @Roles()
│   │   ├── roles.guard.ts          # valida JWT + revalida lista blanca
│   │   └── money.ts                # helpers de centavos
│   ├── health/
│   │   └── health.controller.ts
│   └── modules/
│       ├── auth/
│       │   ├── auth.module.ts
│       │   ├── auth.controller.ts
│       │   ├── auth.service.ts
│       │   ├── staff-whitelist.service.ts
│       │   └── entities/{user,staff-allowed-email,device-token}.entity.ts
│       ├── store/
│       │   ├── store.module.ts
│       │   ├── store.controller.ts        # público: estado del local
│       │   ├── store-admin.controller.ts  # admin: settings y horarios
│       │   ├── store-hours.service.ts
│       │   └── entities/{store-settings,business-hours}.entity.ts
│       ├── delivery/
│       │   ├── delivery.module.ts
│       │   ├── zones.controller.ts        # público: resolver zona
│       │   ├── zones-admin.controller.ts  # admin: ABM de zonas
│       │   ├── zone-resolver.service.ts
│       │   └── entities/{delivery-zone,address}.entity.ts
│       └── catalog/
│           ├── catalog.module.ts
│           ├── catalog.controller.ts       # público: catálogo
│           ├── catalog-admin.controller.ts # admin: ABM
│           ├── catalog.service.ts
│           ├── product-image.service.ts
│           └── entities/*.entity.ts        # 13 entidades de catálogo
└── test/
    ├── setup-db.ts                 # crea/limpia la base de test
    └── *.e2e-spec.ts
```

Cada módulo es dueño de sus entidades. `common/roles.guard.ts` es el único
lugar que decide si un request pasa, para que agregar un endpoint no implique
reinventar el control de acceso.

---

### Task 1: Scaffolding, base de datos local y healthcheck

**Files:**
- Create: `backend/package.json`, `backend/tsconfig.json`, `backend/nest-cli.json`
- Create: `backend/docker-compose.yml`, `backend/.env.example`
- Create: `backend/src/main.ts`, `backend/src/app.module.ts`, `backend/src/config/env.ts`
- Create: `backend/src/database/data-source.ts`
- Create: `backend/src/health/health.controller.ts`
- Test: `backend/test/health.e2e-spec.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `AppModule`, `dataSource` (TypeORM `DataSource`), `loadEnv(): Env`
  con `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_IDS` (lista separada por
  comas), `UPLOADS_DIR`, `PUBLIC_BASE_URL`.

- [ ] **Step 1: Escribir el test que falla**

```ts
// test/health.e2e-spec.ts
it('GET /health devuelve ok y confirma conexión a la base', async () => {
  const res = await request(app.getHttpServer()).get('/health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok', database: 'up', postgis: true });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npm test -- health`
Expected: FAIL — el módulo no existe todavía.

- [ ] **Step 3: Crear el proyecto NestJS con adaptador Fastify**

`src/main.ts` arranca con `NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter())`.
`src/config/env.ts` exporta `loadEnv(): Env` validando con zod y fallando al
arrancar si falta una variable.

- [ ] **Step 4: Escribir `docker-compose.yml` con PostgreSQL 18 + PostGIS**

Imagen `postgis/postgis:18-3.6` (el tag `18-3.5` no existe en Docker Hub;
verificado durante Task 1 — usar el tag vigente de PostGIS para PG 18 si este
también deja de existir). El mapeo de puertos es `127.0.0.1:55432:5432`, nunca
`0.0.0.0`. El puerto host es `55432`, no el `5432` por defecto, porque esta
máquina de desarrollo ya tiene un PostgreSQL nativo escuchando en `5432`
(servicio de Windows `postgresql-x64-16`) y no es parte de este plan
detener o reconfigurar un servicio del sistema que puede estar en uso por
otra cosa. Sigue atado a `127.0.0.1`, que es lo que la restricción global
exige. `DATABASE_URL` en `.env.example` usa el puerto `55432`.

- [ ] **Step 5: Implementar `HealthController.check()` en `src/health/health.controller.ts`**

Devuelve `{ status, database, postgis }`. `postgis` se resuelve consultando
`SELECT PostGIS_Version()`; si la extensión no está, devuelve `false`.

- [ ] **Step 6: Correr el test y verificar que pasa**

Run: `docker compose up -d && npm test -- health`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add backend/
git commit -m "feat(backend): scaffolding NestJS+Fastify con Postgres/PostGIS y healthcheck"
```

---

### Task 2: Migración de identidad y configuración del local

**Files:**
- Create: `backend/src/modules/auth/entities/user.entity.ts`
- Create: `backend/src/modules/auth/entities/staff-allowed-email.entity.ts`
- Create: `backend/src/modules/auth/entities/device-token.entity.ts`
- Create: `backend/src/modules/store/entities/store-settings.entity.ts`
- Create: `backend/src/modules/store/entities/business-hours.entity.ts`
- Create: `backend/src/database/migrations/<ts>-identity-and-store.ts`
- Test: `backend/test/migrations-identity.e2e-spec.ts`

**Interfaces:**
- Consumes: `dataSource` de Task 1.
- Produces: entidades `User` (id uuid, role enum, email unique, googleId, name,
  createdAt), `StaffAllowedEmail` (email unique, role, active, invitedBy,
  createdAt), `DeviceToken` (userId, expoPushToken, platform, active),
  `StoreSettings` (fila única: acceptingOrders, minOrderAmountCents,
  reportDayCutoffHour, timezone), `BusinessHours` (dayOfWeek 0–6, openTime,
  closeTime). Enum `UserRole = 'customer' | 'admin' | 'staff' | 'rider'`.

- [ ] **Step 1: Escribir el test que falla**

```ts
it('la migración crea las tablas de identidad y configuración', async () => {
  const tables = await dataSource.query(
    `select table_name from information_schema.tables where table_schema='public'`
  );
  const names = tables.map((t: any) => t.table_name);
  expect(names).toEqual(expect.arrayContaining([
    'users', 'staff_allowed_emails', 'device_tokens',
    'store_settings', 'business_hours',
  ]));
});

it('store_settings arranca con una única fila sembrada', async () => {
  const rows = await dataSource.query('select * from store_settings');
  expect(rows).toHaveLength(1);
  expect(rows[0].accepting_orders).toBe(true);
  expect(rows[0].min_order_amount_cents).toBe(0);
  expect(rows[0].report_day_cutoff_hour).toBe(6);
  expect(rows[0].timezone).toBe('America/Argentina/Buenos_Aires');
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test -- migrations-identity`
Expected: FAIL — las tablas no existen.

- [ ] **Step 3: Escribir las entidades**

Una entidad por archivo, en el módulo dueño. `users.email` y
`staff_allowed_emails.email` son `citext` o `varchar` con índice unique sobre
`lower(email)`: los emails de Google llegan con mayúsculas inconsistentes.

- [ ] **Step 4: Generar y revisar la migración**

Run: `npm run migration:generate -- src/database/migrations/identity-and-store`
La migración incluye `CREATE EXTENSION IF NOT EXISTS postgis` y el `INSERT` de
la fila única de `store_settings` con los valores del test.

- [ ] **Step 5: Correr la migración y los tests**

Run: `npm run migration:run && npm test -- migrations-identity`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test
git commit -m "feat(backend): esquema de identidad y configuración del local"
```

---

### Task 3: Login de cliente con Google

**Files:**
- Create: `backend/src/modules/auth/auth.module.ts`
- Create: `backend/src/modules/auth/auth.controller.ts`
- Create: `backend/src/modules/auth/auth.service.ts`
- Test: `backend/test/auth-customer.e2e-spec.ts`

**Interfaces:**
- Consumes: `User` de Task 2, `loadEnv()` de Task 1.
- Produces: `AuthService.loginWithGoogle(idToken: string): Promise<{ accessToken: string; user: UserDto }>`,
  `POST /auth/google`. `UserDto = { id: string; email: string; name: string; role: UserRole }`.
  El JWT lleva `{ sub, email, role }` y vence según el rol (Global Constraints).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('un cliente nuevo se crea al primer login y recibe un JWT', async () => {
  mockGoogleVerify({ email: 'ana@gmail.com', sub: 'g-1', name: 'Ana' });
  const res = await request(server).post('/auth/google').send({ idToken: 'x' });
  expect(res.status).toBe(200);
  expect(res.body.user).toMatchObject({ email: 'ana@gmail.com', role: 'customer' });
  expect(decode(res.body.accessToken)).toMatchObject({ role: 'customer' });
});

it('el segundo login del mismo email no duplica el usuario', async () => {
  mockGoogleVerify({ email: 'ana@gmail.com', sub: 'g-1', name: 'Ana' });
  await request(server).post('/auth/google').send({ idToken: 'x' });
  await request(server).post('/auth/google').send({ idToken: 'x' });
  const rows = await dataSource.query('select * from users');
  expect(rows).toHaveLength(1);
});

it('rechaza un idToken que Google no valida', async () => {
  mockGoogleVerifyRejects();
  const res = await request(server).post('/auth/google').send({ idToken: 'bad' });
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- auth-customer`
Expected: FAIL — `/auth/google` no existe.

- [ ] **Step 3: Implementar `AuthService.loginWithGoogle`**

Verifica el `idToken` con `OAuth2Client.verifyIdToken` contra los client IDs de
`GOOGLE_CLIENT_IDS`. Busca el usuario por email normalizado a minúsculas; si no
existe lo crea con rol `customer`. Un token inválido levanta
`UnauthorizedException`. Google es la fuente de verdad del email: nunca se
confía en un email que venga en el body.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- auth-customer`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/auth backend/test/auth-customer.e2e-spec.ts
git commit -m "feat(auth): login de cliente con Google y emisión de JWT"
```

---

### Task 4: Lista blanca de personal y guard de roles

**Files:**
- Create: `backend/src/modules/auth/staff-whitelist.service.ts`
- Create: `backend/src/common/roles.decorator.ts`
- Create: `backend/src/common/roles.guard.ts`
- Modify: `backend/src/modules/auth/auth.service.ts` (resolver rol en el login)
- Create: `backend/src/modules/auth/staff-admin.controller.ts`
- Test: `backend/test/auth-staff.e2e-spec.ts`

**Interfaces:**
- Consumes: `AuthService` de Task 3, `StaffAllowedEmail` de Task 2.
- Produces: `StaffWhitelistService.resolveRole(email: string): Promise<UserRole | null>`
  (devuelve el rol si hay fila activa, `null` si no), `@Roles(...roles: UserRole[])`,
  `RolesGuard`. Endpoints admin: `GET/POST /admin/staff-emails`,
  `PATCH /admin/staff-emails/:email` (activar/desactivar). Además
  `GET /auth/me` → `UserDto`, que exige token válido de cualquier rol: es lo
  que la app usa para saber con quién está hablando, y lo que hace observable
  la revocación de un empleado.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('un email en la lista blanca entra con su rol', async () => {
  await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'staff', active: true });
  mockGoogleVerify({ email: 'caja@pizzeria.com', sub: 'g-2', name: 'Caja' });
  const res = await request(server).post('/auth/google').send({ idToken: 'x' });
  expect(res.body.user.role).toBe('staff');
});

it('un email que no está en la lista blanca entra como cliente, no como staff', async () => {
  mockGoogleVerify({ email: 'random@gmail.com', sub: 'g-3', name: 'R' });
  const res = await request(server).post('/auth/google').send({ idToken: 'x' });
  expect(res.body.user.role).toBe('customer');
});

// Review Focus 1
it('un empleado desactivado pierde el acceso aunque su JWT siga vigente', async () => {
  await seedStaffEmail({ email: 'caja@pizzeria.com', role: 'staff', active: true });
  mockGoogleVerify({ email: 'caja@pizzeria.com', sub: 'g-2', name: 'Caja' });
  const { body } = await request(server).post('/auth/google').send({ idToken: 'x' });
  const token = body.accessToken;

  await request(server).get('/auth/me').set(auth(token)).expect(200);
  await deactivateStaffEmail('caja@pizzeria.com');

  const res = await request(server).get('/auth/me').set(auth(token));
  expect(res.status).toBe(403);
});

it('un cliente con token vigente no se ve afectado por la lista blanca', async () => {
  mockGoogleVerify({ email: 'ana@gmail.com', sub: 'g-1', name: 'Ana' });
  const { body } = await request(server).post('/auth/google').send({ idToken: 'x' });
  await request(server).get('/auth/me').set(auth(body.accessToken)).expect(200);
});

it('staff no puede tocar endpoints de admin', async () => {
  const res = await request(server).post('/admin/staff-emails')
    .set(auth(staffToken)).send({ email: 'x@y.com', role: 'staff' });
  expect(res.status).toBe(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- auth-staff`
Expected: FAIL

- [ ] **Step 3: Implementar `StaffWhitelistService.resolveRole`**

Consulta `staff_allowed_emails` por email normalizado con `active = true`.

- [ ] **Step 4: Conectar la resolución de rol al login**

En `loginWithGoogle`, el rol del usuario sale de `resolveRole(email) ?? 'customer'`,
y se actualiza en cada login: dar de alta un email y volver a entrar alcanza
para que el empleado tenga su rol.

- [ ] **Step 5: Implementar `RolesGuard`**

Valida el JWT y compara el rol contra `@Roles(...)`. **Si el rol del token no es
`customer`, revalida la lista blanca en la base en cada request** y rechaza con
403 si la fila dejó de estar activa. Ese chequeo es lo que cierra el caso del
empleado dado de baja; sin él, el token sigue abriendo puertas hasta vencer.

- [ ] **Step 6: Implementar `GET /auth/me` y los endpoints de `staff-admin.controller.ts`**

`GET /auth/me` acepta cualquier rol autenticado y devuelve `UserDto`. Los de
`staff-admin.controller.ts` van protegidos con `@Roles('admin')`.

- [ ] **Step 7: Correr los tests y verificar que pasan**

Run: `npm test -- auth-staff`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add backend/src/common backend/src/modules/auth backend/test/auth-staff.e2e-spec.ts
git commit -m "feat(auth): lista blanca de personal y guard de roles con revalidación"
```

---

### Task 5: Zonas de entrega PostGIS y resolución de zona

**Files:**
- Create: `backend/src/modules/delivery/entities/delivery-zone.entity.ts`
- Create: `backend/src/modules/delivery/entities/address.entity.ts`
- Create: `backend/src/database/migrations/<ts>-delivery-zones.ts`
- Create: `backend/src/modules/delivery/zone-resolver.service.ts`
- Create: `backend/src/modules/delivery/zones.controller.ts`
- Create: `backend/src/modules/delivery/delivery.module.ts`
- Test: `backend/test/zones.e2e-spec.ts`

**Interfaces:**
- Consumes: `dataSource`, `RolesGuard`.
- Produces: `DeliveryZone` (id, name, polygon `geometry(Polygon, 4326)`,
  deliveryFeeCents, etaMinMinutes, etaMaxMinutes, active),
  `Address` (id, userId, label, lat, lng, formattedAddress, referenceNote,
  deliveryZoneId), `ZoneResolverService.resolveZoneForPoint(lat: number, lng: number): Promise<DeliveryZone | null>`,
  `GET /zones/resolve?lat=&lng=` → `{ zoneId, name, deliveryFeeCents, etaMinMinutes, etaMaxMinutes } | 404`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('resuelve la zona que contiene el punto, con su envío y ETA', async () => {
  const zona = await seedZone({ name: 'Centro', polygon: SQUARE_A, deliveryFeeCents: 90000,
                                etaMinMinutes: 25, etaMaxMinutes: 40 });
  const res = await request(server).get('/zones/resolve?lat=-31.537&lng=-68.536');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ zoneId: zona.id, deliveryFeeCents: 90000,
                                   etaMinMinutes: 25, etaMaxMinutes: 40 });
});

it('devuelve 404 para un punto fuera de toda zona', async () => {
  await seedZone({ name: 'Centro', polygon: SQUARE_A });
  const res = await request(server).get('/zones/resolve?lat=0&lng=0');
  expect(res.status).toBe(404);
});

it('ignora zonas inactivas', async () => {
  await seedZone({ name: 'Vieja', polygon: SQUARE_A, active: false });
  const res = await request(server).get('/zones/resolve?lat=-31.537&lng=-68.536');
  expect(res.status).toBe(404);
});

// Review Focus 2
it('con dos zonas superpuestas elige siempre la más barata, de forma determinista', async () => {
  const barata = await seedZone({ name: 'A', polygon: SQUARE_A, deliveryFeeCents: 80000 });
  await seedZone({ name: 'B', polygon: SQUARE_A_OVERLAPPING, deliveryFeeCents: 120000 });
  const uno = await request(server).get('/zones/resolve?lat=-31.537&lng=-68.536');
  const dos = await request(server).get('/zones/resolve?lat=-31.537&lng=-68.536');
  expect(uno.body.zoneId).toBe(barata.id);
  expect(dos.body.zoneId).toBe(barata.id);
});

it('un punto exactamente sobre el borde de un polígono cae dentro de la zona', async () => {
  const zona = await seedZone({ name: 'Centro', polygon: SQUARE_A });
  const res = await request(server).get(`/zones/resolve?lat=${SQUARE_A_EDGE.lat}&lng=${SQUARE_A_EDGE.lng}`);
  expect(res.body.zoneId).toBe(zona.id);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- zones`
Expected: FAIL

- [ ] **Step 3: Escribir las entidades y la migración**

`polygon` es `geometry(Polygon, 4326)` con índice GIST.

- [ ] **Step 4: Implementar `ZoneResolverService.resolveZoneForPoint`**

Usa `ST_Covers(polygon, ST_SetSRID(ST_MakePoint(lng, lat), 4326))` —
`ST_Covers`, no `ST_Contains`, porque `ST_Contains` deja afuera los puntos
exactamente sobre el borde. Entre varias zonas que cubren el punto, ordena por
`delivery_fee_cents ASC, id ASC` y toma la primera: el desempate es siempre el
mismo y, si el dueño dibujó polígonos solapados por error, el cliente paga el
envío más barato en lugar de recibir un precio al azar.

- [ ] **Step 5: Implementar `GET /zones/resolve`**

Endpoint público (sin JWT): el paso 2 del flujo ocurre antes del login.
`lat` y `lng` se validan como números dentro de rango.

- [ ] **Step 6: Correr los tests y verificar que pasan**

Run: `npm test -- zones`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add backend/src/modules/delivery backend/src/database/migrations backend/test/zones.e2e-spec.ts
git commit -m "feat(delivery): zonas PostGIS y resolución de zona por punto"
```

---

### Task 6: Horarios del local y estado "abierto"

**Files:**
- Create: `backend/src/modules/store/store-hours.service.ts`
- Create: `backend/src/modules/store/store.controller.ts`
- Create: `backend/src/modules/store/store.module.ts`
- Test: `backend/test/store-status.e2e-spec.ts`

**Interfaces:**
- Consumes: `StoreSettings`, `BusinessHours` de Task 2.
- Produces: `StoreHoursService.isOpenAt(when: Date): Promise<boolean>`,
  `GET /store/status` → `{ open: boolean, acceptingOrders: boolean, minOrderAmountCents: number }`.
  `open` es el horario; `acceptingOrders` es el interruptor manual de pausa.
  La app muestra "cerrado" si cualquiera de los dos es falso.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('está abierto dentro del horario del día', async () => {
  await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
  expect(await hours.isOpenAt(localDate('miércoles 20:00'))).toBe(true);
});

it('está cerrado fuera del horario', async () => {
  await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
  expect(await hours.isOpenAt(localDate('miércoles 18:00'))).toBe(false);
});

// Review Focus 3
it('un horario que cruza medianoche sigue abierto después de las 00:00', async () => {
  await seedHours({ dayOfWeek: 5, openTime: '20:00', closeTime: '01:00' });
  expect(await hours.isOpenAt(localDate('sábado 00:30'))).toBe(true);
  expect(await hours.isOpenAt(localDate('sábado 01:30'))).toBe(false);
});

it('un día sin horario cargado está cerrado', async () => {
  expect(await hours.isOpenAt(localDate('lunes 20:00'))).toBe(false);
});

it('GET /store/status refleja la pausa manual aunque el horario esté abierto', async () => {
  await seedHours({ dayOfWeek: 3, openTime: '19:00', closeTime: '23:30' });
  await setAcceptingOrders(false);
  const res = await request(server).get('/store/status');
  expect(res.body).toMatchObject({ open: true, acceptingOrders: false });
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- store-status`
Expected: FAIL

- [ ] **Step 3: Implementar `StoreHoursService.isOpenAt`**

Convierte `when` a la zona horaria de `store_settings`. Una fila con
`close_time <= open_time` representa una ventana que cruza medianoche: en ese
caso la ventana del día anterior sigue válida hasta `close_time`. Hay que
evaluar la fila del día actual **y** la del día anterior, o un viernes 20:00–01:00
deja el sábado 00:30 marcado como cerrado.

- [ ] **Step 4: Implementar `GET /store/status`**

Público, sin JWT.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- store-status`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/store backend/test/store-status.e2e-spec.ts
git commit -m "feat(store): horarios con cruce de medianoche y estado del local"
```

---

### Task 7: Migración del catálogo

**Files:**
- Create: `backend/src/modules/catalog/entities/` (13 entidades, una por archivo)
- Create: `backend/src/database/migrations/<ts>-catalog.ts`
- Test: `backend/test/migrations-catalog.e2e-spec.ts`

**Interfaces:**
- Consumes: `dataSource`.
- Produces: entidades `Category`, `Product` (con `allowsHalves`, `imageUrl`,
  `imageThumbUrl`, `deletedAt`), `Size`, `ProductSize` (`basePriceCents`),
  `Crust`, `CrustPrice` (`extraPriceCents`), `Ingredient`,
  `ProductIngredient` (`removable`, `sizeId` nullable), `ModifierGroup`
  (`minSelect`, `maxSelect`), `ModifierOption`, `ModifierOptionPrice`
  (`priceCents`), `OptionRule`, `Combo`, `ComboItem`. Columnas y relaciones
  exactamente como en la sección "Catálogo" del esquema del diseño.

- [ ] **Step 1: Escribir el test que falla**

```ts
it('la migración crea todas las tablas de catálogo', async () => {
  const names = await tableNames();
  expect(names).toEqual(expect.arrayContaining([
    'categories', 'products', 'sizes', 'product_sizes', 'crusts', 'crust_prices',
    'ingredients', 'product_ingredients', 'modifier_groups', 'modifier_options',
    'modifier_option_prices', 'option_rules', 'combos', 'combo_items',
  ]));
});

it('todas las columnas de dinero son enteros en centavos', async () => {
  const cols = await dataSource.query(`
    select table_name, column_name, data_type from information_schema.columns
    where table_schema='public' and column_name like '%_cents'`);
  expect(cols.length).toBeGreaterThan(0);
  for (const c of cols) expect(c.data_type).toBe('integer');
});

it('product_ingredients admite size_id nulo para recetas que aplican a todo tamaño', async () => {
  const col = await columnInfo('product_ingredients', 'size_id');
  expect(col.is_nullable).toBe('YES');
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test -- migrations-catalog`
Expected: FAIL

- [ ] **Step 3: Escribir las 13 entidades**

Una por archivo. `product_ingredients` lleva `UNIQUE (product_id, size_id, ingredient_id)`;
`modifier_option_prices` lleva `UNIQUE (modifier_option_id, size_id)`.

- [ ] **Step 4: Generar la migración y correrla**

Run: `npm run migration:generate -- src/database/migrations/catalog && npm run migration:run`

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- migrations-catalog`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog/entities backend/src/database/migrations backend/test/migrations-catalog.e2e-spec.ts
git commit -m "feat(catalog): esquema de catálogo con precios en centavos"
```

---

### Task 8: Catálogo público

**Files:**
- Create: `backend/src/modules/catalog/catalog.service.ts`
- Create: `backend/src/modules/catalog/catalog.controller.ts`
- Create: `backend/src/modules/catalog/catalog.module.ts`
- Test: `backend/test/catalog-public.e2e-spec.ts`

**Interfaces:**
- Consumes: entidades de Task 7.
- Produces: `CatalogService.getPublicCatalog(): Promise<PublicCatalogDto>`,
  `CatalogService.getProductForCustomization(id: string): Promise<ProductCustomizationDto>`,
  `GET /catalog`, `GET /catalog/products/:id`.
  `PublicCatalogDto = { categories: Array<{ id, name, products: Array<{ id, name, description, imageThumbUrl, allowsHalves, fromPriceCents }> }> }`
  donde `fromPriceCents` es el `basePriceCents` activo más bajo del producto.
  `ProductCustomizationDto` incluye tamaños con precio, masas con recargo,
  ingredientes base con `removable`, y grupos de modificadores con sus opciones,
  precios por tamaño y reglas.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve categorías con sus productos activos y el precio desde', async () => {
  const p = await seedProduct({ name: 'Napolitana', sizes: [{ size: 'Grande', basePriceCents: 720000 },
                                                            { size: 'Chica', basePriceCents: 520000 }] });
  const res = await request(server).get('/catalog');
  const prod = res.body.categories[0].products[0];
  expect(prod).toMatchObject({ id: p.id, name: 'Napolitana', fromPriceCents: 520000 });
});

// Review Focus 5
it('no lista productos borrados lógicamente, pero sigue sirviéndolos por id', async () => {
  const p = await seedProduct({ name: 'Vieja', deletedAt: new Date() });
  const lista = await request(server).get('/catalog');
  expect(JSON.stringify(lista.body)).not.toContain('Vieja');
  const porId = await request(server).get(`/catalog/products/${p.id}`);
  expect(porId.status).toBe(200);
});

it('no lista productos inactivos', async () => {
  await seedProduct({ name: 'Pausada', active: false });
  const res = await request(server).get('/catalog');
  expect(JSON.stringify(res.body)).not.toContain('Pausada');
});

// Review Focus 4
it('omite tamaños sin precio activo y no ofrece un producto que no tiene ninguno', async () => {
  const sinPrecio = await seedProduct({ name: 'SinPrecio', sizes: [] });
  const parcial = await seedProduct({ name: 'Parcial', sizes: [
    { size: 'Grande', basePriceCents: 720000 },
    { size: 'Chica', basePriceCents: 520000, active: false },
  ] });

  const lista = await request(server).get('/catalog');
  expect(JSON.stringify(lista.body)).not.toContain('SinPrecio');

  const detalle = await request(server).get(`/catalog/products/${parcial.id}`);
  expect(detalle.body.sizes.map((s: any) => s.name)).toEqual(['Grande']);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- catalog-public`
Expected: FAIL

- [ ] **Step 3: Implementar `CatalogService.getPublicCatalog`**

Filtra `deleted_at IS NULL AND active = true` en productos y categorías, y
`active = true` en `product_sizes`. Un producto sin ningún `product_sizes`
activo no se lista: ofrecerlo llevaría al cliente a una pantalla donde no puede
elegir nada.

- [ ] **Step 4: Implementar `getProductForCustomization`**

Devuelve el producto por id sin filtrar `deleted_at` (los pedidos históricos y
los links viejos lo necesitan), pero sí filtrando los tamaños y opciones
inactivos.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- catalog-public`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog backend/test/catalog-public.e2e-spec.ts
git commit -m "feat(catalog): endpoints públicos de catálogo y personalización"
```

---

### Task 9: ABM de catálogo para admin

**Files:**
- Create: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Modify: `backend/src/modules/catalog/catalog.service.ts` (altas, bajas, cambios)
- Test: `backend/test/catalog-admin.e2e-spec.ts`

**Interfaces:**
- Consumes: `RolesGuard` y `@Roles` de Task 4, `CatalogService` de Task 8.
- Produces: `POST/PATCH /admin/products`, `DELETE /admin/products/:id` (borrado
  lógico), `PATCH /admin/products/:id/availability` (activar/desactivar),
  y los ABM de `sizes`, `crusts`, `ingredients`, `modifier-groups`,
  `modifier-options` y sus precios.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('admin crea un producto con precios por tamaño', async () => {
  const res = await request(server).post('/admin/products').set(auth(adminToken))
    .send({ categoryId, name: 'Fugazzeta', allowsHalves: true,
            sizes: [{ sizeId, basePriceCents: 690000 }] });
  expect(res.status).toBe(201);
});

it('DELETE marca deleted_at y no borra la fila', async () => {
  const p = await seedProduct({ name: 'X' });
  await request(server).delete(`/admin/products/${p.id}`).set(auth(adminToken)).expect(200);
  const row = await dataSource.query('select deleted_at from products where id=$1', [p.id]);
  expect(row[0].deleted_at).not.toBeNull();
});

it('staff puede activar/desactivar un producto pero no cambiar su precio', async () => {
  const p = await seedProduct({ name: 'X' });
  await request(server).patch(`/admin/products/${p.id}/availability`)
    .set(auth(staffToken)).send({ active: false }).expect(200);
  await request(server).patch(`/admin/products/${p.id}`)
    .set(auth(staffToken)).send({ sizes: [{ sizeId, basePriceCents: 1 }] }).expect(403);
});

it('un cliente no puede tocar el ABM', async () => {
  await request(server).post('/admin/products').set(auth(customerToken)).send({}).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- catalog-admin`
Expected: FAIL

- [ ] **Step 3: Implementar el controlador y los métodos del servicio**

`@Roles('admin')` en todo salvo `PATCH /admin/products/:id/availability`, que
lleva `@Roles('admin', 'staff')` según la matriz de permisos del diseño: cocina
puede marcar que se acabó la mozzarella, no cambiar el precio.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- catalog-admin`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog backend/test/catalog-admin.e2e-spec.ts
git commit -m "feat(catalog): ABM de catálogo con permisos por rol"
```

---

### Task 10: Subida de fotos de producto

**Files:**
- Create: `backend/src/modules/catalog/product-image.service.ts`
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts` (endpoint de subida)
- Test: `backend/test/product-image.e2e-spec.ts`

**Interfaces:**
- Consumes: `loadEnv()` (`UPLOADS_DIR`, `PUBLIC_BASE_URL`), `RolesGuard`.
- Produces: `ProductImageService.store(buffer: Buffer, mime: string): Promise<{ imageUrl: string; imageThumbUrl: string }>`,
  `POST /admin/products/:id/image` (multipart). Genera dos WebP: detalle
  1200px de ancho y tarjeta 600px, con nombre derivado de un uuid.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('guarda dos tamaños en WebP y devuelve ambas URLs', async () => {
  const res = await request(server).post(`/admin/products/${p.id}/image`)
    .set(auth(adminToken)).attach('file', fixture('pizza.jpg'));
  expect(res.status).toBe(201);
  expect(res.body.imageUrl).toMatch(/\.webp$/);
  expect(res.body.imageThumbUrl).toMatch(/\.webp$/);
  expect(await widthOf(diskPathOf(res.body.imageUrl))).toBe(1200);
  expect(await widthOf(diskPathOf(res.body.imageThumbUrl))).toBe(600);
});

it('rechaza un archivo que no es imagen', async () => {
  const res = await request(server).post(`/admin/products/${p.id}/image`)
    .set(auth(adminToken)).attach('file', fixture('malicioso.pdf'));
  expect(res.status).toBe(400);
});

it('rechaza una imagen más grande que el límite', async () => {
  const res = await request(server).post(`/admin/products/${p.id}/image`)
    .set(auth(adminToken)).attach('file', fixture('enorme.jpg')); // > 8 MB
  expect(res.status).toBe(413);
});

it('staff no puede subir fotos', async () => {
  await request(server).post(`/admin/products/${p.id}/image`)
    .set(auth(staffToken)).attach('file', fixture('pizza.jpg')).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- product-image`
Expected: FAIL

- [ ] **Step 3: Implementar `ProductImageService.store`**

Procesa con `sharp`. El tipo se determina por el contenido del archivo (sharp
falla si no es imagen), no por la extensión ni por el `Content-Type` que manda
el cliente. El nombre en disco se deriva de un uuid generado en el servidor:
nunca del nombre que subió el usuario, para que no haya travesía de rutas.
Límite de 8 MB.

- [ ] **Step 4: Servir `UPLOADS_DIR` como archivos estáticos con cache**

`Cache-Control: public, max-age=31536000, immutable` — los nombres son únicos
por subida, así que la URL nueva invalida sola.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- product-image`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog backend/test/product-image.e2e-spec.ts
git commit -m "feat(catalog): subida de fotos de producto en dos tamaños WebP"
```

---

### Task 11: Configuración del local y ABM de zonas para admin

**Files:**
- Create: `backend/src/modules/store/store-admin.controller.ts`
- Create: `backend/src/modules/delivery/zones-admin.controller.ts`
- Test: `backend/test/store-admin.e2e-spec.ts`, `backend/test/zones-admin.e2e-spec.ts`

**Interfaces:**
- Consumes: `StoreSettings`, `BusinessHours`, `DeliveryZone`, `RolesGuard`.
- Produces: `GET/PATCH /admin/store-settings`, `PUT /admin/business-hours`
  (reemplaza el set completo), `POST /admin/orders/pause` y
  `POST /admin/orders/resume`; `GET/POST/PATCH/DELETE /admin/zones`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('admin pausa y reanuda la toma de pedidos', async () => {
  await request(server).post('/admin/orders/pause').set(auth(adminToken)).expect(200);
  expect((await request(server).get('/store/status')).body.acceptingOrders).toBe(false);
  await request(server).post('/admin/orders/resume').set(auth(adminToken)).expect(200);
  expect((await request(server).get('/store/status')).body.acceptingOrders).toBe(true);
});

it('staff también puede pausar pedidos cuando la cocina se saturó', async () => {
  await request(server).post('/admin/orders/pause').set(auth(staffToken)).expect(200);
});

it('staff no puede cambiar horarios ni el mínimo de compra', async () => {
  await request(server).patch('/admin/store-settings')
    .set(auth(staffToken)).send({ minOrderAmountCents: 500000 }).expect(403);
  await request(server).put('/admin/business-hours')
    .set(auth(staffToken)).send({ hours: [] }).expect(403);
});

it('rechaza un horario con formato inválido', async () => {
  await request(server).put('/admin/business-hours').set(auth(adminToken))
    .send({ hours: [{ dayOfWeek: 9, openTime: '99:99', closeTime: '23:00' }] }).expect(400);
});

it('rechaza un polígono de zona que no cierra', async () => {
  await request(server).post('/admin/zones').set(auth(adminToken))
    .send({ name: 'Mala', polygon: OPEN_RING, deliveryFeeCents: 90000,
            etaMinMinutes: 20, etaMaxMinutes: 35 }).expect(400);
});

it('rechaza una zona con ETA mínima mayor que la máxima', async () => {
  await request(server).post('/admin/zones').set(auth(adminToken))
    .send({ name: 'Mala', polygon: SQUARE_A, deliveryFeeCents: 90000,
            etaMinMinutes: 40, etaMaxMinutes: 20 }).expect(400);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- store-admin zones-admin`
Expected: FAIL

- [ ] **Step 3: Implementar `store-admin.controller.ts`**

Pausa y reanudación con `@Roles('admin', 'staff')` — la pausa es una decisión
operativa de cocina. Settings y horarios con `@Roles('admin')`.

- [ ] **Step 4: Implementar `zones-admin.controller.ts`**

`@Roles('admin')`. Valida el polígono con `ST_IsValid` y que el anillo cierre
antes de insertar: un polígono inválido rompería la resolución de zona para
todos los clientes, no solo para esa zona.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- store-admin zones-admin`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/store backend/src/modules/delivery backend/test
git commit -m "feat(store): configuración del local, pausa de pedidos y ABM de zonas"
```

---

### Task 12: Semilla de desarrollo y documentación de arranque

**Files:**
- Create: `backend/src/database/seeds/dev-seed.ts`
- Create: `backend/README.md`
- Test: `backend/test/dev-seed.e2e-spec.ts`

**Interfaces:**
- Consumes: todas las entidades anteriores.
- Produces: `npm run seed:dev`, que deja una pizzería navegable: dos zonas,
  horarios de toda la semana, tres categorías, seis productos con tamaños,
  masas, ingredientes base y extras, y un email de admin en la lista blanca
  tomado de `SEED_ADMIN_EMAIL`.

- [ ] **Step 1: Escribir el test que falla**

```ts
it('la semilla deja un catálogo navegable y un admin habilitado', async () => {
  await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
  const catalogo = await request(server).get('/catalog');
  expect(catalogo.body.categories.length).toBeGreaterThanOrEqual(3);
  expect(catalogo.body.categories.flatMap((c: any) => c.products).length).toBeGreaterThanOrEqual(6);

  const zona = await request(server).get('/zones/resolve?lat=-31.537&lng=-68.536');
  expect(zona.status).toBe(200);

  const admin = await dataSource.query(
    `select role, active from staff_allowed_emails where email='dueño@pizzeria.com'`);
  expect(admin[0]).toMatchObject({ role: 'admin', active: true });
});

it('la semilla es idempotente: correrla dos veces no duplica nada', async () => {
  await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
  await runDevSeed({ adminEmail: 'dueño@pizzeria.com' });
  const catalogo = await request(server).get('/catalog');
  const nombres = catalogo.body.categories.flatMap((c: any) => c.products).map((p: any) => p.name);
  expect(new Set(nombres).size).toBe(nombres.length);
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test -- dev-seed`
Expected: FAIL

- [ ] **Step 3: Implementar `dev-seed.ts`**

Idempotente por nombre de cada entidad. Los polígonos de las dos zonas cubren
coordenadas reales de San Juan capital, para que la app pueda probarse con
direcciones de verdad. El email de admin sale de `SEED_ADMIN_EMAIL`, nunca
hardcodeado.

- [ ] **Step 4: Escribir `README.md`**

Arranque en limpio: `docker compose up -d`, `npm run migration:run`,
`npm run seed:dev`, `npm run start:dev`. Variables de entorno con su
significado, y la aclaración de que `.env` nunca se commitea.

- [ ] **Step 5: Correr toda la suite**

Run: `npm test`
Expected: PASS — todos los tests del plan.

- [ ] **Step 6: Commit**

```bash
git add backend/src/database/seeds backend/README.md backend/test/dev-seed.e2e-spec.ts
git commit -m "feat(backend): semilla de desarrollo idempotente y documentación de arranque"
```
