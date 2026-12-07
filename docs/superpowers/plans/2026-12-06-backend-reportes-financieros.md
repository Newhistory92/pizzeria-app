# Reportes financieros — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un reporte financiero admin-only por período (diario/semanal/mensual, con comparación contra el período anterior) que cruza ventas, comisión real de Mercado Pago, costo congelado de insumos, merma y gastos, más el ABM de gastos que hoy no existe.

**Architecture:** Agregación al vuelo con SQL parametrizado crudo, sin tablas de snapshot ni vistas materializadas. La estabilidad de los números pasados no la da el almacenamiento sino dos decisiones de captura: la comisión real se guarda en `payments` cuando el pago se aprueba, y el costo unitario del insumo se congela en `stock_movements` cuando el movimiento se escribe. El día comercial (corte 06:00 locales) se resuelve en un helper puro, testeable sin base.

**Tech Stack:** NestJS 11 + Fastify, TypeORM 0.3 (solo `DataSource`/`EntityManager.query`, sin repositorios en los services nuevos), PostgreSQL + PostGIS, Jest + Supertest contra la base real.

**Spec:** [`docs/superpowers/specs/2026-12-06-reportes-financieros-design.md`](../specs/2026-12-06-reportes-financieros-design.md)

## Global Constraints

- **Plata en centavos enteros** (`integer`). Cantidades físicas en `numeric(10,3)`. Nunca float para dinero.
- **`timestamptz` en toda columna de tiempo.** La lógica de negocio corre en `store_settings.timezone`.
- **El día de los reportes corta a las 06:00 locales**, configurable en `store_settings.report_day_cutoff_hour` (ya existe, default 6). Fecha comercial de un `timestamptz`: `((ts at time zone $tz) - make_interval(hours => $cutoff))::date`.
- **SQL parametrizado crudo** vía `manager.query`/`dataSource.query`, mismo patrón que `InventoryService`, que no usa repositorios.
- **Validación del body/query a mano en el controller**, sin `class-validator`, mismo estilo que `InventoryAdminController`: un request inválido se rechaza con `BadRequestException` antes de tocar la base.
- **Guards:** `@UseGuards(RolesGuard)` + `@Roles(...)` a nivel de clase. El controller de finanzas es `@Roles(UserRole.ADMIN)` — admin solo, sin staff ni repartidor.
- **`transition()` sigue siendo el único que escribe `orders.status`.** Este subsistema no escribe en `orders`.
- **Ningún `GET` de inventario puede devolver costos.** `POST /admin/inventory/movements` *acepta* `unitCostCents` (escritura, admin+staff); los costos solo *salen* por el reporte financiero admin-only.
- **Las tres columnas nuevas son `nullable` y no se backfillean.** `NULL` significa "no sabemos" y se cuenta; nunca se presenta como cero.
- **Un solo punto de redondeo** en la aritmética de dinero: se suman los productos exactos en SQL y se redondea una vez sobre el total.
- **`adjustment` queda fuera de todas las líneas de costo.** Es el único tipo con signo libre.
- **Las compras de insumos no son `expenses`.** No hay categoría de mercadería, a propósito.

## Review Focus

Clases de entrada que el spec implica y que ningún test de tarea ejercitaría por defecto. Cada línea tiene su test asignado a la tarea que es dueña del código.

1. **Un período sin ningún dato.** `sum()` sobre cero filas devuelve `NULL` en Postgres, así que un día sin pedidos daría `null` en cada línea y `margenCents` saldría `NaN`. Un período vacío tiene que devolver un body bien formado con ceros. → Task 6.
2. **`date` malformado** (`2026-13-45`, `abc`, `2026-12-6`, string vacío) → 400, no un crash ni un silencioso "hoy". → Task 6.
3. **Movimientos con `unit_cost_cents` nulo mezclados con otros que lo tienen.** La línea tiene que sumar los conocidos y contar los desconocidos, no colapsar entera a `NULL`. → Task 6.
4. **El borde de las 06:00.** Dos pedidos en la misma fecha de calendario, uno 05:59 y otro 06:01 locales, caen en días comerciales distintos. → Task 4 (ventana pura) y Task 6 (end-to-end).
5. **La ventana anterior cruzando mes y año.** El `previous` de la semana del 1 de enero cae en diciembre del año anterior; el de marzo cae en febrero, que tiene 28 o 29 días. → Task 4.

---

## File Structure

**Creados:**

| Archivo | Responsabilidad |
|---|---|
| `src/database/migrations/1796608000000-finance-report-columns.ts` | Las tres columnas nuevas. |
| `src/modules/finance/business-day.ts` | Día comercial y ventanas de período. Puro, sin base. |
| `src/modules/finance/expense-categories.ts` | Lista cerrada de categorías. |
| `src/modules/finance/expenses.service.ts` | ABM de `expenses`. |
| `src/modules/finance/finance.service.ts` | Agregación del reporte. |
| `src/modules/finance/finance-admin.controller.ts` | Los cinco endpoints, todos `@Roles(ADMIN)`. |
| `src/modules/finance/finance.module.ts` | Wiring. |

**Modificados:** `mercado-pago.client.ts` (mapeo de la comisión), `payments.service.ts` (`reconcile`), `orders.service.ts` (`markCashCollected`), `inventory.service.ts` (`applyConsumption`, `registerMovement`), `inventory-admin.controller.ts` (`unitCostCents`), `app.module.ts` (registrar `FinanceModule`).

`src/modules/finance/entities/expense.entity.ts` ya existe y no se toca.

---

### Task 1: Migración de las tres columnas

**Files:**
- Create: `src/database/migrations/1796608000000-finance-report-columns.ts`
- Test: `test/migrations-finance.e2e-spec.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `payments.fee_cents` (`integer NULL`), `payments.net_received_cents` (`integer NULL`), `stock_movements.unit_cost_cents` (`integer NULL`).

- [ ] **Step 1: Write the failing test** en `test/migrations-finance.e2e-spec.ts`, mismo patrón que `test/migrations-stock.e2e-spec.ts` (`dataSource.initialize()` en `beforeAll`, `destroy()` en `afterAll`, consultas a `information_schema`)

```ts
it('payments tiene fee_cents y net_received_cents, nullables', async () => {
  const rows = await dataSource.query(
    `select column_name, data_type, is_nullable from information_schema.columns
     where table_name = 'payments' and column_name in ('fee_cents','net_received_cents')`,
  );
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ column_name: 'fee_cents', data_type: 'integer', is_nullable: 'YES' }),
    expect.objectContaining({ column_name: 'net_received_cents', data_type: 'integer', is_nullable: 'YES' }),
  ]));
});

it('stock_movements tiene unit_cost_cents, nullable', async () => {
  const [row] = await dataSource.query(
    `select data_type, is_nullable from information_schema.columns
     where table_name = 'stock_movements' and column_name = 'unit_cost_cents'`,
  );
  expect(row).toMatchObject({ data_type: 'integer', is_nullable: 'YES' });
});

it('las filas que ya existían quedan en null, no en cero', async () => {
  const [row] = await dataSource.query(
    `select count(*)::int as con_cero from stock_movements where unit_cost_cents = 0`,
  );
  expect(row.con_cero).toBe(0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest test/migrations-finance.e2e-spec.ts --forceExit`
Expected: FAIL — las columnas no existen.

- [ ] **Step 3: Write the migration**

Clase `FinanceReportColumns1796608000000`, mismo estilo que `1796521929526-order-ingredient-consumptions.ts`: `ALTER TABLE ... ADD` en `up()`, `DROP COLUMN` en `down()`. Sin `DEFAULT` y sin `NOT NULL` — las tres son `integer` nullable, y un default de `0` sería exactamente el anti-objetivo 1.

- [ ] **Step 4: Run the migration and the test**

Run: `npm run migration:run && npx jest test/migrations-finance.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/database/migrations/1796608000000-finance-report-columns.ts test/migrations-finance.e2e-spec.ts
git commit -m "feat(finance): columnas de comisión real y costo congelado"
```

---

### Task 2: Capturar la comisión real de Mercado Pago

**Files:**
- Modify: `src/modules/payments/mercado-pago.client.ts` (`MercadoPagoPaymentResponse`, `MercadoPagoPayment`, `toMercadoPagoPayment`)
- Modify: `src/modules/payments/payments.service.ts` (el único `update payments set status = ...` de `reconcile`)
- Modify: `src/modules/orders/orders.service.ts` (`markCashCollected`)
- Test: `test/mercado-pago-client.e2e-spec.ts` (mapeo, sin red), `test/payments-webhook.e2e-spec.ts` (escritura en `reconcile`), `test/orders-delivery.e2e-spec.ts` (camino del efectivo)

**Interfaces:**
- Consumes: las columnas de Task 1.
- Produces: `MercadoPagoPayment` gana `feeCents: number | null` y `netReceivedCents: number | null`. `payments.fee_cents` queda escrito en la transición a `approved` y nunca más.

- [ ] **Step 1: Write the failing mapping tests** en `test/mercado-pago-client.e2e-spec.ts`, en el `describe` que ya existe (reemplazando `global.fetch` con el mock que el archivo ya tiene)

```ts
it('la comisión es la suma de todos los fee_details, en centavos', async () => {
  fetchMock.mockResolvedValue(jsonResponse({
    id: 1, status: 'approved', external_reference: 'order-1', transaction_amount: 8700,
    fee_details: [{ type: 'mercadopago_fee', amount: 540.55 }, { type: 'financing_fee', amount: 10.2 }],
    transaction_details: { net_received_amount: 8149.25 },
  }));
  const pago = await new MercadoPagoHttpClient().getPayment('1');
  expect(pago).toMatchObject({ amountCents: 870000, feeCents: 55075, netReceivedCents: 814925 });
});

it.each([
  ['ausente', {}],
  ['vacío', { fee_details: [] }],
])('fee_details %s da null, nunca cero', async (_caso, extra) => {
  fetchMock.mockResolvedValue(jsonResponse({
    id: 1, status: 'approved', external_reference: 'order-1', transaction_amount: 8700, ...extra,
  }));
  const pago = await new MercadoPagoHttpClient().getPayment('1');
  expect(pago.feeCents).toBeNull();
  expect(pago.netReceivedCents).toBeNull();
});
```

`55075` es el único redondeo del mapeo: `(540.55 + 10.2) × 100 = 55075`, redondeado una vez sobre el total, no por `fee_detail`.

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest test/mercado-pago-client.e2e-spec.ts --forceExit`
Expected: FAIL — `feeCents` es `undefined`.

- [ ] **Step 3: Extend the client**

`MercadoPagoPaymentResponse` suma `fee_details?: Array<{ type: string; amount: number }>` y `transaction_details?: { net_received_amount?: number }`. `MercadoPagoPayment` suma `feeCents: number | null` y `netReceivedCents: number | null`. `toMercadoPagoPayment` los mapea; la conversión pesos→centavos sigue viviendo solo en este archivo. Un arreglo ausente **o vacío** da `null` (ver el comentario a escribir en el paso 7).

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest test/mercado-pago-client.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 5: Write the failing write-path tests**

En `test/payments-webhook.e2e-spec.ts`, dentro del `describe` existente (el stub de `MERCADO_PAGO_CLIENT` y el seeding ya están armados ahí): un pago que llega `approved` con `feeCents: 55075` deja `payments.fee_cents = 55075` y `net_received_cents = 814925`; uno que llega `approved` con `feeCents: null` deja `fee_cents` en `null`; y una reentrega posterior del webhook con otra comisión **no** reescribe la fila ya `approved`.

En `test/orders-delivery.e2e-spec.ts`, junto al test de `cash-collected` que ya existe:

```ts
it('un pedido en efectivo queda con comisión cero, no desconocida', async () => {
  // ... cobrar el pedido por el endpoint de cash-collected que ya usa este spec
  const [pago] = await dataSource.query(
    `select status, fee_cents, net_received_cents, amount_cents from payments where order_id = $1`,
    [orderId],
  );
  expect(pago).toMatchObject({ status: 'approved', fee_cents: 0 });
  expect(pago.net_received_cents).toBe(pago.amount_cents);
});
```

- [ ] **Step 6: Run to verify they fail**

Run: `npx jest test/payments-webhook.e2e-spec.ts test/orders-delivery.e2e-spec.ts --forceExit`
Expected: FAIL — las columnas quedan en `null`.

- [ ] **Step 7: Write both write points**

En `reconcile`, agregar las dos columnas al `update payments set status = $1, mp_payment_id = $2 where id = $3` que ya existe — no una sentencia nueva: ese `update` ya corre una sola vez, en la transición real de estado, después del chequeo de monotonicidad. En `markCashCollected`, agregar `fee_cents = 0` y `net_received_cents = amount_cents` al `update payments set status = $1` que ya tiene.

Comentar en el client, con el motivo: ausente y vacío son los dos `null` porque `reconcile` nunca reescribe un pago `approved`, así que un `0` escrito en una respuesta a la que todavía no le cargaron la comisión quedaría mal para siempre y en silencio. El `0` lo escribe únicamente el camino del efectivo, donde sí es un hecho.

- [ ] **Step 8: Run to verify they pass**

Run: `npx jest test/mercado-pago-client.e2e-spec.ts test/payments-webhook.e2e-spec.ts test/orders-delivery.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add src/modules/payments/mercado-pago.client.ts src/modules/payments/payments.service.ts src/modules/orders/orders.service.ts test/mercado-pago-client.e2e-spec.ts test/payments-webhook.e2e-spec.ts test/orders-delivery.e2e-spec.ts
git commit -m "feat(payments): guardar la comisión real de Mercado Pago al aprobar el pago"
```

---

### Task 3: Congelar el costo unitario en el movimiento de stock

**Files:**
- Modify: `src/modules/inventory/inventory.service.ts` (`RegisterMovementInput`, `applyConsumption`, `registerMovement`)
- Modify: `src/modules/inventory/inventory-admin.controller.ts` (`RegisterMovementRequestBody`, `parseUnitCostCents`)
- Test: `test/stock-consumption.e2e-spec.ts` (consumo), `test/stock-movements.e2e-spec.ts` (manual)

**Interfaces:**
- Consumes: `stock_movements.unit_cost_cents` de Task 1.
- Produces: `RegisterMovementInput` gana `unitCostCents: number | null`. Todo `stock_movements` escrito desde ahora lleva su costo congelado.

- [ ] **Step 1: Write the failing consumption test** en `test/stock-consumption.e2e-spec.ts`

```ts
it('el consumo congela el costo del insumo al aceptar el pedido', async () => {
  await dataSource.query(`update ingredients set cost_per_unit_cents = 1200 where id = $1`, [queso]);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await aceptar(orderId);
  const [mov] = await dataSource.query(
    `select unit_cost_cents from stock_movements where order_id = $1 and type = 'consumption'`,
    [orderId],
  );
  expect(mov.unit_cost_cents).toBe(1200);
});

it('cambiar el costo del insumo no mueve el costo ya congelado', async () => {
  await dataSource.query(`update ingredients set cost_per_unit_cents = 1200 where id = $1`, [queso]);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await aceptar(orderId);
  await dataSource.query(`update ingredients set cost_per_unit_cents = 9999 where id = $1`, [queso]);
  const [mov] = await dataSource.query(
    `select unit_cost_cents from stock_movements where order_id = $1 and type = 'consumption'`,
    [orderId],
  );
  expect(mov.unit_cost_cents).toBe(1200);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest test/stock-consumption.e2e-spec.ts --forceExit`
Expected: FAIL — `unit_cost_cents` es `null`.

- [ ] **Step 3: Invert the two statements in `applyConsumption`**

Hoy el loop por insumo hace primero el `insert into stock_movements` y después el `update ingredients ... returning`. Invertir el orden: primero el `update`, agregando `cost_per_unit_cents` al `RETURNING` que ya devuelve `stock_before`/`stock_after`, y después el `insert` con ese valor. Así el costo que se congela es el que estaba bajo el lock de fila, no uno leído antes de tomarlo.

Dejar comentado por qué esto **no** toca el orden global de locks que arregló el deadlock del plan de stock: el `order by ingredient_id` del `select` de consumos sigue siendo lo que fija el orden, y las dos sentencias de una misma iteración tocan la misma fila de `ingredients`. Mantener el desempaque de la tupla `[rows, rowCount]` que ya documenta ese `update` (no es un `select`).

- [ ] **Step 4: Run to verify it passes, y que nada del plan de stock se rompió**

Run: `npx jest test/stock-consumption.e2e-spec.ts test/stock-movements.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 5: Write the failing manual-movement tests** en el `describe` "Movimientos manuales de stock y existencias" de `test/stock-movements.e2e-spec.ts`, que ya tiene `tomate` seedeado con `cost_per_unit_cents = 999`

```ts
it('una compra con unitCostCents congela el precio pagado', async () => {
  await registrar({ ingredientId: tomate, type: 'purchase', quantity: 3, unitCostCents: 1500 });
  const [mov] = await dataSource.query(
    `select unit_cost_cents from stock_movements where ingredient_id = $1`, [tomate]);
  expect(mov.unit_cost_cents).toBe(1500);
});

it('cargar una compra no cambia el costo del catálogo', async () => {
  await registrar({ ingredientId: tomate, type: 'purchase', quantity: 3, unitCostCents: 1500 });
  const [ing] = await dataSource.query(
    `select cost_per_unit_cents from ingredients where id = $1`, [tomate]);
  expect(ing.cost_per_unit_cents).toBe(999);
});

it('sin unitCostCents cae al costo del insumo', async () => {
  await registrar({ ingredientId: tomate, type: 'waste', quantity: 1, reason: 'Se pasó' });
  const [mov] = await dataSource.query(
    `select unit_cost_cents from stock_movements where ingredient_id = $1`, [tomate]);
  expect(mov.unit_cost_cents).toBe(999);
});

it.each([
  ['negativo', -1],
  ['no entero', 10.5],
  ['no numérico', 'abc'],
])('rechaza un unitCostCents %s sin escribir nada', async (_caso, unitCostCents) => {
  const res = await registrar({ ingredientId: tomate, type: 'purchase', quantity: 1, unitCostCents });
  expect(res.status).toBe(400);
  expect(await dataSource.query(
    `select id from stock_movements where ingredient_id = $1`, [tomate])).toEqual([]);
});

it('ningún GET de inventario expone el costo congelado', async () => {
  await registrar({ ingredientId: tomate, type: 'purchase', quantity: 1, unitCostCents: 1500 });
  const res = await request(server)
    .get(`/admin/inventory/movements?ingredientId=${tomate}`).set(auth(staffToken));
  expect(res.body[0]).not.toHaveProperty('unitCostCents');
  expect(res.body[0]).not.toHaveProperty('unit_cost_cents');
});
```

`0` es un `unitCostCents` válido: un insumo regalado o una muestra tienen costo cero, que es un hecho, no un dato faltante.

- [ ] **Step 6: Run to verify they fail**

Run: `npx jest test/stock-movements.e2e-spec.ts --forceExit`
Expected: FAIL — el body ignora `unitCostCents`.

- [ ] **Step 7: Accept `unitCostCents` en el controller**

`RegisterMovementRequestBody` suma `unitCostCents?: unknown`. Un `parseUnitCostCents(raw: unknown): number | null` privado, mismo estilo que `parseQuantity`: `undefined`/`null` ⇒ `null`; si viene, entero (`Number.isInteger`) y `>= 0`, o `BadRequestException`.

- [ ] **Step 8: Freeze it en `registerMovement`**

`RegisterMovementInput` suma `unitCostCents: number | null`. Dentro de la transacción que ya existe, el `select 1 from ingredients where id = $1 for update` pasa a traer también `cost_per_unit_cents`, y el `insert into stock_movements` suma la columna con `input.unitCostCents ?? cost_per_unit_cents`. **No** actualizar `ingredients.cost_per_unit_cents`: cargar una compra no puede cambiar en silencio el costo de todo lo que venga después; eso es del ABM de insumos, fuera de alcance. Dejarlo comentado.

- [ ] **Step 9: Run to verify they pass**

Run: `npx jest test/stock-movements.e2e-spec.ts test/stock-consumption.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 10: Commit**

```bash
git add src/modules/inventory/ test/stock-movements.e2e-spec.ts test/stock-consumption.e2e-spec.ts
git commit -m "feat(inventory): congelar el costo unitario en cada movimiento de stock"
```

---

### Task 4: El día comercial y las ventanas de período

**Files:**
- Create: `src/modules/finance/business-day.ts`
- Test: `test/business-day.e2e-spec.ts`

El sufijo `.e2e-spec.ts` es obligatorio aunque este sea un test unitario puro: el `testRegex` del proyecto es `(\.|/)e2e-spec\.ts$`, así que un `.spec.ts` no se ejecutaría nunca. Hay precedente — `mercado-pago-client.e2e-spec.ts` también es un test unitario con `fetch` mockeado.

**Interfaces:**
- Consumes: nada. Módulo puro, sin base y sin Nest.
- Produces:

```ts
export type ReportPeriod = 'daily' | 'weekly' | 'monthly';
export interface BusinessDayWindow { kind: ReportPeriod; from: string; to: string }  // 'YYYY-MM-DD', ambos inclusive

export function currentBusinessDate(now: Date, timezone: string, cutoffHour: number): string;
export function resolveWindow(kind: ReportPeriod, businessDate: string): BusinessDayWindow;
export function previousWindow(window: BusinessDayWindow): BusinessDayWindow;
export function isIsoDate(raw: string): boolean;  // 'YYYY-MM-DD' estricto y existente
```

`isIsoDate` valida la forma, no el significado: lo usan tanto el `date` del reporte (que es una fecha comercial) como el `date` de un gasto (que es una fecha de calendario). Son el mismo formato y la misma validación.

- [ ] **Step 1: Write the failing tests** en `test/business-day.e2e-spec.ts` (sin `dataSource`, sin app Nest)

```ts
const TZ = 'America/Argentina/Buenos_Aires';

// Review Focus 4
it.each([
  ['05:59 local pertenece al día anterior', '2026-12-06T08:59:00Z', '2026-12-05'],
  ['06:01 local pertenece al día en curso', '2026-12-06T09:01:00Z', '2026-12-06'],
])('%s', (_caso, iso, esperado) => {
  expect(currentBusinessDate(new Date(iso), TZ, 6)).toBe(esperado);
});

it('la semana es ISO: arranca lunes y termina domingo', () => {
  expect(resolveWindow('weekly', '2026-12-06')).toEqual(
    { kind: 'weekly', from: '2026-11-30', to: '2026-12-06' });
});

it('el mes es el mes calendario completo', () => {
  expect(resolveWindow('monthly', '2026-12-06')).toEqual(
    { kind: 'monthly', from: '2026-12-01', to: '2026-12-31' });
});

it('el día es un solo día comercial', () => {
  expect(resolveWindow('daily', '2026-12-06')).toEqual(
    { kind: 'daily', from: '2026-12-06', to: '2026-12-06' });
});

// Review Focus 5
it.each([
  ['la semana anterior cruza el año', { kind: 'weekly', from: '2026-12-28', to: '2027-01-03' },
    { kind: 'weekly', from: '2026-12-21', to: '2026-12-27' }],
  ['el mes anterior cruza el año', { kind: 'monthly', from: '2027-01-01', to: '2027-01-31' },
    { kind: 'monthly', from: '2026-12-01', to: '2026-12-31' }],
  ['el mes anterior respeta febrero', { kind: 'monthly', from: '2027-03-01', to: '2027-03-31' },
    { kind: 'monthly', from: '2027-02-01', to: '2027-02-28' }],
  ['febrero bisiesto', { kind: 'monthly', from: '2028-03-01', to: '2028-03-31' },
    { kind: 'monthly', from: '2028-02-01', to: '2028-02-29' }],
  ['el día anterior cruza el mes', { kind: 'daily', from: '2027-03-01', to: '2027-03-01' },
    { kind: 'daily', from: '2027-02-28', to: '2027-02-28' }],
] as const)('%s', (_caso, actual, esperado) => {
  expect(previousWindow(actual)).toEqual(esperado);
});

it.each(['2026-13-45', '2026-02-30', 'abc', '2026-12-6', '', '2026-12-06T00:00:00Z'])(
  'isIsoDate rechaza %p', (raw) => expect(isIsoDate(raw)).toBe(false));

it('isIsoDate acepta una fecha válida', () =>
  expect(isIsoDate('2026-12-06')).toBe(true));
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest test/business-day.e2e-spec.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Implement the four functions**

`currentBusinessDate` resuelve la hora local con `Intl.DateTimeFormat` y `timeZone` (sin dependencias nuevas, y es lo único que necesita conocer la zona); si la hora local es menor a `cutoffHour`, el día comercial es el anterior. Las otras tres operan sobre fechas `YYYY-MM-DD` en espacio de fecha pura, sin zonas ni DST: construir con `Date.UTC` sobre las partes es seguro ahí. `previousWindow` desplaza según `kind` — un día, una semana ISO, un mes calendario — y nunca por "restar 7/30 días".

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest test/business-day.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/finance/business-day.ts test/business-day.e2e-spec.ts
git commit -m "feat(finance): día comercial con corte configurable y ventanas de período"
```

---

### Task 5: ABM de gastos

**Files:**
- Create: `src/modules/finance/expense-categories.ts`, `src/modules/finance/expenses.service.ts`, `src/modules/finance/finance-admin.controller.ts`, `src/modules/finance/finance.module.ts`
- Modify: `src/app.module.ts`
- Test: `test/finance-expenses.e2e-spec.ts`

**Interfaces:**
- Consumes: `isIsoDate` de Task 4 para validar `date`.
- Produces:

```ts
export const EXPENSE_CATEGORIES = ['alquiler','sueldos','repartidores','servicios','impuestos','mantenimiento','marketing','otros'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface ExpenseDto { id: string; category: ExpenseCategory; amountCents: number; description: string; date: string }
export interface CreateExpenseInput { category: ExpenseCategory; amountCents: number; description: string; date: string }
export type UpdateExpenseInput = Partial<CreateExpenseInput>;

class ExpensesService {
  create(input: CreateExpenseInput): Promise<ExpenseDto>;
  list(filter: { from?: string; to?: string; category?: ExpenseCategory }): Promise<ExpenseDto[]>;  // date desc
  update(id: string, input: UpdateExpenseInput): Promise<ExpenseDto>;  // NotFoundException si no existe
  remove(id: string): Promise<void>;                                   // NotFoundException si no existe
}
```

`FinanceAdminController` es `@Controller('admin/finance')` + `@UseGuards(RolesGuard)` + `@Roles(UserRole.ADMIN)` a nivel de clase. `FinanceModule` importa `AuthModule` (de ahí sale `RolesGuard`, igual que en `InventoryModule`) y se registra en `app.module.ts`.

- [ ] **Step 1: Write the failing tests** en `test/finance-expenses.e2e-spec.ts`, mismo armado que `test/stock-movements.e2e-spec.ts` pero sin catálogo ni zonas: alcanza con un admin, un staff y un customer seedeados, y el `overrideProvider(getRepositoryToken(StoreSettings))` que ya usan los otros specs. Borrar los `expenses` creados en `afterEach`.

```ts
it('crea un gasto y lo devuelve con id', async () => {
  const res = await crear({ category: 'repartidores', amountCents: 450000, description: 'Turno sábado', date: '2026-12-05' });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ category: 'repartidores', amountCents: 450000, date: '2026-12-05' });
  expect(res.body.id).toBeDefined();
});

it.each([
  ['categoría inventada', { category: 'mercaderia' }],
  ['categoría de mercadería', { category: 'insumos' }],
  ['monto cero', { amountCents: 0 }],
  ['monto negativo', { amountCents: -100 }],
  ['monto no entero', { amountCents: 10.5 }],
  ['fecha inexistente', { date: '2026-02-30' }],
  ['fecha mal formada', { date: '5/12/2026' }],
  ['descripción vacía', { description: '  ' }],
])('rechaza %s', async (_caso, patch) => {
  const res = await crear({ category: 'otros', amountCents: 1000, description: 'x', date: '2026-12-05', ...patch });
  expect(res.status).toBe(400);
});

it('lista filtrando por rango y categoría', async () => {
  await crear({ category: 'alquiler', amountCents: 100, description: 'a', date: '2026-11-01' });
  await crear({ category: 'sueldos', amountCents: 200, description: 'b', date: '2026-12-05' });
  const res = await listar('?from=2026-12-01&to=2026-12-31');
  expect(res.body.map((e: ExpenseDto) => e.category)).toEqual(['sueldos']);
  expect((await listar('?category=alquiler')).body).toHaveLength(1);
});

it('edita un gasto de un período ya cerrado', async () => {
  const { body } = await crear({ category: 'otros', amountCents: 1000, description: 'tipeado mal', date: '2026-01-05' });
  const res = await editar(body.id, { amountCents: 2000 });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ amountCents: 2000, category: 'otros', date: '2026-01-05' });
});

it('borra un gasto', async () => {
  const { body } = await crear({ category: 'otros', amountCents: 1000, description: 'x', date: '2026-12-05' });
  expect((await borrar(body.id)).status).toBe(200);
  expect((await listar('')).body).toHaveLength(0);
});

it('editar un gasto que no existe da 404', async () => {
  expect((await editar(randomUUID(), { amountCents: 500 })).status).toBe(404);
});

it('borrar un gasto que no existe da 404', async () => {
  expect((await borrar(randomUUID())).status).toBe(404);
});

it.each([['staff', () => staffToken], ['customer', () => customerToken]])(
  '%s no entra a /admin/finance/expenses', async (_rol, token) => {
  await request(server).get('/admin/finance/expenses').set(auth(token())).expect(403);
  await request(server).post('/admin/finance/expenses').set(auth(token()))
    .send({ category: 'otros', amountCents: 1, description: 'x', date: '2026-12-05' }).expect(403);
});
```

El test de staff en 403 es el que prueba la restricción admin-only del spec: es el único controller del proyecto que excluye a staff.

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest test/finance-expenses.e2e-spec.ts --forceExit`
Expected: FAIL — 404 en todas las rutas; el módulo no existe.

- [ ] **Step 3: Write `expense-categories.ts` y `expenses.service.ts`**

SQL crudo vía `dataSource.query`, sin repositorio, mismo patrón que `InventoryService`. `update` con campos parciales: construir el `set` solo con los que vinieron, y usar `returning *` para devolver la fila ya escrita sin un `select` extra. `update`/`remove` tiran `NotFoundException` cuando no tocaron ninguna fila.

- [ ] **Step 4: Write `finance-admin.controller.ts` con los cuatro endpoints y la validación a mano**

`POST`/`GET`/`PATCH /:id`/`DELETE /:id` bajo `admin/finance/expenses`. Métodos privados de parseo, mismo estilo que `InventoryAdminController`: `parseCategory` (contra `EXPENSE_CATEGORIES`), `parseAmountCents` (entero `> 0`), `parseDescription` (string no vacío al trimear), `parseDate` (`isIsoDate`). El `PATCH` acepta un subconjunto y rechaza un body sin ningún campo conocido.

- [ ] **Step 5: Write `finance.module.ts` y registrarlo en `app.module.ts`**

- [ ] **Step 6: Run to verify it passes**

Run: `npx jest test/finance-expenses.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/modules/finance/ src/app.module.ts test/finance-expenses.e2e-spec.ts
git commit -m "feat(finance): ABM de gastos admin-only con categorías cerradas"
```

---

### Task 6: El reporte financiero

**Files:**
- Create: `src/modules/finance/finance.service.ts`
- Modify: `src/modules/finance/finance-admin.controller.ts` (la ruta del reporte), `src/modules/finance/finance.module.ts` (registrar el service)
- Test: `test/finance-report.e2e-spec.ts`

**Interfaces:**
- Consumes: `ReportPeriod`/`BusinessDayWindow`/`currentBusinessDate`/`resolveWindow`/`previousWindow`/`isIsoDate` de Task 4; `payments.fee_cents` y `stock_movements.unit_cost_cents` de Tasks 1-3; `EXPENSE_CATEGORIES` y `ExpenseCategory` de Task 5.
- Produces:

```ts
export interface SalesLine { subtotalCents: number; deliveryFeeCents: number; discountTotalCents: number; totalCents: number; pedidos: number }
export interface ExpenseByCategory { category: ExpenseCategory; amountCents: number }

export interface FinanceReportLines {
  ventas: SalesLine;
  comisionCents: number; comisionSinDato: number;
  reembolsosCents: number;                                 // informativo, fuera del margen
  costoInsumosCents: number; costoInsumosSinDato: number; pedidosSinConsumo: number;
  mermaCents: number;
  gastosCents: number; gastosPorCategoria: ExpenseByCategory[];
  comprasCents: number;                                    // informativo, fuera del margen
  margenCents: number;
}
export interface FinanceReportPeriod extends FinanceReportLines { period: BusinessDayWindow }
export interface FinanceReport extends FinanceReportPeriod { previous: FinanceReportPeriod }

class FinanceService {
  report(kind: ReportPeriod, date?: string): Promise<FinanceReport>;
}
```

**Reglas que el SQL tiene que respetar** (del spec, y es lo que los tests verifican):

- **Ventas:** pedidos cuyo estado **actual** es `accepted`, `ready`, `on_the_way` o `delivered`, por día comercial de `orders.created_at`.
- **Comisión:** `payments.fee_cents` de los pagos de esos pedidos. `comisionSinDato` cuenta los `approved` con `fee_cents is null`.
- **Costo de consumo:** `stock_movements` `type='consumption'`, fechado por el día comercial **del pedido** (join por `order_id` a `orders.created_at`), con `-quantity`.
- **Merma y compras:** `type='waste'`/`'purchase'`, por su propio `created_at`, con `abs(quantity)`.
- **`adjustment`:** excluido de toda línea de costo.
- **Gastos:** `expenses.amount_cents` por `expenses.date` entre `from` y `to` de la ventana. `date` es un `date` sin hora: se compara tal cual, el corte de las 06:00 no lo toca.
- **Reembolsos:** `refunds.amount_cents` por día comercial de `refunds.created_at`.
- **Redondeo único:** `round(sum(...))::bigint` sobre la suma de productos exactos, nunca por movimiento.
- **Margen:** `ventas.totalCents − comisionCents − costoInsumosCents − mermaCents − gastosCents`. Reembolsos y compras quedan afuera.
- **`pedidosSinConsumo`:** pedidos-venta del período con filas en `order_ingredient_consumptions` pero ningún movimiento `consumption`.

- [ ] **Step 1: Write the failing tests** en `test/finance-report.e2e-spec.ts`, con catálogo, zona y receta propios (cuadrado de coordenadas que no se superponga con los de los otros specs, ver el comentario de `stock-movements.e2e-spec.ts`)

Dos fechas que los tests usan en todos lados, para que no se contradigan entre sí: `hoyComercial` es `currentBusinessDate(new Date(), tz, 6)`, calculada una vez en el `beforeAll` con el mismo helper de Task 4 que el service usa; `diaDelPedido` es el `hoyComercial` del pedido que ese test creó. Donde un test necesita un `created_at` que no sea ahora (el del corte de las 06:00, y los de días pasados), lo fuerza con un `update orders set created_at = $1` por SQL después de crear el pedido por la API — la API no deja elegir la fecha, y forzarla es lo único que hace el caso reproducible.

```ts
// Review Focus 1
it('un período sin ningún dato devuelve ceros, no nulls', async () => {
  const res = await reporte('daily', '2020-01-01');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({
    ventas: { subtotalCents: 0, deliveryFeeCents: 0, discountTotalCents: 0, totalCents: 0, pedidos: 0 },
    comisionCents: 0, comisionSinDato: 0, reembolsosCents: 0,
    costoInsumosCents: 0, costoInsumosSinDato: 0, pedidosSinConsumo: 0,
    mermaCents: 0, gastosCents: 0, gastosPorCategoria: [], comprasCents: 0, margenCents: 0,
  });
  expect(res.body.previous).toMatchObject({ margenCents: 0 });
});

// Review Focus 2
it.each(['2026-13-45', '2026-02-30', 'abc', '2026-12-6', ''])(
  'rechaza date=%p con 400', async (date) => {
  expect((await reporte('daily', date)).status).toBe(400);
});

it.each(['anual', 'DAILY', ''])('rechaza period=%p con 400', async (period) => {
  expect((await request(server).get(`/admin/finance/report?period=${period}&date=2026-12-06`)
    .set(auth(adminToken))).status).toBe(400);
});

it('la venta, la comisión y el costo del mismo pedido caen en el mismo día', async () => {
  // pedido aceptado con receta de 0.300 de queso a 1000 c/u y comisión de 55075
  const res = await reporte('daily', diaDelPedido);
  expect(res.body.ventas).toMatchObject({ totalCents: TOTAL_CENTS, pedidos: 1 });
  expect(res.body.comisionCents).toBe(55075);
  expect(res.body.costoInsumosCents).toBe(300);
  expect(res.body.margenCents).toBe(TOTAL_CENTS - 55075 - 300);
});

it('un pedido cancelado después de aceptado no es venta pero su costo cuenta', async () => {
  // aceptar (corre applyConsumption) y después cancelar
  const res = await reporte('daily', diaDelPedido);
  expect(res.body.ventas.pedidos).toBe(0);
  expect(res.body.costoInsumosCents).toBeGreaterThan(0);
});

it('el reembolso no resta del margen, y se informa aparte', async () => {
  // pedido pago y reembolsado: refundOrder lo deja cancelled en la misma transacción
  const res = await reporte('daily', diaDelPedido);
  expect(res.body.reembolsosCents).toBeGreaterThan(0);
  expect(res.body.margenCents).toBe(-res.body.costoInsumosCents);
});

// Review Focus 3
it('suma los costos conocidos y cuenta los nulos sin colapsar la línea', async () => {
  // dos movimientos de merma del mismo día: uno con unit_cost_cents 500, el otro forzado a null por SQL
  const res = await reporte('daily', hoyComercial);
  expect(res.body.mermaCents).toBe(500);
  expect(res.body.costoInsumosSinDato).toBe(1);
});

it('un pago aprobado sin comisión se cuenta, no se suma como cero', async () => {
  const res = await reporte('daily', diaDelPedido);
  expect(res.body.comisionCents).toBe(0);
  expect(res.body.comisionSinDato).toBe(1);
});

it('una compra no entra al margen, solo a su propia línea', async () => {
  const res = await reporte('daily', hoyComercial);
  expect(res.body.comprasCents).toBeGreaterThan(0);
  expect(res.body.margenCents).toBe(-res.body.mermaCents - res.body.gastosCents);
});

it('un ajuste no aparece en ninguna línea de costo', async () => {
  const antes = (await reporte('daily', hoyComercial)).body;
  await registrarAjuste({ quantity: -5, reason: 'Recuento' });
  const despues = (await reporte('daily', hoyComercial)).body;
  expect(despues.mermaCents).toBe(antes.mermaCents);
  expect(despues.comprasCents).toBe(antes.comprasCents);
  expect(despues.margenCents).toBe(antes.margenCents);
});

it('los gastos entran al margen y se desglosan por categoría', async () => {
  await crearGasto({ category: 'repartidores', amountCents: 450000, date: hoyComercial });
  await crearGasto({ category: 'alquiler', amountCents: 200000, date: hoyComercial });
  const res = await reporte('daily', hoyComercial);
  expect(res.body.gastosCents).toBe(650000);
  expect(res.body.gastosPorCategoria).toEqual(expect.arrayContaining([
    { category: 'repartidores', amountCents: 450000 },
    { category: 'alquiler', amountCents: 200000 },
  ]));
});

it('un pedido aceptado sin movimiento de consumo se cuenta en pedidosSinConsumo', async () => {
  // aceptar con applyConsumption stubeado para que falle: `accept` se come el fallo
  const res = await reporte('daily', diaDelPedido);
  expect(res.body.pedidosSinConsumo).toBe(1);
  expect(res.body.costoInsumosCents).toBe(0);
});

// Review Focus 4, end-to-end
it('el corte de las 06:00 separa dos pedidos de la misma fecha de calendario', async () => {
  // dos pedidos con created_at forzado por SQL a 05:59 y 06:01 locales del mismo día
  expect((await reporte('daily', '2026-12-05')).body.ventas.pedidos).toBe(1);
  expect((await reporte('daily', '2026-12-06')).body.ventas.pedidos).toBe(1);
});

it('period y previous son las ventanas que corresponden', async () => {
  const res = await reporte('weekly', '2026-12-06');
  expect(res.body.period).toEqual({ kind: 'weekly', from: '2026-11-30', to: '2026-12-06' });
  expect(res.body.previous.period).toEqual({ kind: 'weekly', from: '2026-11-23', to: '2026-11-29' });
});

it('sin date usa el día comercial en curso', async () => {
  const res = await request(server).get('/admin/finance/report?period=daily').set(auth(adminToken));
  expect(res.status).toBe(200);
  expect(res.body.period.from).toBe(hoyComercial);
});

it.each([['staff', () => staffToken], ['customer', () => customerToken]])(
  '%s no ve el reporte', async (_rol, token) => {
  await request(server).get('/admin/finance/report?period=daily').set(auth(token())).expect(403);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest test/finance-report.e2e-spec.ts --forceExit`
Expected: FAIL — 404 en `/admin/finance/report`.

- [ ] **Step 3: Implement `FinanceService.report`**

Resolver `timezone`/`report_day_cutoff_hour` desde `store_settings` (una fila, `id = 1`), armar la ventana con Task 4, y calcular las líneas de la ventana y de la anterior con las reglas de arriba. Envolver cada `sum()` en `coalesce(..., 0)` y cada `count()` en `::int` — sin eso, un período vacío devuelve `null` y el margen sale `NaN` (Review Focus 1). `gastosPorCategoria` solo trae las categorías con monto en el período, no las ocho siempre.

Queda a criterio del implementador si es una consulta por línea o menos consultas más grandes, y si conviene cachear el par `timezone`/`cutoff` o leerlo en cada request.

- [ ] **Step 4: Add the route**

`GET report` en `FinanceAdminController`, con `parsePeriod` (contra `'daily'|'weekly'|'monthly'`) y `parseReportDate` (el `isIsoDate` que Task 5 ya usa; `undefined` es válido y significa el día comercial en curso, pero un string vacío o malformado es 400 — no se cae al default).

- [ ] **Step 5: Run to verify it passes**

Run: `npx jest test/finance-report.e2e-spec.ts --forceExit`
Expected: PASS

- [ ] **Step 6: Run the whole suite y el lint**

Run: `npm test -- --forceExit && npm run lint`
Expected: PASS, sin regresiones en los specs de stock, pagos y pedidos que Tasks 2-3 tocaron.

- [ ] **Step 7: Commit**

```bash
git add src/modules/finance/ test/finance-report.e2e-spec.ts
git commit -m "feat(finance): reporte financiero por período con comparación"
```
