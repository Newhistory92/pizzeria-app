# Configuración del local en el dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar al dueño una pantalla `/configuracion` donde ver y cambiar el horario de atención, la pausa de pedidos, el monto mínimo, las zonas de entrega (dibujadas sobre un mapa) y la lista de personal habilitado.

**Architecture:** Primero cinco cambios chicos de backend que hoy dejan la pantalla muerta o mentirosa (leer horarios, validar el alta de personal, pausa solo-admin, cambio de rol, y que `RolesGuard` haga valer el rol vigente). Después el dashboard, de abajo hacia arriba: tipos y cliente de API, módulos puros (horarios y polígonos) con tests unitarios, hooks de React Query, los componentes de cada bloque, y al final la página que arma las tres pestañas. El mapa de Google vive aislado en un solo componente para que todo lo demás se pueda testear en jsdom.

**Tech Stack:** Backend NestJS 11 + Fastify + TypeORM + PostgreSQL/PostGIS, tests Jest e2e contra base real. Dashboard Next.js 16 / React 19 / TypeScript / Tailwind v4 / TanStack Query v5 / Vitest + RTL + MSW, más `@googlemaps/js-api-loader` (dependencia nueva).

**Spec:** `docs/superpowers/specs/2026-12-24-configuracion-dashboard-design.md`

## Global Constraints

- **Rama base:** el worktree de ejecución sale de `main` (ya tiene Marketing mergeado y los tokens de vidrio).
- **Tema visual:** tokens de `dashboard/styles/tokens.css` vía valores arbitrarios (`bg-[color:var(--…)]`), **nunca hex crudo**. La pantalla es sección "Sistema": va **sin** `theme-ops-light`.
- **Superficies:** usar los helpers de `dashboard/lib/ui/surface.ts` (`SURFACE_CHROME`, `SURFACE_RAISED`, `SURFACE_SUNKEN`, `SURFACE_SCRIM`), no clases de vidrio escritas a mano.
- **Plata:** centavos enteros, columnas/campos `*_cents`, nunca float. Formateo con `formatMoneyFromCents` de `dashboard/lib/format/money.ts` (es-AR: coma decimal, punto de miles).
- **Permisos:** la pantalla entera va bajo `SessionGate requiredRoles={['admin']}`. El backend es la autoridad real.
- **Polígonos:** WKT `POLYGON((lng lat, lng lat, …))`, orden `lng lat`, anillo cerrado, SRID 4326.
- **Días de la semana:** `0 = domingo … 6 = sábado` en el backend; la interfaz muestra de lunes a domingo y traduce.
- **Horas:** se mandan como `HH:MM`; se leen tolerando `HH:MM` y `HH:MM:SS` (la columna `time` de Postgres devuelve segundos).
- **Tests de backend:** solo corren archivos `*.e2e-spec.ts`. Suite completa: `npx jest --maxWorkers=1` desde `backend/` (con más workers los e2e flakean sobre el estado de la base real compartida; no es un defecto de código).
- **Tests de dashboard:** `npx vitest run` desde `dashboard/`.
- **Copia en castellano rioplatense**, igual que el resto del dashboard ("vos", no "tú").
- **Commits:** mensaje en castellano, y cada commit termina con el trailer exacto
  `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`
  (es el trailer del proyecto, no la identidad del modelo que ejecute la tarea).

## Review Focus

Cinco cosas que el spec implica y que, si se rompen, las sufre una persona de verdad. Cada una tiene su test en la tarea que es dueña del código:

1. **Guardar horarios sin conocer los vigentes borra el horario del local.** `PUT /admin/business-hours` reemplaza la tabla entera: si la lectura falló o está cargando y el editor igual deja guardar, el local queda sin horario. → Task 10.
2. **Las horas vuelven del backend como `HH:MM:SS` y el input las necesita como `HH:MM`.** Un ida y vuelta que no normalice muestra campos vacíos o manda horas inválidas. → Task 6.
3. **Un polígono con el orden `lat lng` invertido, con el anillo abierto o autointersectado** se guarda "bien" y rompe la resolución de zona para todos los clientes. → Task 7.
4. **Un email de personal repetido con otra capitalización** (`Ana@…` vs `ana@…`): la columna es `citext`, el backend normaliza a minúsculas, y un pre-chequeo que compare tal cual lo deja pasar y termina en un 409 inesperado. → Tasks 3 y 15.
5. **El admin se deja afuera a sí mismo** desactivándose o bajándose el rol: con el arreglo de `RolesGuard` eso corta el acceso en el request siguiente y solo se revierte a mano en la base. → Task 15.

---

### Task 1: `GET /admin/business-hours`

**Files:**
- Modify: `backend/src/modules/store/store-admin.controller.ts`
- Test: `backend/test/store.e2e-spec.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `GET /admin/business-hours` → `AdminBusinessHoursDto[]` (`{ id, dayOfWeek, openTime, closeTime }`), ordenado por `dayOfWeek` ascendente. Admin-only.

- [ ] **Step 1: Write the failing tests** en el `describe` de horarios de `store.e2e-spec.ts`:
  - `it('GET /admin/business-hours devuelve el set vigente ordenado por día', …)`: tras un `PUT` con los días `3` y `1` (en ese orden), el `GET` responde 200 con dos filas, `[0].dayOfWeek === 1` y `[1].dayOfWeek === 3`, cada una con `id`, `openTime` y `closeTime`.
  - `it('conserva una franja que cruza la medianoche', …)`: un `PUT` con `openTime: '20:00'` y `closeTime: '01:00'` vuelve del `GET` con esas mismas horas (tolerando los segundos que agrega la columna `time`) — es el criterio de aceptación 4 del spec, del lado del backend.
  - `it('GET /admin/business-hours rechaza a staff', …)`: con `staffToken` responde 403.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest test/store.e2e-spec.ts -t "business-hours devuelve" --maxWorkers=1`
Expected: FAIL (404: la ruta no existe)

- [ ] **Step 3: Implement `getBusinessHours(): Promise<AdminBusinessHoursDto[]>`** en `StoreAdminController`, con `@Get('business-hours')`. Lee con `manager.query`/`dataSource.query` (`select id, day_of_week, open_time, close_time from business_hours order by day_of_week asc`) y mapea a camelCase con el mismo shape que ya arma `replaceBusinessHours`. El `@Roles(UserRole.ADMIN)` de la clase ya lo cubre.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest test/store.e2e-spec.ts --maxWorkers=1`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/store/store-admin.controller.ts backend/test/store.e2e-spec.ts
git commit -m "feat(backend-store): endpoint para leer el horario de atención vigente"
```

---

### Task 2: Pausar pedidos pasa a ser solo de admin

**Files:**
- Modify: `backend/src/modules/store/store-admin.controller.ts` (quitar el `@Roles(UserRole.ADMIN, UserRole.STAFF)` de `pause` y `resume`, y actualizar el comentario de clase que hoy documenta esa excepción)
- Modify: `dashboard/components/kitchen/kitchen-header.tsx:15` (`CAN_TOGGLE_ACCEPTING`)
- Test: `backend/test/store.e2e-spec.ts`, `dashboard/components/kitchen/kitchen-header.test.tsx`

**Interfaces:**
- Consumes: nada.
- Produces: `POST /admin/orders/pause` y `/resume` quedan admin-only. En el dashboard, `CAN_TOGGLE_ACCEPTING` pasa a `new Set(['admin'])`.

- [ ] **Step 1: Write the failing tests**
  - Backend, en `store.e2e-spec.ts`: `it('staff ya no puede pausar ni reanudar', …)` — `POST /admin/orders/pause` y `POST /admin/orders/resume` con `staffToken` responden 403; con `adminToken` siguen respondiendo 200. Si existe un test previo que afirma que staff **sí** puede pausar, se reemplaza por este (es el cambio de decisión, no una regresión).
  - Dashboard, en `kitchen-header.test.tsx`: `it('staff no ve el botón de pausar', …)` — renderizado con `role="staff"`, `screen.queryByRole('button', { name: /pausar|reanudar/i })` es `null`, y el estado del local (p. ej. el texto "Tomando pedidos"/"Pausado a mano") **sí** se muestra. El test existente que cubre staff pausando se actualiza a admin.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest test/store.e2e-spec.ts -t "staff ya no puede" --maxWorkers=1` y `cd dashboard && npx vitest run components/kitchen/kitchen-header.test.tsx`
Expected: FAIL (hoy staff recibe 200 y ve el botón)

- [ ] **Step 3: Implement** el cambio en los dos lados. En el backend alcanza con borrar el decorador `@Roles(...)` de los dos handlers (la clase ya es admin-only) y reescribir el párrafo del comentario de clase que explicaba la excepción, dejando dicho que la decisión del dueño del 2026-12-24 la eliminó. En el dashboard, `CAN_TOGGLE_ACCEPTING` queda `new Set(['admin'])` y su comentario cita la misma decisión.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest test/store.e2e-spec.ts --maxWorkers=1` y `cd dashboard && npx vitest run components/kitchen/`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/store/store-admin.controller.ts backend/test/store.e2e-spec.ts dashboard/components/kitchen/kitchen-header.tsx dashboard/components/kitchen/kitchen-header.test.tsx
git commit -m "feat(permisos): pausar la toma de pedidos pasa a ser solo de admin"
```

---

### Task 3: ABM de personal — validación, duplicado y cambio de rol

**Files:**
- Modify: `backend/src/modules/auth/staff-admin.controller.ts`
- Modify: `backend/src/modules/auth/staff-whitelist.service.ts`
- Test: `backend/test/auth-staff.e2e-spec.ts`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `POST /admin/staff-emails` valida `email` (forma básica `algo@algo.algo`) y `role ∈ {admin, staff, rider}` → 400 si no; email ya existente (comparando en minúsculas) → **409**.
  - `PATCH /admin/staff-emails/:email` acepta `{ active?: boolean; role?: 'admin'|'staff'|'rider' }`; sin ninguno de los dos → 400; `role` fuera del set → 400. Devuelve la fila actualizada.
  - `StaffWhitelistService.update(email, { active?, role? }): Promise<StaffAllowedEmail | null>` reemplaza a `setActive` (que se elimina; su único llamador es este controller).

- [ ] **Step 1: Write the failing tests** en `auth-staff.e2e-spec.ts`:
  - `it('rechaza un alta con email inválido', …)` → 400.
  - `it('rechaza un alta con un rol que no es de personal', …)` → `role: 'customer'` y `role: 'pizzero'` responden 400.
  - `it('rechaza un alta duplicada con 409, sin importar mayúsculas', …)` → alta de `Nuevo@Pizzeria.com` tras `nuevo@pizzeria.com` responde 409 (no 500), y el cuerpo trae un `message` no vacío.
  - `it('cambia el rol de un email ya habilitado', …)` → `PATCH` con `{ role: 'staff' }` sobre un email `admin` responde 200 con `role === 'staff'` y `active` intacto.
  - `it('un PATCH vacío o con rol inválido es 400', …)`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest test/auth-staff.e2e-spec.ts --maxWorkers=1`
Expected: FAIL (hoy el duplicado revienta como 500 y el `PATCH` ignora `role`)

- [ ] **Step 3: Implement** la validación en `StaffAdminController` (mismo estilo de guardas privadas que `StoreAdminController`: `assertEmail`, `assertStaffRole`) y `update` en `StaffWhitelistService`. El duplicado se chequea con un `findOne` por email normalizado **antes** de insertar y se lanza `ConflictException` con un mensaje que nombre el email; no se atrapa el error de Postgres.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest test/auth-staff.e2e-spec.ts --maxWorkers=1`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/auth/staff-admin.controller.ts backend/src/modules/auth/staff-whitelist.service.ts backend/test/auth-staff.e2e-spec.ts
git commit -m "feat(backend-auth): validación, 409 y cambio de rol en el ABM de personal"
```

---

### Task 4: `RolesGuard` hace valer el rol vigente, no el del token

**Files:**
- Modify: `backend/src/common/roles.guard.ts:59-70`
- Test: `backend/test/auth-staff.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 3 (`PATCH` con `role`), para poder cambiar el rol en el test.
- Produces: para cualquier token cuyo `payload.role !== 'customer'`, los roles exigidos se comparan contra el rol vigente de `staff_allowed_emails`, y `request.user.role` lleva ese rol vigente.

**Por qué:** hoy el guard compara `requiredRoles` contra `payload.role` (el rol **congelado en el JWT**) y después consulta el rol vigente solo para chequear que no sea `null`. Un admin bajado a `staff` conserva permisos de admin hasta que vence su token (12 h).

- [ ] **Step 1: Write the failing tests** en `auth-staff.e2e-spec.ts`:
  - `it('bajar de rol corta el acceso de admin en el request siguiente', …)`: token firmado como `admin`, fila cambiada a `staff`, luego `GET /admin/store-settings` → 403.
  - `it('subir de rol habilita sin volver a loguearse', …)`: token firmado como `staff`, fila cambiada a `admin`, luego `GET /admin/store-settings` → 200.
  - `it('un cliente con token vigente no consulta la lista blanca', …)`: el test existente de cliente tiene que seguir pasando sin cambios (el camino `customer` no se toca).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest test/auth-staff.e2e-spec.ts -t "rol" --maxWorkers=1`
Expected: FAIL (el primero da 200 donde se espera 403)

- [ ] **Step 3: Implement** en `canActivate`: mover el chequeo de `requiredRoles` para después de resolver `currentRole`, comparar contra `currentRole` cuando `payload.role !== UserRole.CUSTOMER` (y contra `payload.role` cuando sí es `customer`, que no tiene fila), y asignar `request.user = { ...payload, role: currentRole ?? payload.role }`. El `ForbiddenException` de revocación (`currentRole === null`) se mantiene y sigue teniendo prioridad sobre el de permisos. Comentario explicando por qué el rol del token no alcanza.

- [ ] **Step 4: Run the whole backend suite** — es el cambio de mayor alcance del plan: toca el chequeo de permisos de todos los endpoints.

Run: `cd backend && npx jest --maxWorkers=1`
Expected: PASS, suite completa sin fallos

- [ ] **Step 5: Commit**

```bash
git add backend/src/common/roles.guard.ts backend/test/auth-staff.e2e-spec.ts
git commit -m "fix(backend-auth): el guard valida el rol vigente, no el congelado en el JWT"
```

---

### Task 5: Tipos y cliente de API de configuración

**Files:**
- Create: `dashboard/lib/config/types.ts`
- Create: `dashboard/lib/config/api.ts`
- Test: `dashboard/lib/config/api.test.ts`

**Interfaces:**
- Consumes: `apiFetch` de `dashboard/lib/api/client.ts`; Tasks 1 y 3 (endpoints nuevos).
- Produces, en `types.ts`:

```ts
export interface StoreSettings { id: number; acceptingOrders: boolean; minOrderAmountCents: number; reportDayCutoffHour: number; timezone: string; }
export interface BusinessHoursEntry { id: string; dayOfWeek: number; openTime: string; closeTime: string; }
export interface BusinessHoursInput { dayOfWeek: number; openTime: string; closeTime: string; }
export interface AdminZone { id: string; name: string; polygon: string; deliveryFeeCents: number; etaMinMinutes: number; etaMaxMinutes: number; active: boolean; }
export interface CreateZoneInput { name: string; polygon: string; deliveryFeeCents: number; etaMinMinutes: number; etaMaxMinutes: number; active?: boolean; }
export interface UpdateZoneInput { name?: string; polygon?: string; deliveryFeeCents?: number; etaMinMinutes?: number; etaMaxMinutes?: number; active?: boolean; }
export type StaffRole = 'admin' | 'staff' | 'rider';
export interface StaffAllowedEmail { id: string; email: string; role: StaffRole; active: boolean; invitedBy: string | null; createdAt: string; }
export interface CreateStaffEmailInput { email: string; role: StaffRole; }
export interface UpdateStaffEmailInput { active?: boolean; role?: StaffRole; }
export interface LatLng { lat: number; lng: number; }
```

  y en `api.ts`:

```ts
fetchStoreSettings(token: string): Promise<StoreSettings>                                  // GET /admin/store-settings
updateStoreSettings(token: string, input: { acceptingOrders?: boolean; minOrderAmountCents?: number }): Promise<StoreSettings>  // PATCH /admin/store-settings
fetchBusinessHours(token: string): Promise<BusinessHoursEntry[]>                           // GET /admin/business-hours
replaceBusinessHours(token: string, hours: BusinessHoursInput[]): Promise<BusinessHoursEntry[]>  // PUT /admin/business-hours, body { hours }
fetchZones(token: string): Promise<AdminZone[]>                                            // GET /admin/zones
createZone(token: string, input: CreateZoneInput): Promise<AdminZone>                      // POST /admin/zones
updateZone(token: string, id: string, input: UpdateZoneInput): Promise<AdminZone>          // PATCH /admin/zones/:id
deactivateZone(token: string, id: string): Promise<{ ok: true }>                           // DELETE /admin/zones/:id
fetchStaffEmails(token: string): Promise<StaffAllowedEmail[]>                              // GET /admin/staff-emails
createStaffEmail(token: string, input: CreateStaffEmailInput): Promise<StaffAllowedEmail>  // POST /admin/staff-emails
updateStaffEmail(token: string, email: string, input: UpdateStaffEmailInput): Promise<StaffAllowedEmail>  // PATCH /admin/staff-emails/:email
```

**No duplicar:** `fetchStoreStatus`, `pauseOrders` y `resumeOrders` ya existen en `dashboard/lib/orders/api.ts`; se reusan desde ahí.

- [ ] **Step 1: Write the failing tests** en `api.test.ts`, con MSW (`server` de `dashboard/test/msw/server.ts`), siguiendo el estilo de `lib/marketing/api.test.ts`:
  - cada función pega a su path y método, y manda `Authorization: Bearer <token>`;
  - `replaceBusinessHours` envuelve el array en `{ hours }`;
  - `updateStaffEmail` escapa el email en la URL (`it('escapa el email en la URL', …)`: `a+b@x.com` llega como `a%2Bb%40x.com`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run lib/config/api.test.ts`
Expected: FAIL (módulo inexistente)

- [ ] **Step 3: Implement** `types.ts` y `api.ts`. Para `POST`/`PATCH` con cuerpo JSON, copiar el wrapper `sendJson` de `lib/marketing/api.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run lib/config/api.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/config/types.ts dashboard/lib/config/api.ts dashboard/lib/config/api.test.ts
git commit -m "feat(dashboard-config): tipos y cliente de API de configuración del local"
```

---

### Task 6: Módulo puro de horarios

**Files:**
- Create: `dashboard/lib/config/hours.ts`
- Test: `dashboard/lib/config/hours.test.ts`

**Interfaces:**
- Consumes: `BusinessHoursEntry`, `BusinessHoursInput` de Task 5.
- Produces:

```ts
export interface WeekDay { dayOfWeek: number; label: string; }
export const WEEK_DAYS: readonly WeekDay[];   // lunes(1) … sábado(6), domingo(0) al final
export interface HoursRowDraft { dayOfWeek: number; open: boolean; openTime: string; closeTime: string; }
export function toInputTime(value: string): string;                        // "20:00:00" → "20:00"
export function crossesMidnight(openTime: string, closeTime: string): boolean;   // close <= open
export function nextDayLabel(dayOfWeek: number): string;                   // 2 → "miércoles"
export function draftFromEntries(entries: BusinessHoursEntry[]): HoursRowDraft[];   // siempre 7 filas, en orden de WEEK_DAYS
export function validateHoursDraft(rows: HoursRowDraft[]): Record<number, string>; // dayOfWeek → mensaje; {} si está todo bien
export function hoursInputFromDraft(rows: HoursRowDraft[]): BusinessHoursInput[];   // solo los días abiertos, horas como "HH:MM"
```

- [ ] **Step 1: Write the failing tests** en `hours.test.ts`:
  - `toInputTime` normaliza `"20:00:00"` → `"20:00"` y deja `"20:00"` igual (**Review Focus 2**).
  - `draftFromEntries([])` devuelve 7 filas, todas con `open: false`.
  - `draftFromEntries` con una fila de `dayOfWeek: 2`, `openTime: "19:30:00"` la ubica en la posición del martes, con `open: true` y `openTime: "19:30"`.
  - `crossesMidnight('20:00', '01:00')` es `true`; `('19:00', '23:30')` es `false`; `('20:00', '20:00')` es `true`.
  - `nextDayLabel(2)` es `'miércoles'`; `nextDayLabel(6)` es `'domingo'`; `nextDayLabel(0)` es `'lunes'`.
  - `validateHoursDraft` marca: día abierto sin hora de apertura, día abierto sin hora de cierre, y cierre **igual** a apertura con el mensaje `'La hora de cierre no puede ser igual a la de apertura'`; un día cerrado con horas vacías no se marca; cierre menor que apertura **no** se marca (cruza la medianoche y es válido).
  - `hoursInputFromDraft` omite los días cerrados, conserva el orden y emite horas `HH:MM`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run lib/config/hours.test.ts`
Expected: FAIL (módulo inexistente)

- [ ] **Step 3: Implement `hours.ts`.** Los nombres de los días van en minúscula (`'lunes'`, `'martes'`, …) y la interfaz los capitaliza donde haga falta; `WEEK_DAYS` es la única fuente del orden de la semana.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run lib/config/hours.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/config/hours.ts dashboard/lib/config/hours.test.ts
git commit -m "feat(dashboard-config): helpers de horario de atención"
```

---

### Task 7: Módulo puro de polígonos

**Files:**
- Create: `dashboard/lib/config/polygon.ts`
- Test: `dashboard/lib/config/polygon.test.ts`

**Interfaces:**
- Consumes: `LatLng` de Task 5.
- Produces:

```ts
export function pathToWkt(path: LatLng[]): string;          // cierra el anillo; emite "POLYGON((lng lat, …))"
export function wktToPath(wkt: string): LatLng[];           // devuelve el camino ABIERTO (sin repetir el primer punto)
export function isSelfIntersecting(path: LatLng[]): boolean;
export function validateZoneShape(path: LatLng[]): string | null;   // null = válido
```

Es el único lugar del dashboard donde se traduce entre el `lat,lng` de Google y el `lng lat` del WKT. **Review Focus 3** vive acá.

- [ ] **Step 1: Write the failing tests** en `polygon.test.ts`:
  - `pathToWkt` de un triángulo emite `POLYGON((lng lat, lng lat, lng lat, lng lat))` con el **primer punto repetido al final** y con la longitud **antes** que la latitud — el test afirma la cadena exacta, con coordenadas de San Juan (longitud negativa cercana a -68, latitud negativa cercana a -31), de modo que un orden invertido no pueda pasar.
  - `wktToPath(pathToWkt(p))` devuelve `p` (ida y vuelta), sin el punto repetido.
  - `wktToPath` tolera espacios extra y mayúsculas (`POLYGON ((…))`).
  - `isSelfIntersecting` es `false` para un cuadrado y `true` para un "moño" (cuadrado con dos vértices cruzados).
  - `validateZoneShape` devuelve un mensaje para 0, 1 y 2 vértices; para un polígono con 3 vértices repetidos (todos iguales); y para uno autointersectado. Devuelve `null` para un cuadrado.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run lib/config/polygon.test.ts`
Expected: FAIL (módulo inexistente)

- [ ] **Step 3: Implement `polygon.ts`.** `isSelfIntersecting` compara cada par de segmentos no adyacentes con un test de orientación (producto cruzado) — O(n²), que para una decena de vértices sobra. Los mensajes de `validateZoneShape` son los que ve el admin: en castellano, diciendo qué hacer ("La zona necesita al menos 3 puntos", "La zona se cruza a sí misma: corregí los puntos").

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run lib/config/polygon.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/config/polygon.ts dashboard/lib/config/polygon.test.ts
git commit -m "feat(dashboard-config): conversión y validación de polígonos de zona"
```

---

### Task 8: Hooks de datos y clave compartida del estado del local

**Files:**
- Create: `dashboard/lib/config/use-config.ts`
- Create: `dashboard/lib/orders/keys.ts`
- Modify: `dashboard/components/kitchen/kitchen-header.tsx` (importar `STORE_STATUS_KEY` en vez de declararla)
- Test: `dashboard/lib/config/use-config.test.tsx`

**Interfaces:**
- Consumes: `api.ts` de Task 5.
- Produces:

```ts
// dashboard/lib/orders/keys.ts
export const STORE_STATUS_KEY = ['store-status'] as const;

// dashboard/lib/config/use-config.ts
export const STORE_SETTINGS_KEY = ['store-settings'] as const;
export const BUSINESS_HOURS_KEY = ['business-hours'] as const;
export const ZONES_KEY = ['zones'] as const;
export const STAFF_EMAILS_KEY = ['staff-emails'] as const;
export function useStoreSettings(token: string): UseQueryResult<StoreSettings>;
export function useBusinessHours(token: string): UseQueryResult<BusinessHoursEntry[]>;
export function useZones(token: string): UseQueryResult<AdminZone[]>;
export function useStaffEmails(token: string): UseQueryResult<StaffAllowedEmail[]>;
```

Las mutaciones viven en los componentes, con `useMutation` + `invalidateQueries` sobre estas claves (mismo patrón que Marketing).

- [ ] **Step 1: Write the failing tests** en `use-config.test.tsx` (con MSW y un `QueryClientProvider`, estilo `lib/marketing/use-marketing.test.tsx`): cada hook resuelve con los datos del endpoint que le corresponde, y `useStoreSettings` expone el error cuando el endpoint falla con 500.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run lib/config/use-config.test.tsx`
Expected: FAIL (módulo inexistente)

- [ ] **Step 3: Implement** los hooks y mover la constante. `kitchen-header.tsx` importa `STORE_STATUS_KEY` de `lib/orders/keys.ts` y borra su declaración local; el valor del array no cambia, así que la caché sigue siendo la misma.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run lib/config/ components/kitchen/`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/config/use-config.ts dashboard/lib/config/use-config.test.tsx dashboard/lib/orders/keys.ts dashboard/components/kitchen/kitchen-header.tsx
git commit -m "feat(dashboard-config): hooks de datos y clave compartida del estado del local"
```

---

### Task 9: Bloque "Estado ahora"

**Files:**
- Create: `dashboard/components/config/store-status-card.tsx`
- Test: `dashboard/components/config/store-status-card.test.tsx`

**Interfaces:**
- Consumes: `fetchStoreStatus`, `pauseOrders`, `resumeOrders` de `lib/orders/api.ts`, el tipo `StoreStatus` de `lib/orders/types.ts`, y `STORE_STATUS_KEY` de `lib/orders/keys.ts` (Task 8).
- Produces:

```ts
export function storeStatusLabel(status: StoreStatus): { title: string; detail: string };
export function StoreStatusCard({ token }: { token: string }): JSX.Element;
```

- [ ] **Step 1: Write the failing tests** en `store-status-card.test.tsx`:
  - `storeStatusLabel` devuelve los cuatro pares, uno por combinación:
    - `open: true, acceptingOrders: true` → título `'Tomando pedidos'`;
    - `open: true, acceptingOrders: false` → título `'Pausado a mano'`, con un `detail` que menciona que el horario sigue abierto;
    - `open: false, acceptingOrders: true` → título `'Cerrado por horario'`, con un `detail` que dice que no hace falta pausar;
    - `open: false, acceptingOrders: false` → título `'Cerrado por horario y pausado a mano'`, con un `detail` que aclara que reanudar solo no alcanza.
  - El card muestra el título del estado y un botón `'Pausar la toma de pedidos'` cuando está tomando pedidos; clickearlo llama a `POST /admin/orders/pause` (MSW) y refresca el estado.
  - `it('muestra el error cuando pausar falla', …)`: con el endpoint en 500, el mensaje de error aparece en el bloque y el botón vuelve a quedar habilitado.
  - `it('no muestra ninguna hora concreta', …)`: con un estado `open: true`, el texto renderizado no contiene `/\d{1,2}:\d{2}/` — el bloque solo afirma lo que afirma el backend (decisión del spec).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/store-status-card.test.tsx`
Expected: FAIL (componente inexistente)

- [ ] **Step 3: Implement** el componente sobre `SURFACE_RAISED`, con `useQuery` sobre `STORE_STATUS_KEY` y una `useMutation` que invalida esa clave al terminar.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/store-status-card.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/store-status-card.tsx dashboard/components/config/store-status-card.test.tsx
git commit -m "feat(dashboard-config): bloque de estado del local con pausa y reanudación"
```

---

### Task 10: Editor de horarios

**Files:**
- Create: `dashboard/components/config/hours-editor.tsx`
- Test: `dashboard/components/config/hours-editor.test.tsx`

**Interfaces:**
- Consumes: `useBusinessHours`, `BUSINESS_HOURS_KEY` (Task 8), `replaceBusinessHours` (Task 5), todo `hours.ts` (Task 6), `STORE_STATUS_KEY` (Task 8).
- Produces: `export function HoursEditor({ token }: { token: string }): JSX.Element;`

- [ ] **Step 1: Write the failing tests** en `hours-editor.test.tsx`:
  - `it('no deja guardar mientras no se conoce el horario vigente', …)` — **Review Focus 1**: con `GET /admin/business-hours` colgado (MSW con una promesa sin resolver) no hay botón "Guardar" habilitado ni inputs editables; con el `GET` en 500, se muestra el error y un botón "Reintentar", y sigue sin haber forma de guardar. El test afirma además que **nunca** se emitió un `PUT`.
  - `it('muestra el horario vigente, con los días sin fila como cerrados', …)`: con una sola fila (martes 19:30–00:30), el martes aparece abierto con `19:30` y `00:30`, y los otros seis como cerrados.
  - `it('etiqueta las franjas que cruzan la medianoche', …)`: el martes 19:30–00:30 muestra un texto que nombra el miércoles.
  - `it('guarda solo los días abiertos', …)`: marcar el lunes como abierto 20:00–23:00 y guardar manda un `PUT` cuyo body es `{ hours: [...] }` con las dos filas esperadas y ninguna de los días cerrados.
  - `it('rechaza cierre igual a apertura sin mandar nada', …)`: el mensaje aparece en la fila y no hubo `PUT`.
  - `it('refresca el estado del local al guardar', …)`: tras un guardado exitoso se invalida `['store-status']` (verificable espiando `queryClient.invalidateQueries` o comprobando que se vuelve a pedir `/store/status`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/hours-editor.test.tsx`
Expected: FAIL (componente inexistente)

- [ ] **Step 3: Implement** el editor. El estado local arranca `null` y solo se inicializa con `draftFromEntries(data)` cuando la query **resolvió con datos**; mientras `data` sea `undefined` (cargando o error) se renderiza el estado correspondiente y no hay formulario. Indicador de "Cambios sin guardar" comparando el borrador con lo último conocido del backend.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/hours-editor.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/hours-editor.tsx dashboard/components/config/hours-editor.test.tsx
git commit -m "feat(dashboard-config): editor del horario de atención"
```

---

### Task 11: Monto mínimo y bloque del día comercial

**Files:**
- Create: `dashboard/components/config/general-settings.tsx`
- Test: `dashboard/components/config/general-settings.test.tsx`

**Interfaces:**
- Consumes: `useStoreSettings`, `STORE_SETTINGS_KEY` (Task 8), `updateStoreSettings` (Task 5), `formatMoneyFromCents` (`lib/format/money.ts`).
- Produces: `export function GeneralSettings({ token }: { token: string }): JSX.Element;`

- [ ] **Step 1: Write the failing tests** en `general-settings.test.tsx`:
  - `it('muestra el mínimo en es-AR y lo guarda en centavos', …)`: con `minOrderAmountCents: 125000` el campo muestra `1.250,00`; escribir `2.000,50` y guardar manda un `PATCH` con `{ minOrderAmountCents: 200050 }`.
  - `it('muestra "sin mínimo" cuando es 0', …)`.
  - `it('rechaza un monto que no es un número', …)`: no se emite `PATCH` y aparece un mensaje.
  - `it('muestra la zona horaria y la hora de corte sin poder editarlas', …)`: los dos valores aparecen como texto y no hay ningún `input`/`select` asociado a ellos; el bloque explica que de eso dependen los reportes.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/general-settings.test.tsx`
Expected: FAIL (componente inexistente)

- [ ] **Step 3: Implement.** Para parsear el monto en es-AR, reusar lo que ya hace la pantalla de productos/stock para precios (buscar el helper existente antes de escribir uno nuevo; si no hay ninguno exportado, agregar `parseMoneyToCents(value: string): number | null` a `lib/format/money.ts` con sus tests).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/general-settings.test.tsx lib/format/`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/general-settings.tsx dashboard/components/config/general-settings.test.tsx dashboard/lib/format/
git commit -m "feat(dashboard-config): monto mínimo de pedido y datos del día comercial"
```

---

### Task 12: Componente de mapa aislado

**Files:**
- Create: `dashboard/components/config/zone-map.tsx`
- Modify: `dashboard/package.json` (agregar `@googlemaps/js-api-loader` y `@types/google.maps`)
- Modify: `dashboard/.env.example` (agregar `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=`)
- Test: `dashboard/components/config/zone-map.test.tsx`

**Interfaces:**
- Consumes: `AdminZone`, `LatLng` (Task 5); `wktToPath` (Task 7).
- Produces:

```ts
export const SAN_JUAN_CENTER: LatLng;                 // centro de la ciudad de San Juan
export const MAP_UNAVAILABLE_MESSAGE: string;         // texto exacto del estado sin mapa
export interface ZoneMapProps {
  apiKey: string | undefined;
  zones: AdminZone[];
  highlightedZoneId?: string | null;
  draftPath?: LatLng[] | null;                        // no-null = modo dibujo/edición
  onDraftPathChange?: (path: LatLng[]) => void;
  onUnavailable?: (message: string) => void;
}
export function ZoneMap(props: ZoneMapProps): JSX.Element;
```

Es la única frontera con Google Maps: todo lo demás de la pestaña de zonas tiene que poder testearse sin él.

- [ ] **Step 1: Write the failing tests** en `zone-map.test.tsx`, mockeando `@googlemaps/js-api-loader` con `vi.mock`:
  - `it('sin API key muestra el estado sin mapa y avisa', …)`: con `apiKey: undefined` renderiza `MAP_UNAVAILABLE_MESSAGE`, llama a `onUnavailable` y **no** instancia el `Loader`.
  - `it('si el script falla muestra el mismo estado', …)`: con el `Loader` mockeado rechazando, aparece el estado sin mapa.
  - `it('con API key carga el mapa una sola vez', …)`: el `Loader` se instancia una vez aunque el componente re-renderice con zonas nuevas.
  - `it('nunca muestra una caja de texto para pegar el polígono', …)`: en el estado sin mapa no hay ningún `textbox` cuyo valor o etiqueta mencione `POLYGON`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/zone-map.test.tsx`
Expected: FAIL (componente y dependencia inexistentes)

- [ ] **Step 3: Install the dependency and implement.** `npm install @googlemaps/js-api-loader` y `npm install -D @types/google.maps` desde `dashboard/`. El componente carga la librería `drawing` además de la base, dibuja cada zona como `google.maps.Polygon` (las inactivas con menos opacidad), encuadra con `fitBounds` sobre todas las zonas o cae en `SAN_JUAN_CENTER` con zoom de ciudad cuando no hay ninguna, y en modo dibujo usa `DrawingManager` y propaga el camino con `onDraftPathChange` en cada cambio de vértice. Toda la conversión de coordenadas pasa por `polygon.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/zone-map.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/zone-map.tsx dashboard/components/config/zone-map.test.tsx dashboard/package.json dashboard/package-lock.json dashboard/.env.example
git commit -m "feat(dashboard-config): componente de mapa de zonas con degradación sin API key"
```

---

### Task 13: Lista de zonas

**Files:**
- Create: `dashboard/components/config/zone-list.tsx`
- Test: `dashboard/components/config/zone-list.test.tsx`

**Interfaces:**
- Consumes: `useZones`, `ZONES_KEY` (Task 8), `updateZone`, `deactivateZone` (Task 5), `formatMoneyFromCents`.
- Produces:

```ts
export interface ZoneListProps {
  token: string;
  zones: AdminZone[];
  selectedZoneId: string | null;
  onSelect: (zoneId: string) => void;
  onEdit: (zone: AdminZone) => void;
  onNew: () => void;
}
export function ZoneList(props: ZoneListProps): JSX.Element;
```

- [ ] **Step 1: Write the failing tests** en `zone-list.test.tsx`:
  - `it('muestra costo, ETA y estado de cada zona', …)`: `80000` centavos se ve como `800,00`, el rango como `20–35 min`, y la zona inactiva se rotula `Inactiva`.
  - `it('avisa que desactivar no borra', …)`: el panel de confirmación nombra que la zona deja de resolverse para pedidos nuevos y que las direcciones existentes la siguen apuntando; confirmar llama al `DELETE`.
  - `it('reactiva con un PATCH active: true', …)`.
  - `it('muestra el error de la fila cuando el PATCH falla', …)`: con el endpoint en 500 el mensaje queda junto a esa fila y la fila vuelve a quedar operable (no se traga la falla).
  - `it('selecciona y edita', …)`: clickear la fila llama a `onSelect` con su id; el botón "Editar" llama a `onEdit` con la zona.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/zone-list.test.tsx`
Expected: FAIL (componente inexistente)

- [ ] **Step 3: Implement.** Las mutaciones de activar/desactivar viven acá e invalidan `ZONES_KEY`; el panel de confirmación sigue el patrón de `components/marketing/catalog-tab.tsx`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/zone-list.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/zone-list.tsx dashboard/components/config/zone-list.test.tsx
git commit -m "feat(dashboard-config): lista de zonas de entrega con activación y baja lógica"
```

---

### Task 14: Editor de zona

**Files:**
- Create: `dashboard/components/config/zone-editor.tsx`
- Test: `dashboard/components/config/zone-editor.test.tsx`

**Interfaces:**
- Consumes: `ZoneMap` (Task 12), `validateZoneShape`/`pathToWkt`/`wktToPath` (Task 7), `createZone`/`updateZone` (Task 5), `ZONES_KEY` (Task 8).
- Produces:

```ts
export interface ZoneEditorProps {
  token: string;
  zone: AdminZone | null;            // null = alta
  apiKey: string | undefined;
  onClose: () => void;
}
export function ZoneEditor(props: ZoneEditorProps): JSX.Element;
```

- [ ] **Step 1: Write the failing tests** en `zone-editor.test.tsx` (con `ZoneMap` mockeado por un doble que expone un botón para simular el dibujo de un camino):
  - `it('da de alta una zona con su polígono', …)`: el `POST` lleva `polygon` en WKT con el anillo cerrado, `deliveryFeeCents` entero, y los ETA como enteros.
  - `it('no manda polygon cuando no se tocó la forma', …)`: editar solo el costo de una zona existente emite un `PATCH` **sin** la clave `polygon`.
  - `it('manda polygon cuando sí se redibujó', …)`.
  - `it('bloquea un polígono inválido sin llegar al backend', …)`: un camino de 2 puntos y uno autointersectado muestran el mensaje de `validateZoneShape` junto al mapa y no emiten request.
  - `it('bloquea ETA mínimo mayor que el máximo', …)`.
  - `it('muestra el mensaje del backend cuando rechaza la geometría', …)`: con el `POST` respondiendo 400 y un `message`, ese texto aparece junto al mapa.
  - `it('sin mapa deja editar costo, ETA y nombre pero no dibujar', …)`: con `apiKey: undefined`, el formulario guarda un `PATCH` sin `polygon` y no hay ningún control de dibujo.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/zone-editor.test.tsx`
Expected: FAIL (componente inexistente)

- [ ] **Step 3: Implement.** Un estado `pathTouched` (mismo patrón que `itemsTouched` de `components/marketing/combo-editor.tsx`) decide si `polygon` viaja en el `PATCH`. En alta, `polygon` siempre es obligatorio: sin mapa, el botón de guardar explica que para crear una zona hace falta el mapa.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/zone-editor.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/zone-editor.tsx dashboard/components/config/zone-editor.test.tsx
git commit -m "feat(dashboard-config): editor de zona de entrega con validación local del polígono"
```

---

### Task 15: Pestaña de personal habilitado

**Files:**
- Create: `dashboard/components/config/staff-tab.tsx`
- Test: `dashboard/components/config/staff-tab.test.tsx`

**Interfaces:**
- Consumes: `useStaffEmails`, `STAFF_EMAILS_KEY` (Task 8), `createStaffEmail`, `updateStaffEmail` (Task 5), `formatHistoryDate` (`lib/format/date.ts`).
- Produces:

```ts
export function StaffTab({ token, currentEmail }: { token: string; currentEmail: string }): JSX.Element;
```

- [ ] **Step 1: Write the failing tests** en `staff-tab.test.tsx`:
  - `it('lista email, rol, estado, quién invitó y fecha', …)`.
  - `it('invita con el email en minúsculas', …)`: tipear `Nuevo@Pizzeria.com` manda `POST` con `email: 'nuevo@pizzeria.com'`.
  - `it('avisa el duplicado antes de mandar, ignorando mayúsculas', …)` — **Review Focus 4**: con `ana@pizzeria.com` ya en la lista, invitar `ANA@pizzeria.com` muestra el aviso y **no** emite `POST`.
  - `it('muestra el 409 del backend cuando la lista estaba vieja', …)`: con el `POST` respondiendo 409 y un `message`, ese texto aparece en el formulario (no un error genérico).
  - `it('cambia el rol de una fila', …)` y `it('desactiva y reactiva una fila', …)`.
  - `it('no deja tocar la propia fila', …)` — **Review Focus 5**: para la fila cuyo email es `currentEmail`, los controles de desactivar y de cambiar rol están deshabilitados y hay un texto que explica por qué.
  - `it('dice que invitar no avisa a nadie y que un repartidor todavía no se puede asignar', …)`: los dos textos están presentes, junto con el de que dar de baja corta el acceso de inmediato.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run components/config/staff-tab.test.tsx`
Expected: FAIL (componente inexistente)

- [ ] **Step 3: Implement.** La comparación de duplicados normaliza los dos lados con `toLowerCase()` antes de comparar; la del candado también (`currentEmail` puede venir con otra capitalización desde la sesión).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd dashboard && npx vitest run components/config/staff-tab.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/config/staff-tab.tsx dashboard/components/config/staff-tab.test.tsx
git commit -m "feat(dashboard-config): pestaña de personal habilitado"
```

---

### Task 16: La página `/configuracion`

**Files:**
- Create: `dashboard/app/(shell)/configuracion/page.tsx`
- Test: `dashboard/app/(shell)/configuracion/page.test.tsx`

**Interfaces:**
- Consumes: `SessionGate`/`useGateSession` (`components/session/session-gate.tsx`), `StoreStatusCard` (9), `HoursEditor` (10), `GeneralSettings` (11), `ZoneMap` (12), `ZoneList` (13), `ZoneEditor` (14), `StaffTab` (15), `useZones` (8).
- Produces: la ruta `/configuracion`, que el sidebar ya enlaza (`components/shell/nav-items.ts:42`).

- [ ] **Step 1: Write the failing tests** en `page.test.tsx`, siguiendo el estilo de `app/(shell)/marketing/page.test.tsx`:
  - `it('staff no entra', …)`: con sesión `staff` redirige igual que `/marketing`.
  - `it('admin ve las tres pestañas y arranca en Local', …)`.
  - `it('la pestaña de zonas muestra el mapa y la lista', …)`: cambiar de pestaña renderiza `ZoneList` y el mapa, con la zona seleccionada propagada al mapa.
  - `it('abrir el editor desde la lista lo muestra, y cerrarlo vuelve a la lista', …)`.
  - `it('le pasa la API key del entorno al mapa', …)`: con `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` sin definir, aparece el estado sin mapa (**criterio de aceptación 13**).
  - `it('la pestaña de personal recibe el email de la sesión', …)`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd dashboard && npx vitest run "app/(shell)/configuracion/page.test.tsx"`
Expected: FAIL (página inexistente)

- [ ] **Step 3: Implement** la página: `SessionGate requiredRoles={['admin']}` envolviendo una pantalla interna que usa `useGateSession()` para el token y el email, con el mismo patrón de pestañas que `app/(shell)/marketing/page.tsx` (`TAB_BUTTON_CLASS` + `role="tablist"`). **Sin** `theme-ops-light`. La API key se lee de `process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`.

- [ ] **Step 4: Run the whole dashboard suite**

Run: `cd dashboard && npx vitest run`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add "dashboard/app/(shell)/configuracion/"
git commit -m "feat(dashboard-config): pantalla de configuración del local con sus tres pestañas"
```

---

### Task 17: Verificación final

**Files:**
- Modify: `docs/superpowers/specs/2026-12-24-configuracion-dashboard-design.md` (sección nueva al final: "Resultados de la verificación")

- [ ] **Step 1: Run both full suites**

Run: `cd backend && npx jest --maxWorkers=1` y `cd dashboard && npx vitest run`
Expected: PASS las dos, con el conteo de suites y tests anotado

- [ ] **Step 2: Check contrast** de cada par nuevo de texto sobre fondo, **contra el color compuesto real**: las superficies de vidrio tienen alfa (`--surface-raised` ≈ 90%, `--surface-chrome` ≈ 85%), así que hay que mezclar (`resultado = alfa·frente + (1−alfa)·fondo`) antes de calcular el contraste WCAG. Anotar cada par con su ratio y si pasa AA (4.5:1 para texto normal, 3:1 para texto grande). Un par heredado que ya fallaba antes de este plan se anota como preexistente, no se arregla acá.

- [ ] **Step 3: Record what could not be verified.** Los criterios de aceptación **8, 9 y 10** del spec (dibujar las zonas sobre el mapa, crear una zona y que vuelva con la misma forma, y el rechazo visual de un polígono inválido) quedan como **verificación manual pendiente del dueño**: requieren una API key de *Maps JavaScript API* que no existe en el repo. Dejar escrito qué pasos tiene que hacer el dueño cuando genere la key, y recordar que hay que restringirla por referrer HTTP.

- [ ] **Step 4: Commit**

```bash
git add docs/superpowers/specs/2026-12-24-configuracion-dashboard-design.md
git commit -m "docs(spec): resultados de la verificación de la pantalla de Configuración"
```
