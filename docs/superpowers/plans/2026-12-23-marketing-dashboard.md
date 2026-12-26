# Marketing en el dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use
> superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar al módulo de marketing su pantalla de admin en el dashboard —
una pestaña que muestra cómo va cada promo, cupón, premio y combo, y otra que
los carga — más las tres piezas de backend que hoy faltan para poder hacerlo.

**Architecture:** El backend gana una tabla `order_combos` que registra los
combos comprados a nivel pedido (hoy sólo quedan sus componentes expandidos),
un endpoint de resumen `GET /admin/marketing/summary` que agrega
`order_discounts` + `order_combos` sobre una ventana de día comercial, y un
`GET /admin/crusts` con precios. El dashboard consume eso desde una pantalla
`/marketing` admin-only con dos pestañas, siguiendo el patrón de capas de
`/productos` y `/stock` (`lib/marketing/{types,api,use-marketing}.ts` +
componentes). El invariante central —que el total de plata resignada de
Marketing sea igual al de Finanzas— se sostiene compartiendo el filtro de
estados de pedido, no copiándolo.

**Tech Stack:** backend NestJS 11 / Fastify / TypeORM / PostgreSQL, e2e con
Jest + supertest contra base real. Dashboard Next.js 16.5 / React 19.3 /
Tailwind v4 / TanStack Query v5, tests con Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-12-23-marketing-dashboard-design.md`

## Global Constraints

- Plata siempre en **centavos enteros**. Toda columna y todo campo de dinero
  termina en `_cents`. `discountPercent` no es dinero (0-100) y vive en una
  columna excluyente con `discountAmountCents`.
- **Un dato faltante nunca se muestra como cero.**
- Día comercial, no calendario: `store_settings.timezone` y
  `store_settings.report_day_cutoff_hour` (ese es el nombre real de la
  columna).
- **Sin dependencias nuevas**, ni en backend ni en dashboard.
- Contraste 4.5:1, también sobre vidrio. **No apoyarse en
  `--color-text-muted`** para texto que importe: la verificación de Finanzas
  encontró que no llega a 4.5:1 en varias zonas reales.
- Toda la superficie admin es `@Roles(UserRole.ADMIN)`. El enum es
  `UserRole { CUSTOMER, ADMIN, STAFF, RIDER }`.
- No tocar el interior de Pedidos, Productos ni Stock. La **única** excepción
  permitida dentro de Finanzas es extraer `SALE_STATUSES_SQL` (Task 1); nada
  más de Finanzas se toca.
- Rutas nuevas bajo `admin/*`. El ABM existente se queda en
  `/promotions-admin`: **no** se renombra.
- Ningún control de UI dice "eliminar". Se desactiva.

## Review Focus

Clases de entrada que la spec implica y que conviene que algún test fije:

1. **Dos combos iguales en un mismo pedido** — tienen que contar como dos, no
   como uno ni como el doble de líneas. Cubierto en Task 2.
2. **Un período sin filas de `order_combos` pero con líneas de combo en
   `order_items`** (pedidos previos a la migración) — tiene que responder
   "no hay dato", nunca cero. Cubierto en Tasks 4 y 10.
3. **Un cupón cuyo descuento fue reemplazado por `quote_honor`** — la plata
   va a la fila de `quote_honor` y el cupón no suma ni usos ni plata; las dos
   filas tienen que aparecer separadas y el total seguir cerrando. Cubierto
   en Task 4.
4. **Un cupón con redenciones liberadas** (`released_at` no nulo, por pedido
   cancelado) — no cuentan para el consumido de vida. Cubierto en Task 4.
5. **`period` ausente, fuera de catálogo, o `date` mal formado** — 400, nunca
   caer al default en silencio. Cubierto en Task 5.

---

## Task 1: Compartir el criterio de estados de venta

**Files:**
- Create: `backend/src/modules/finance/sale-statuses.ts`
- Modify: `backend/src/modules/finance/finance.service.ts` (quitar la
  constante privada `SALE_STATUSES_SQL` de la línea 74 e importarla)
- Test: `backend/test/finance-report.e2e-spec.ts` (existente — sólo se corre,
  no se modifica)

**Interfaces:**
- Produces: `export const SALE_STATUSES_SQL: string` en
  `backend/src/modules/finance/sale-statuses.ts`, con el valor exacto que
  tiene hoy: `` `('accepted', 'ready', 'on_the_way', 'delivered')` ``.

Es la excepción deliberada a "no tocar Finanzas" que la spec autoriza. No
cambia ningún comportamiento: mueve una constante y la importa.

- [ ] **Step 1: Crear `sale-statuses.ts` con la constante, copiando el valor literal de `finance.service.ts:74`**

- [ ] **Step 2: Reemplazar la constante privada en `finance.service.ts` por el import**

Los cuatro usos (`finance.service.ts:260, 293, 413, 488`) quedan igual: la
constante se interpola en SQL del mismo modo.

- [ ] **Step 3: Correr la suite de Finanzas para probar que no cambió nada**

Run: `cd backend && npx jest finance --maxWorkers=2`
Expected: PASS, mismos tests que antes.

- [ ] **Step 4: Commit**

```bash
git add backend/src/modules/finance/sale-statuses.ts backend/src/modules/finance/finance.service.ts
git commit -m "refactor(finance): extraer el criterio de estados de venta para compartirlo"
```

---

## Task 2: Registrar los combos comprados (`order_combos`)

**Files:**
- Create: `backend/src/database/migrations/1797300000000-order-combos.ts`
- Create: `backend/src/modules/orders/entities/order-combo.entity.ts`
- Modify: `backend/src/modules/catalog/combos.service.ts` (agregar
  `nameByCombo` a `ExpandedCombos`)
- Modify: `backend/src/modules/orders/orders.service.ts` (escribir las filas
  dentro de la transacción de `create`, cerca de `insertItems` en la línea
  538)
- Test: `backend/test/order-combos.e2e-spec.ts`

**Interfaces:**
- Consumes: `CombosService.expandCombos(comboIds: string[])`, que hoy
  devuelve `{ items, fixedPriceByCombo, lineCountByCombo }`, todos alineados
  con `comboIds`.
- Produces:
  - tabla `order_combos` con columnas `id` (uuid pk), `order_id` (uuid, FK a
    `orders`, `ON DELETE CASCADE`), `combo_id` (uuid, FK a `combos`,
    `ON DELETE RESTRICT` como el resto de las FK de marketing),
    `combo_name_snapshot` (varchar), `unit_price_snapshot_cents` (integer,
    el precio fijo del combo al momento de la compra), `quantity` (integer),
    con índice único `(order_id, combo_id)`;
  - `ExpandedCombos.nameByCombo: string[]`, alineado con `comboIds`.

`comboIds` es un array donde un id repetido significa varias unidades del
mismo combo. Se escribe **una fila por combo distinto**, con `quantity` igual
a cuántas veces aparece su id. `unit_price_snapshot_cents` sale de
`fixedPriceByCombo`, que es el mismo valor para las repeticiones de un id.

- [ ] **Step 1: Escribir el test e2e que falla**

```ts
// backend/test/order-combos.e2e-spec.ts
it('cuenta dos combos iguales en un pedido como cantidad 2, en una sola fila', async () => {
  // crear pedido con comboIds: [comboA, comboA]
  const rows = await dataSource.query(
    `select combo_id, quantity, unit_price_snapshot_cents from order_combos where order_id = $1`,
    [orderId],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].quantity).toBe(2);
  expect(rows[0].unit_price_snapshot_cents).toBe(comboAPriceCents);
});

it('cuenta un combo de varios productos como una unidad', async () => {
  // comboB tiene 3 ítems (2 pizzas + 1 bebida); comboIds: [comboB]
  const rows = await dataSource.query(
    `select quantity from order_combos where order_id = $1`,
    [orderId],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].quantity).toBe(1);
  // y las líneas expandidas siguen existiendo, intactas
  const items = await dataSource.query(
    `select count(*)::int as n from order_items where order_id = $1 and combo_name_snapshot is not null`,
    [orderId],
  );
  expect(items[0].n).toBe(3);
});

it('guarda combos distintos en filas distintas', async () => {
  // comboIds: [comboA, comboB]
  // dos filas, quantity 1 cada una
});

it('no escribe nada cuando el pedido no lleva combos', async () => {
  // comboIds: []  → cero filas
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd backend && npx jest order-combos --maxWorkers=1`
Expected: FAIL — la tabla `order_combos` no existe.

- [ ] **Step 3: Escribir la migración**

Sigue el estilo de las migraciones existentes (SQL literal en `up`, `down`
que dropea). Sin `INSERT` de datos.

- [ ] **Step 4: Crear la entidad `OrderCombo` en `order-combo.entity.ts`**

Mismo estilo que `order-item.entity.ts`: decoradores de TypeORM con
`name:` explícito por columna.

- [ ] **Step 5: Agregar `nameByCombo` a `ExpandedCombos` en `combos.service.ts`**

`expandCombos` ya carga las filas de `combos` (con `name`) para validar que
existan y estén activas; sólo hay que exponer el nombre alineado con
`comboIds`, igual que `fixedPriceByCombo`.

- [ ] **Step 6: Escribir las filas en la transacción de `create` en `orders.service.ts`**

Junto a `insertItems` (línea 538), dentro del mismo `manager`. Agrupar
`comboIds` por id contando repeticiones.

- [ ] **Step 7: Correr el test y la suite de pedidos y combos**

Run: `cd backend && npx jest order-combos combos orders --maxWorkers=1`
Expected: PASS, sin regresiones en la expansión ni en el reparto de precio.

- [ ] **Step 8: Commit**

```bash
git add backend/src/database/migrations/1797300000000-order-combos.ts backend/src/modules/orders/entities/order-combo.entity.ts backend/src/modules/catalog/combos.service.ts backend/src/modules/orders/orders.service.ts backend/test/order-combos.e2e-spec.ts
git commit -m "feat(marketing): registrar los combos comprados a nivel pedido"
```

---

## Task 3: `GET /admin/crusts` con precios por tamaño

**Files:**
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Modify: `backend/src/modules/catalog/catalog.service.ts`
- Test: `backend/test/catalog-admin-crusts.e2e-spec.ts`

**Interfaces:**
- Produces: `GET /admin/crusts`, admin-only, que devuelve
  `AdminCrustWithPricesDto[]`:
  ```ts
  export interface AdminCrustWithPricesDto {
    id: string;
    name: string;
    prices: Array<{ sizeId: string; extraPriceCents: number }>;
  }
  ```
  **No** es la forma de `GET /admin/sizes` (que devuelve
  `{ id, name, sortOrder }` sin precios) ni la del `AdminCrustDto` actual
  (que es `{ id, name }`). Los precios hacen falta para que los formularios
  de premio y de combo pre-validen el par (masa, tamaño).

- [ ] **Step 1: Escribir el test e2e que falla**

```ts
it('devuelve las masas con su precio por tamaño', async () => {
  const res = await request(server).get('/admin/crusts').set(adminAuth).expect(200);
  const crust = res.body.find((c) => c.name === 'Clásica');
  expect(crust.prices).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizeId: expect.any(String), extraPriceCents: expect.any(Number) }),
    ]),
  );
});

it('rechaza a un staff', async () => {
  await request(server).get('/admin/crusts').set(staffAuth).expect(403);
});

it('devuelve una masa sin precios cargados con prices vacío', async () => {
  // una masa sin filas en crust_prices → prices: [], nunca ausente
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd backend && npx jest catalog-admin-crusts --maxWorkers=1`
Expected: FAIL con 404 — la ruta no existe.

- [ ] **Step 3: Implementar `listCrustsWithPrices(): Promise<AdminCrustWithPricesDto[]>` en `catalog.service.ts` y la ruta en el controller**

- [ ] **Step 4: Correr el test**

Run: `cd backend && npx jest catalog-admin-crusts --maxWorkers=1`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog/catalog-admin.controller.ts backend/src/modules/catalog/catalog.service.ts backend/test/catalog-admin-crusts.e2e-spec.ts
git commit -m "feat(catalog): listar masas con sus precios por tamano"
```

---

## Task 4: El servicio de resumen de marketing

**Files:**
- Create: `backend/src/modules/promotions/marketing-summary.service.ts`
- Modify: `backend/src/modules/promotions/promotions.module.ts` (importar
  `FinanceModule`, registrar el service)
- Test: `backend/test/marketing-summary.e2e-spec.ts`

**Interfaces:**
- Consumes: `SALE_STATUSES_SQL` (Task 1); `order_combos` (Task 2);
  `FinanceService.resolveBusinessDayWindowUtc(from, to)`;
  `resolveWindow(kind, businessDate)` y `currentBusinessDate(...)` de
  `backend/src/modules/finance/business-day.ts`.
- Produces: `MarketingSummaryService.summary(period: ReportPeriod, date: string | null): Promise<MarketingSummary>`, con:
  ```ts
  export interface MarketingSummaryRow {
    kind: 'promotion' | 'coupon' | 'loyalty_reward' | 'quote_honor';
    sourceId: string | null;   // null sólo para quote_honor
    name: string;              // nombre/código ACTUAL de la entidad
    active: boolean | null;    // null para quote_honor
    resignedCents: number;
    orderCount: number;
    lifetimeUsed: number | null;   // sólo cupones
    usageLimitTotal: number | null; // sólo cupones; null = sin límite
  }
  export interface MarketingSummaryComboRow {
    comboId: string;
    name: string;
    active: boolean;
    unitsSold: number;
    revenueCents: number;
  }
  export interface MarketingSummary {
    period: { kind: ReportPeriod; from: string; to: string };
    currentBusinessDate: string;
    rows: MarketingSummaryRow[];
    combos: MarketingSummaryComboRow[] | null; // null = no hay dato
    totalResignedCents: number;
  }
  ```

Reglas que el service implementa:
- Agrupa los descuentos por `source_id` sobre `order_discounts`, filtrando
  pedidos por `SALE_STATUSES_SQL`.
- Aparecen **todas** las promos, cupones y premios `active`, aunque tengan
  cero en la ventana (LEFT JOIN desde cada tabla). Los inactivos **sólo** si
  tuvieron movimiento en la ventana.
- `quote_honor` es una fila con `sourceId: null` y `active: null`.
- `lifetimeUsed` cuenta sólo redenciones **vivas**: `released_at is null`.
- `combos` es `null` cuando en la ventana no hay filas de `order_combos`
  **pero sí** hay líneas de `order_items` con `combo_name_snapshot not null`
  — eso significa dato faltante (pedidos previos a la migración), no cero.
- `totalResignedCents` es la suma de `resignedCents` de todas las filas.

- [ ] **Step 1: Escribir el test e2e que falla**

```ts
it('el total coincide con el desglose por causa de Finanzas para la misma ventana', async () => {
  const summary = await service.summary('daily', businessDate);
  const report = await financeService.report('daily', businessDate);
  expect(summary.totalResignedCents).toBe(report.ventas.discountTotalCents);
});

it('lista una promo activa sin uso en el período con cero', async () => {
  const row = summary.rows.find((r) => r.sourceId === promoSinUsoId);
  expect(row).toMatchObject({ resignedCents: 0, orderCount: 0, active: true });
});

it('omite una promo inactiva sin movimiento en el período', async () => {
  expect(summary.rows.find((r) => r.sourceId === promoApagadaId)).toBeUndefined();
});

it('incluye una promo inactiva que sí tuvo movimiento en el período', async () => {
  // se apagó después de usarse dentro de la ventana
});

it('cuenta sólo las redenciones vivas en el consumido de vida del cupón', async () => {
  // 3 redenciones, 1 liberada por cancelación → lifetimeUsed = 2
  expect(row.lifetimeUsed).toBe(2);
});

it('separa quote_honor del cupón cuyo descuento reemplazó', async () => {
  const cupon = summary.rows.find((r) => r.sourceId === cuponId);
  const honor = summary.rows.find((r) => r.kind === 'quote_honor');
  expect(cupon.resignedCents).toBe(0);
  expect(cupon.orderCount).toBe(0);
  expect(honor.resignedCents).toBeGreaterThan(0);
  expect(summary.totalResignedCents).toBe(cupon.resignedCents + honor.resignedCents + /* resto */);
});

it('devuelve combos en null cuando hay líneas de combo pero ninguna fila de order_combos', async () => {
  // simula un pedido pre-migración borrando sus filas de order_combos
  expect(summary.combos).toBeNull();
});

it('devuelve los combos agrupados por id con unidades y facturación', async () => {
  expect(summary.combos).toContainEqual(
    expect.objectContaining({ comboId: comboAId, unitsSold: 2, revenueCents: comboAPriceCents * 2 }),
  );
});

it('no parte la fila de un combo renombrado', async () => {
  // vender, renombrar el combo, volver a vender → una sola fila con el nombre nuevo
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd backend && npx jest marketing-summary --maxWorkers=1`
Expected: FAIL — el service no existe.

- [ ] **Step 3: Implementar `MarketingSummaryService` y registrar `FinanceModule` en `PromotionsModule`**

`FinanceService` ya está exportado por `FinanceModule`; `OrdersModule` hace
exactamente esta misma importación y sirve de precedente.

- [ ] **Step 4: Correr el test**

Run: `cd backend && npx jest marketing-summary --maxWorkers=1`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/promotions/marketing-summary.service.ts backend/src/modules/promotions/promotions.module.ts backend/test/marketing-summary.e2e-spec.ts
git commit -m "feat(marketing): servicio de resumen por periodo de dia comercial"
```

---

## Task 5: El endpoint `GET /admin/marketing/summary`

**Files:**
- Create: `backend/src/modules/promotions/marketing-admin.controller.ts`
- Modify: `backend/src/modules/promotions/promotions.module.ts` (registrar el
  controller)
- Test: `backend/test/marketing-admin.e2e-spec.ts`

**Interfaces:**
- Consumes: `MarketingSummaryService.summary(period, date)` (Task 4).
- Produces: `GET /admin/marketing/summary?period=<daily|weekly|monthly>&date=<YYYY-MM-DD>`,
  `@Roles(UserRole.ADMIN)`, que devuelve `MarketingSummary`.

El parseo de `period` y `date` copia el criterio de
`finance-admin.controller.ts`: `period` obligatorio y de catálogo cerrado
(ausente o fuera del catálogo es 400); `date` opcional, pero si vino tiene que
pasar `isIsoDate`, nunca caer al default en silencio.

- [ ] **Step 1: Escribir el test e2e que falla**

```ts
it('devuelve el resumen con el día comercial en curso', async () => {
  const res = await request(server)
    .get('/admin/marketing/summary?period=daily')
    .set(adminAuth)
    .expect(200);
  expect(res.body.currentBusinessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(res.body.period.kind).toBe('daily');
});

it('rechaza period ausente', async () => {
  await request(server).get('/admin/marketing/summary').set(adminAuth).expect(400);
});

it('rechaza un period fuera del catálogo', async () => {
  await request(server).get('/admin/marketing/summary?period=anual').set(adminAuth).expect(400);
});

it('rechaza un date mal formado en vez de caer al default', async () => {
  await request(server)
    .get('/admin/marketing/summary?period=daily&date=ayer')
    .set(adminAuth)
    .expect(400);
});

it('rechaza a un staff', async () => {
  await request(server)
    .get('/admin/marketing/summary?period=daily')
    .set(staffAuth)
    .expect(403);
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd backend && npx jest marketing-admin --maxWorkers=1`
Expected: FAIL con 404.

- [ ] **Step 3: Implementar el controller**

- [ ] **Step 4: Correr el test y toda la suite del backend**

Run: `cd backend && npx jest --maxWorkers=2`
Expected: PASS, suite completa en verde (acá cierra el tramo de backend).

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/promotions/marketing-admin.controller.ts backend/src/modules/promotions/promotions.module.ts backend/test/marketing-admin.e2e-spec.ts
git commit -m "feat(marketing): endpoint de resumen para el dashboard"
```

---

## Task 6: Tipos y cliente de API del dashboard

**Files:**
- Create: `dashboard/lib/marketing/types.ts`
- Create: `dashboard/lib/marketing/api.ts`
- Test: `dashboard/lib/marketing/api.test.ts`

**Interfaces:**
- Consumes: `apiFetch<T>(path, { token })` de `dashboard/lib/api/client.ts`.
- Produces, en `types.ts`, los espejos exactos de los DTOs del backend, con
  los mismos nombres de campo: `MarketingSummary`, `MarketingSummaryRow`,
  `MarketingSummaryComboRow` (Task 4), `AdminPromotionDto`,
  `AdminCouponDto`, `AdminLoyaltyRewardDto` (de
  `promotions-admin.controller.ts`), `AdminComboDto` (de
  `catalog-admin.controller.ts`), `AdminCrustWithPricesDto` (Task 3),
  `ReportPeriod = 'daily' | 'weekly' | 'monthly'` (espejo del tipo del
  backend, que el dashboard no puede importar), `PeriodChoice = 'ayer' |
  'semana' | 'mes'`, y los cuerpos de alta/edición.
- Produces, en `api.ts`, con el helper privado `sendJson<T>(method, path, token, body)`
  idéntico al de `lib/products/api.ts`:
  - `fetchMarketingSummary(token, period: ReportPeriod, date?: string)`
  - `fetchPromotions(token)` / `createPromotion` / `updatePromotion`
  - `fetchCoupons(token)` / `createCoupon` / `updateCoupon`
  - `fetchRewards(token)` / `createReward` / `updateReward`
  - `fetchCombos(token)` / `createCombo` / `updateCombo`
  - `fetchCrusts(token)`

Ojo con los prefijos: el resumen y las masas van a `/admin/marketing/summary`
y `/admin/crusts`; el ABM de promos, cupones y premios va a
`/promotions-admin/*`; los combos a `/admin/combos`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');

it('pide el resumen con period y sin date cuando no se pasa', async () => {
  // assert sobre la URL: '/admin/marketing/summary?period=daily'
});

it('agrega date cuando se pasa', async () => {
  // '/admin/marketing/summary?period=weekly&date=2026-12-20'
});

it('pega al prefijo promotions-admin para el ABM de cupones', async () => {
  // '/promotions-admin/coupons'
});

it('pega a /admin/combos para los combos', async () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/marketing`
Expected: FAIL — los módulos no existen.

- [ ] **Step 3: Escribir `types.ts` y `api.ts`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run lib/marketing`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/marketing/types.ts dashboard/lib/marketing/api.ts dashboard/lib/marketing/api.test.ts
git commit -m "feat(dashboard): tipos y cliente de API de marketing"
```

---

## Task 7: Período y formato

**Files:**
- Create: `dashboard/lib/marketing/period.ts`
- Test: `dashboard/lib/marketing/period.test.ts`

**Interfaces:**
- Produces:
  - `periodKindFor(choice: PeriodChoice): ReportPeriod` — `'ayer' → 'daily'`,
    `'semana' → 'weekly'`, `'mes' → 'monthly'`
  - `reportDateFor(choice: PeriodChoice, currentBusinessDate: string): string`
    — para `'ayer'`, el día comercial anterior; para los otros, el día
    comercial en curso.
  - `usageLabel(used: number, limit: number | null): string` — `'87 de 100'`
    con límite, y sólo el consumido cuando `limit` es `null`; nunca un cero
    ni un guión que se lea como "sin usos".

Aritmética de fechas en UTC sobre las partes de `YYYY-MM-DD`, sin librerías,
igual que `business-day.ts`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('ayer resta un día comercial, cruzando el fin de mes', () => {
  expect(reportDateFor('ayer', '2026-03-01')).toBe('2026-02-28');
});

it('semana y mes usan el día comercial en curso', () => {
  expect(reportDateFor('semana', '2026-12-23')).toBe('2026-12-23');
});

it('mapea cada elección a su período del backend', () => {
  expect(periodKindFor('mes')).toBe('monthly');
});

it('muestra el consumido contra el límite', () => {
  expect(usageLabel(87, 100)).toBe('87 de 100');
});

it('sin límite no inventa un denominador ni un cero', () => {
  expect(usageLabel(3, null)).toBe('3');
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/marketing/period`
Expected: FAIL.

- [ ] **Step 3: Implementar `period.ts`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run lib/marketing/period`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/marketing/period.ts dashboard/lib/marketing/period.test.ts
git commit -m "feat(dashboard): periodo y etiquetas de uso de marketing"
```

---

## Task 8: Hooks de datos

**Files:**
- Create: `dashboard/lib/marketing/use-marketing.ts`
- Test: `dashboard/lib/marketing/use-marketing.test.tsx`

**Interfaces:**
- Consumes: todo lo de `api.ts` (Task 6).
- Produces:
  - `MARKETING_SUMMARY_KEY = ['marketing-summary'] as const`,
    `PROMOTIONS_KEY`, `COUPONS_KEY`, `REWARDS_KEY`, `COMBOS_KEY`,
    `CRUSTS_KEY` — todas exportadas.
  - `useMarketingSummary(token: string, period: ReportPeriod, date: string)`
  - `usePromotionMutations(token)`, `useCouponMutations(token)`,
    `useRewardMutations(token)`, `useComboMutations(token)` — cada uno
    devuelve `{ create, update, isPending, error }` e invalida **por
    prefijo** en `onSettled`: su propia lista y `['marketing-summary']`,
    porque cambiar una promo cambia lo que muestra la otra pestaña.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('invalida el resumen además de su propia lista al guardar una promo', async () => {
  // MSW + spy sobre invalidateQueries: ['promotions'] y ['marketing-summary']
});

it('no dispara el resumen sin token', async () => {
  // enabled: token !== ''
});

it('propaga el 409 del código de cupón duplicado sin pasarlo por el canal de auth', async () => {
  // MSW devuelve 409 → error expuesto en `error`, sin logout
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run lib/marketing/use-marketing`
Expected: FAIL.

- [ ] **Step 3: Implementar `use-marketing.ts`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run lib/marketing/use-marketing`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/marketing/use-marketing.ts dashboard/lib/marketing/use-marketing.test.tsx
git commit -m "feat(dashboard): hooks de datos de marketing"
```

---

## Task 9: Tabla de descuentos de la pestaña "Cómo van"

**Files:**
- Create: `dashboard/components/marketing/discount-table.tsx`
- Test: `dashboard/components/marketing/discount-table.test.tsx`

**Interfaces:**
- Consumes: `MarketingSummaryRow` (Task 6), `usageLabel` (Task 7).
- Produces: `DiscountTable({ rows, onEdit }: { rows: MarketingSummaryRow[]; onEdit: (row: MarketingSummaryRow) => void })`.

Columnas: nombre (con una marca de qué es: promo, cupón o premio), plata
resignada, pedidos, y la columna de vida sólo con contenido para cupones. La
fila de `quote_honor` se etiqueta por lo que es ("Cotización respetada") y
**no** es clickeable: no hay entidad que editar.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra el consumido de vida sólo en los cupones', () => {});

it('etiqueta la fila de cotización respetada y no la hace clickeable', () => {
  // getByText('Cotización respetada'); el click no llama onEdit
});

it('llama onEdit con la fila al tocar una promo', () => {});

it('distingue visualmente promo, cupón y premio', () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/marketing/discount-table`
Expected: FAIL.

- [ ] **Step 3: Implementar `DiscountTable`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/marketing/discount-table`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/marketing/discount-table.tsx dashboard/components/marketing/discount-table.test.tsx
git commit -m "feat(dashboard): tabla de descuentos de marketing"
```

---

## Task 10: Sección de combos

**Files:**
- Create: `dashboard/components/marketing/combo-table.tsx`
- Test: `dashboard/components/marketing/combo-table.test.tsx`

**Interfaces:**
- Consumes: `MarketingSummaryComboRow[] | null` (Task 6).
- Produces: `ComboTable({ combos }: { combos: MarketingSummaryComboRow[] | null })`.

Encabezados propios (cantidad vendida, facturación), sin columna de plata
resignada, con una línea que explique por qué no la tiene. Con `combos ===
null`, en vez de la tabla muestra que no hay dato para ese período y por qué
— **nunca** ceros.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra cantidad y facturación por combo', () => {});

it('no tiene columna de plata resignada y explica por qué', () => {
  expect(screen.queryByText(/resignad/i)).toBeNull(); // no como encabezado
  // pero sí la explicación en el texto de la sección
});

it('con combos en null dice que no hay dato, sin mostrar ceros', () => {
  render(<ComboTable combos={null} />);
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByText(/no hay dato/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/marketing/combo-table`
Expected: FAIL.

- [ ] **Step 3: Implementar `ComboTable`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/marketing/combo-table`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/marketing/combo-table.tsx dashboard/components/marketing/combo-table.test.tsx
git commit -m "feat(dashboard): seccion de combos de marketing"
```

---

## Task 11: La pestaña "Cómo van"

**Files:**
- Create: `dashboard/components/marketing/performance-tab.tsx`
- Test: `dashboard/components/marketing/performance-tab.test.tsx`

**Interfaces:**
- Consumes: `DiscountTable` (Task 9), `ComboTable` (Task 10),
  `MarketingSummary` (Task 6).
- Produces: `PerformanceTab({ summary, choice, onChoiceChange, onEdit })`.

Arriba el total de plata resignada del período; abajo las dos secciones. El
selector de período vive acá.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra el total de plata resignada del período', () => {});

it('cambia de período al tocar el selector', () => {});

it('renderiza las dos secciones con sus encabezados propios', () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/marketing/performance-tab`
Expected: FAIL.

- [ ] **Step 3: Implementar `PerformanceTab`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/marketing/performance-tab`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/marketing/performance-tab.tsx dashboard/components/marketing/performance-tab.test.tsx
git commit -m "feat(dashboard): pestana de rendimiento de marketing"
```

---

## Task 12: Editor de promociones y cupones

**Files:**
- Create: `dashboard/components/marketing/promotion-editor.tsx`
- Create: `dashboard/components/marketing/coupon-editor.tsx`
- Test: `dashboard/components/marketing/promotion-editor.test.tsx`
- Test: `dashboard/components/marketing/coupon-editor.test.tsx`

**Interfaces:**
- Consumes: `usePromotionMutations`, `useCouponMutations` (Task 8).
- Produces:
  - `PromotionEditor({ token, promotion, onClose }: { token: string; promotion: AdminPromotionDto | null; onClose: (partialFailure?: string) => void })`
  - `CouponEditor({ token, coupon, onClose })`, misma forma.

Las dos son modales autocontenidos (`role="dialog"`, `aria-modal="true"`),
con su propio botón de cerrar, y **el host las monta de nuevo en cada
apertura** (`key={id ?? 'new'}`), igual que `ExpenseForm` en Finanzas. Un
guardado fallido mantiene el modal abierto y no llama a `onClose`.

Validan antes de mandar: la combinación de tipo y valor (`percent` exige
`discountPercent` 1-100 y prohíbe `discountAmountCents`; `fixed` al revés;
`free_delivery` prohíbe los dos), días de semana no vacío / 0-6 / sin
repetidos, `startTime !== endTime`, código de 3-32 caracteres, y `validTo`
posterior a `validFrom`. El **409** del código duplicado se muestra sobre el
campo del código, no como error general.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('con percent no deja mandar un monto fijo', () => {});

it('rechaza una franja con inicio igual al fin', () => {});

it('rechaza días de semana repetidos', () => {});

it('muestra el 409 del código duplicado sobre el campo del código', async () => {});

it('al cambiar el tipo manda sólo el tipo nuevo y su valor', async () => {
  // el backend pone en null el valor del tipo viejo
});

it('un guardado fallido deja el modal abierto y no llama onClose', async () => {});

it('precarga los valores en modo edición', () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/marketing/promotion-editor components/marketing/coupon-editor`
Expected: FAIL.

- [ ] **Step 3: Implementar los dos editores**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/marketing/promotion-editor components/marketing/coupon-editor`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/marketing/promotion-editor.tsx dashboard/components/marketing/coupon-editor.tsx dashboard/components/marketing/promotion-editor.test.tsx dashboard/components/marketing/coupon-editor.test.tsx
git commit -m "feat(dashboard): editores de promociones y cupones"
```

---

## Task 13: Editor de combos y de premios

**Files:**
- Create: `dashboard/components/marketing/combo-editor.tsx`
- Create: `dashboard/components/marketing/reward-editor.tsx`
- Test: `dashboard/components/marketing/combo-editor.test.tsx`
- Test: `dashboard/components/marketing/reward-editor.test.tsx`

**Interfaces:**
- Consumes: `useComboMutations`, `useRewardMutations`, `fetchCrusts` vía
  `CRUSTS_KEY` (Task 8); `fetchSizes` de `lib/products/api.ts`, que ya
  existe.
- Produces:
  - `ComboEditor({ token, combo, onClose })`
  - `RewardEditor({ token, reward, onClose })`

Misma forma de modal y mismo contrato de remontaje que Task 12.

El de combos arma la lista de ítems (producto, tamaño, masa, cantidad > 0),
permite el mismo producto dos veces en masas distintas, no deja guardar con
`items` vacío, y **tiene que impedir el guardado vacío por su cuenta**:
`CatalogAdminController.updateCombo` no tiene la guarda de "body sin campos
reconocidos" que sí tienen los otros tres, así que un `PATCH` vacío devuelve
200 sin cambiar nada.

El de premios pre-valida el par (masa, tamaño) con los precios que ahora trae
`GET /admin/crusts` (Task 3), y muestra tal cual los tres errores de
`assertRewardPriceable` si igual vuelven del backend.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// combo-editor
it('no deja guardar un combo sin ítems', () => {});
it('permite el mismo producto dos veces en masas distintas', () => {});
it('impide el guardado sin cambios en vez de mandar un PATCH vacío', async () => {});
it('manda items como reemplazo completo de la lista', async () => {});

// reward-editor
it('avisa si el par masa/tamaño no tiene precio, antes de mandar', () => {});
it('muestra el error de producto con modificadores obligatorios tal cual viene', async () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/marketing/combo-editor components/marketing/reward-editor`
Expected: FAIL.

- [ ] **Step 3: Implementar los dos editores**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/marketing/combo-editor components/marketing/reward-editor`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/marketing/combo-editor.tsx dashboard/components/marketing/reward-editor.tsx dashboard/components/marketing/combo-editor.test.tsx dashboard/components/marketing/reward-editor.test.tsx
git commit -m "feat(dashboard): editores de combos y premios"
```

---

## Task 14: La pestaña "Carga"

**Files:**
- Create: `dashboard/components/marketing/catalog-tab.tsx`
- Test: `dashboard/components/marketing/catalog-tab.test.tsx`

**Interfaces:**
- Consumes: los cuatro editores (Tasks 12-13) y los hooks de listas (Task 8).
- Produces: `CatalogTab({ token, onOpenEditor }: { token: string; onOpenEditor: (target: EditorTarget) => void })`,
  con `type EditorTarget = { kind: 'promotion' | 'coupon' | 'combo' | 'reward'; id: string | null }`.

Cuatro secciones, cada una con su lista y su botón de alta. Cada fila ofrece
**desactivar**, con confirmación de dos pasos en línea (nunca
`window.confirm`), cuyo texto dice que deja de aplicarse de acá en adelante y
que los pedidos ya hechos no se tocan. Ningún texto dice "eliminar" ni "no se
puede deshacer".

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra las cuatro secciones con su botón de alta', () => {});

it('ningún control dice eliminar', () => {
  expect(screen.queryByText(/eliminar/i)).toBeNull();
});

it('desactivar pide confirmación en dos pasos y explica la consecuencia', async () => {
  // primer click muestra el texto; el segundo manda el PATCH { active: false }
  expect(screen.getByText(/los pedidos ya hechos no se tocan/i)).toBeInTheDocument();
});

it('cancelar la confirmación no manda nada', async () => {});

it('abre el editor correcto según la sección', async () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run components/marketing/catalog-tab`
Expected: FAIL.

- [ ] **Step 3: Implementar `CatalogTab`**

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/marketing/catalog-tab`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/marketing/catalog-tab.tsx dashboard/components/marketing/catalog-tab.test.tsx
git commit -m "feat(dashboard): pestana de carga de marketing"
```

---

## Task 15: La página `/marketing`

**Files:**
- Create: `dashboard/app/(shell)/marketing/page.tsx`
- Test: `dashboard/app/(shell)/marketing/page.test.tsx`

**Interfaces:**
- Consumes: `PerformanceTab` (Task 11), `CatalogTab` (Task 14), los cuatro
  editores (Tasks 12-13), `useMarketingSummary` (Task 8), `periodKindFor` y
  `reportDateFor` (Task 7).

La página orquesta y no hace fetch inline. `'use client'`, envuelta en un
`SessionGate` anidado con `requiredRoles={['admin']}` como `/stock`. El token
y el rol se calculan **antes** de cualquier return temprano, nunca salteando
un hook. Sin `theme-ops-light`.

La cadena del día comercial: el resumen se pide con
`periodKindFor(choice)` y, la primera vez, sin `date` — el backend responde
con `currentBusinessDate`, y recién con ese valor se calcula el `date` de las
siguientes consultas con `reportDateFor`. **El reloj del browser no se usa
nunca** para decidir qué día es: el endpoint acepta `date` ausente, así que
no hace falta adivinar una ventana de arranque.

Los editores se montan condicionalmente con
`key={editorTarget.id ?? 'new'}` para forzar el remontaje por apertura.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('un usuario sin rol admin no ve la pantalla', () => {});

it('abre en la pestaña Cómo van, con el período en ayer', async () => {});

it('la primera consulta va sin date y las siguientes usan el currentBusinessDate del servidor', async () => {
  // MSW: primera request sin `date`; tras resolver, la de 'ayer' lleva el día anterior
});

it('no usa el reloj del browser para elegir el día', async () => {
  // con el reloj fijado lejos, el date pedido sigue saliendo del servidor
});

it('cambiar de pestaña no vuelve a pedir el resumen', async () => {});

it('remonta el editor en cada apertura', async () => {});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd dashboard && npx vitest run app/\(shell\)/marketing`
Expected: FAIL.

- [ ] **Step 3: Implementar la página**

- [ ] **Step 4: Correr la suite completa del dashboard**

Run: `cd dashboard && npx vitest run`
Expected: PASS, suite entera en verde.

- [ ] **Step 5: Commit**

```bash
git add dashboard/app/\(shell\)/marketing/page.tsx dashboard/app/\(shell\)/marketing/page.test.tsx
git commit -m "feat(dashboard): pantalla de Marketing con sus dos pestanas"
```

---

## Task 16: Verificación con el dev server levantado

**Files:**
- Modify: `docs/superpowers/specs/2026-12-23-marketing-dashboard-design.md`
  (agregar al pie los resultados de la verificación)

Esta tarea no escribe código de producto. La aprobación visual final es del
dueño, no del builder.

**Dependencia conocida, la misma que trabó la última tarea del plan de
Finanzas:** los pasos 1 a 3 necesitan una sesión admin real contra el dev
server, y la única autenticación del proyecto es Google OAuth — no hay atajo
de desarrollo. Eso lo tiene que hacer el dueño, o alguien con una cuenta
habilitada en `staff_allowed_emails`. Los pasos 4 y 5 no dependen de eso y se
pueden hacer igual. Si la sesión autenticada no está disponible cuando se
llega acá, dejar los pasos 1-3 anotados como pendientes en el design doc en
vez de darlos por hechos.

- [ ] **Step 1: Levantar backend y dashboard y recorrer la pantalla autenticado como admin**

Verificar los criterios de aceptación 1, 2, 3 y 5 del design doc: que
`/marketing` abra, que un no-admin no entre, que arranque en "Cómo van" con
el período en ayer, y que una promo activa sin uso aparezca en cero.

- [ ] **Step 2: Verificar el criterio 4 contra Finanzas, con datos reales**

Comparar el total de plata resignada de Marketing contra el desglose por
causa de Finanzas para el mismo período. Tienen que ser el mismo número.

- [ ] **Step 3: Verificar el criterio 9 con un pedido de prueba**

Un pedido con dos combos iguales y otro con un combo de varios productos.
Contar 2 y 1 respectivamente.

- [ ] **Step 4: Medir el contraste de los pares texto/fondo nuevos sobre el color compuesto real**

No sobre el token suelto: componiendo el fondo ambiente, el `backdrop-filter`
y el degradado del panel, con el método que quedó documentado en el design
doc de Finanzas.

- [ ] **Step 5: Correr las dos suites completas**

Run: `cd backend && npx jest --maxWorkers=2`
Run: `cd dashboard && npx vitest run`
Expected: las dos en verde.

- [ ] **Step 6: Escribir los resultados en el design doc y commitear**

```bash
git add docs/superpowers/specs/2026-12-23-marketing-dashboard-design.md
git commit -m "docs(spec): resultados de la verificacion de la pantalla de Marketing"
```
