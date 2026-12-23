# Pantalla de Stock — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el dueño pueda ver existencias, cargar compras/mermas/ajustes, mantener el insumo completo (alta, unidad, mínimo, costo, archivado) y auditar los movimientos, desde una pantalla `/stock` en el dashboard.

**Architecture:** Cinco tareas de backend abren lo que falta —archivado de insumos con `deleted_at`, el freno por recetas de productos activos, y dos endpoints admin-only que exponen costo e historial enriquecido— y cinco de dashboard construyen la pantalla: capa de datos, tabla, panel lateral con el formulario de movimiento, modal de alta/edición, y la página que arma todo con su pestaña de movimientos. El backend de inventario existente (`registerMovement`, `applyConsumption`, el socket `stock:low`) no se toca.

**Tech Stack:** Backend NestJS 11 + Fastify + TypeORM 0.3 + PostgreSQL, Jest (`*.e2e-spec.ts`). Dashboard Next.js 16 / React 19 / TypeScript / Tailwind v4 / TanStack Query v5 / Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-12-22-dashboard-stock-design.md`

## Global Constraints

- **Plata en centavos enteros** (`*_cents`), nunca float. Cantidades físicas en `numeric(10,3)`; el backend rechaza más de 3 decimales (`quantity admite hasta 3 decimales como máximo`).
- **Lógica de negocio con SQL parametrizado crudo** (`dataSource.query` / `manager.query`), nunca repositorios de TypeORM. Las entidades son para migraciones y tipos.
- **Soft delete vía `deleted_at`**, nunca `DELETE` físico desde esta pantalla.
- **El costo (`cost_per_unit_cents`, `unit_cost_cents`) no puede viajar por ningún endpoint que alcance `staff`.** Los endpoints nuevos que lo exponen llevan `@Roles(UserRole.ADMIN)` a nivel de método (el `Reflector` usa `getAllAndOverride([handler, class])`, así que el método pisa a la clase).
- **La pantalla nunca manda `stockQuantity` en `PATCH /admin/ingredients/:id`.** Toda corrección de existencia es un movimiento `adjustment` con motivo.
- Tests de backend: solo corren si el archivo termina en `*.e2e-spec.ts`. Suite completa con `--maxWorkers=2`.
- Dashboard: Tailwind v4 **solo con valores arbitrarios de tokens CSS** (`text-[color:var(--color-danger)]`), nunca hex crudo. Formato es-AR: coma decimal, punto de miles.
- La pantalla vive en la sección **Operación** del sidebar, que usa el tema claro: el contenedor raíz lleva `theme-ops-light` + `bg-[color:var(--color-bg)]`, igual que `/productos` y `/pedidos`.
- **`dashboard/AGENTS.md`**: esta versión de Next.js tiene cambios de ruptura respecto de lo que el modelo "sabe". Leer la guía correspondiente en `node_modules/next/dist/docs/` antes de escribir código de Next.
- Reglas del movimiento manual, ya implementadas y que nada acá cambia: tipos `purchase` / `waste` / `adjustment` (nunca `consumption`); `quantity` firmada y distinta de cero; **motivo obligatorio en `waste` y `adjustment`**; `unitCostCents` entero `>= 0` y, si no viene, el backend congela el costo de referencia.

## Review Focus

- **Cantidad escrita a la es-AR ("1,5") o con más de 3 decimales** — el campo tiene que mandar un número válido al backend o explicar el rechazo, nunca mandar `NaN` ni un string. *(Task 6, Task 8)*
- **Un movimiento que deja la existencia negativa** — se carga igual, y la fila pasa a rojo con la lectura de "el dato está desactualizado". No se recorta a cero ni se bloquea. *(Task 7)*
- **Merma o ajuste sin motivo** — el formulario no deja enviar, y si el backend devuelve 400 igual, se muestra el mensaje. *(Task 8)*
- **Un insumo archivado que sigue en la receta de un producto inactivo** — el precio y el detalle de ese producto tienen que seguir resolviendo el insumo. El filtro de archivados va en listados y selectores, nunca en los joins que resuelven una receta existente. *(Task 1)*
- **Una compra con precio `0`** (insumo regalado o muestra) — es un precio real, no un dato faltante: se guarda `0`, no se cae al costo de referencia. *(Task 4, Task 9)*

---

## Estructura de archivos

**Backend**
- Crear: `backend/src/database/migrations/1797200000000-ingredients-archive.ts` — agrega `deleted_at` a `ingredients`.
- Modificar: `backend/src/modules/catalog/entities/ingredient.entity.ts` — columna `deletedAt`.
- Modificar: `backend/src/modules/catalog/catalog.service.ts` — filtro de archivados en listados/selectores/validación de receta; `archiveIngredient` / `restoreIngredient`; guarda al reactivar un producto.
- Modificar: `backend/src/modules/catalog/catalog-admin.controller.ts` — rutas de archivar/reactivar.
- Modificar: `backend/src/modules/inventory/inventory.service.ts` — filtro en `listStock`; `listIngredientsForStockScreen`; `listMovementsDetailed`.
- Modificar: `backend/src/modules/inventory/inventory-admin.controller.ts` — las dos rutas admin-only.
- Tests: `backend/test/ingredients-archive.e2e-spec.ts`, `backend/test/inventory-admin-screen.e2e-spec.ts`.

**Dashboard**
- Crear: `dashboard/lib/stock/types.ts`, `dashboard/lib/stock/api.ts`, `dashboard/lib/stock/use-stock.ts`.
- Crear: `dashboard/components/stock/ingredient-table.tsx`, `ingredient-panel.tsx`, `movement-form.tsx`, `ingredient-editor.tsx`, `movement-feed.tsx`.
- Crear: `dashboard/app/(shell)/stock/page.tsx`.
- Tests: uno `.test.ts(x)` al lado de cada archivo, como ya hace `components/products/`.

---

## Task 1: Archivado de insumos en la base

**Files:**
- Create: `backend/src/database/migrations/1797200000000-ingredients-archive.ts`
- Modify: `backend/src/modules/catalog/entities/ingredient.entity.ts`
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`listIngredientsForAdmin` ~1576, validación de receta ~1217)
- Modify: `backend/src/modules/inventory/inventory.service.ts` (`listStock` ~639)
- Test: `backend/test/ingredients-archive.e2e-spec.ts`

**Interfaces:**
- Produces: columna `ingredients.deleted_at timestamptz null`; `AdminIngredientDto` y `AdminIngredientOptionDto` sin cambios de forma.

- [ ] **Step 1: Escribir los tests que fallan**

En `backend/test/ingredients-archive.e2e-spec.ts`:

```ts
it('listIngredientsForAdmin no devuelve un insumo archivado', ...)
it('listStock no devuelve un insumo archivado', ...)
it('guardar una receta con un insumo archivado devuelve 400', ...)
it('el precio de un producto cuya receta tiene un insumo archivado se sigue resolviendo', ...)
it('el detalle de admin de ese producto sigue mostrando el ingrediente archivado', ...)
```

El cuarto y el quinto son el corazón de la tarea: archivar **no** puede romper un producto que ya tenía ese insumo en su receta.

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/ingredients-archive.e2e-spec.ts`
Expected: FAIL — la columna `deleted_at` no existe.

- [ ] **Step 3: Migración**

`1797200000000-ingredients-archive.ts`, con `up` y `down`: `alter table ingredients add column deleted_at timestamptz null` y un índice parcial `where deleted_at is null` si el `order by name` de los listados lo justifica.

- [ ] **Step 4: Columna en la entidad y filtros**

`deletedAt: Date | null` en `Ingredient`. Agregar `where deleted_at is null` en: `listIngredientsForAdmin` (el selector de recetas), `listStock`, y el `select id from ingredients where id = any($1)` que valida los ingredientes al guardar una receta — ahí el insumo archivado tiene que caer como id inexistente, o sea 400.

**No tocar** el join de `pricing.service.ts` (~282) ni los joins de lectura de receta de `catalog.service.ts` (~575, ~876): un insumo archivado que todavía figura en la receta de un producto inactivo tiene que seguir resolviendo.

- [ ] **Step 5: Correr los tests**

Run: `cd backend && npx jest test/ingredients-archive.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/database/migrations/1797200000000-ingredients-archive.ts backend/src/modules/catalog backend/src/modules/inventory backend/test/ingredients-archive.e2e-spec.ts
git commit -m "feat(catalog): archivado de insumos con deleted_at"
```

---

## Task 2: Archivar y reactivar un insumo

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts`
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Test: `backend/test/ingredients-archive.e2e-spec.ts` (mismo archivo que Task 1)

**Interfaces:**
- Consumes: `ingredients.deleted_at` (Task 1).
- Produces: `POST /admin/ingredients/:id/archive` y `POST /admin/ingredients/:id/restore`, ambos `{ ok: true }`, admin-only por la clase. En el service: `archiveIngredient(id: string): Promise<void>` y `restoreIngredient(id: string): Promise<void>`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('archivar un insumo que no está en ninguna receta lo saca de los listados', ...)
it('archivar un insumo que está en la receta de un producto activo devuelve 409 y nombra los productos', ...)
it('archivar un insumo que solo está en la receta de un producto desactivado funciona', ...)
it('archivar un insumo que solo está en la receta de un producto borrado funciona', ...)
it('reactivar un insumo archivado lo devuelve a los listados', ...)
it('archivar un insumo inexistente devuelve 404', ...)
it('staff no puede archivar un insumo (403)', ...)
```

"Producto activo" es exactamente `active = true and deleted_at is null`.

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/ingredients-archive.e2e-spec.ts -t "archivar"`
Expected: FAIL — 404, la ruta no existe.

- [ ] **Step 3: Implementar el service**

`archiveIngredient` consulta los productos activos que tienen ese insumo en su receta (`product_ingredients` join `products`); si hay alguno, `ConflictException` con sus nombres en el mensaje. Si no, `update ingredients set deleted_at = now() where id = $1 and deleted_at is null`, con 404 si no actualizó ninguna fila. `restoreIngredient` pone `deleted_at = null`, con el mismo 404.

- [ ] **Step 4: Rutas en el controller**

`@Post('ingredients/:id/archive')` y `@Post('ingredients/:id/restore')`, `@HttpCode(200)`, sin override de `@Roles` (la clase ya es admin-only).

- [ ] **Step 5: Correr los tests**

Run: `cd backend && npx jest test/ingredients-archive.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog backend/test/ingredients-archive.e2e-spec.ts
git commit -m "feat(catalog): archivar y reactivar insumos"
```

---

## Task 3: Freno al reactivar un producto con insumos archivados

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`setProductAvailability`, y `updateProduct` si también puede poner `active: true`)
- Test: `backend/test/ingredients-archive.e2e-spec.ts`

**Interfaces:**
- Consumes: `archiveIngredient` (Task 2).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('reactivar un producto cuya receta tiene un insumo archivado devuelve 409 y nombra los insumos', ...)
it('desactivar ese mismo producto sigue funcionando', ...)
it('reactivarlo después de restaurar el insumo funciona', ...)
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/ingredients-archive.e2e-spec.ts -t "reactivar un producto"`
Expected: FAIL — hoy reactiva sin chequear nada.

- [ ] **Step 3: Implementar**

Antes de poner `active = true`, buscar los insumos archivados en la receta de ese producto; si hay alguno, `ConflictException` con sus nombres. Es el espejo exacto de la guarda de Task 2: sin esto, un insumo archivado volvería a consumirse sin que nadie lo decidiera.

- [ ] **Step 4: Correr los tests**

Run: `cd backend && npx jest test/ingredients-archive.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog backend/test/ingredients-archive.e2e-spec.ts
git commit -m "feat(catalog): no reactivar un producto con insumos archivados"
```

---

## Task 4: Listado admin-only del insumo completo

**Files:**
- Modify: `backend/src/modules/inventory/inventory.service.ts`
- Modify: `backend/src/modules/inventory/inventory-admin.controller.ts`
- Test: `backend/test/inventory-admin-screen.e2e-spec.ts`

**Interfaces:**
- Produces: `GET /admin/inventory/ingredients` (admin-only), y en el service:

```ts
export interface StockScreenRowDto {
  ingredientId: string;
  name: string;
  unit: string;
  stockQuantity: string;
  minStock: string;
  belowMinimum: boolean;
  costPerUnitCents: number;
  /** Precio de la última compra con precio propio. `null` si nunca hubo una. */
  lastPurchaseCostCents: number | null;
  archived: boolean;
  /** Tiene movimientos o está en alguna receta: la unidad ya no se puede cambiar. */
  unitLocked: boolean;
}
listIngredientsForStockScreen(includeArchived: boolean): Promise<StockScreenRowDto[]>
```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve costo, última compra y below-minimum de cada insumo, ordenados por nombre', ...)
it('sin includeArchived no devuelve los archivados; con includeArchived sí, marcados', ...)
it('lastPurchaseCostCents es null cuando el insumo nunca tuvo una compra', ...)
it('lastPurchaseCostCents respeta una compra cargada con precio 0', ...)
it('unitLocked es true si el insumo tiene movimientos o está en una receta, false si no', ...)
it('staff recibe 403', ...)
```

El cuarto test es el que pone a prueba que `0` se trate como precio real y no como "no vino".

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/inventory-admin-screen.e2e-spec.ts`
Expected: FAIL — 404, la ruta no existe.

- [ ] **Step 3: Implementar**

Una sola consulta con un lateral o subconsulta para la última compra (`type = 'purchase'`, `order by created_at desc, id desc limit 1`) y `exists(...)` para `unitLocked`. `belowMinimum` usa `<=`, el mismo criterio que `listStock` y `buildCrossedMinimumAlert`.

- [ ] **Step 4: Ruta en el controller**

`@Get('ingredients')` con `@Roles(UserRole.ADMIN)` a nivel de método, y el query `includeArchived` parseado como booleano con el mismo estilo manual del resto del controller (cualquier valor distinto de `'true'` es `false`).

- [ ] **Step 5: Correr los tests**

Run: `cd backend && npx jest test/inventory-admin-screen.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/inventory backend/test/inventory-admin-screen.e2e-spec.ts
git commit -m "feat(inventory): listado admin de insumos con costo y última compra"
```

---

## Task 5: Historial admin-only enriquecido

**Files:**
- Modify: `backend/src/modules/inventory/inventory.service.ts`
- Modify: `backend/src/modules/inventory/inventory-admin.controller.ts`
- Test: `backend/test/inventory-admin-screen.e2e-spec.ts`

**Interfaces:**
- Produces: `GET /admin/inventory/movements/detailed?ingredientId&limit` (admin-only), y:

```ts
export interface DetailedMovementDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  type: StockMovementType;
  quantity: string;
  reason: string | null;
  /** El entero legible de `orders.order_number`, nunca el uuid. `null` si no es un consumo. */
  orderNumber: number | null;
  /** `users.name` de quien lo cargó. `null` en los consumos automáticos. */
  createdByName: string | null;
  unitCostCents: number | null;
  createdAt: Date;
}
listMovementsDetailed(filter: { ingredientId?: string; limit?: number }): Promise<DetailedMovementDto[]>
```

`MovementDto` y `GET /admin/inventory/movements` quedan **exactamente como están**: ese endpoint alcanza a `staff` y no puede empezar a devolver precios.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve el nombre del insumo y el nombre de quien cargó el movimiento', ...)
it('un consumo trae el número de pedido legible y createdByName null', ...)
it('filtra por ingredientId y respeta el limit, más nuevo primero', ...)
it('GET /admin/inventory/movements sigue sin exponer unit_cost_cents', ...)
it('staff recibe 403 en /movements/detailed', ...)
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/inventory-admin-screen.e2e-spec.ts -t "detailed"`
Expected: FAIL — 404.

- [ ] **Step 3: Implementar**

`listMovementsDetailed` con `join ingredients`, `left join orders` (por `order_id`, trayendo `order_number`) y `left join users` (por `created_by`, trayendo `name`). Mismo `order by created_at desc, id desc` y mismo default de 50 que `listMovements`.

- [ ] **Step 4: Ruta en el controller**

`@Get('movements/detailed')` con `@Roles(UserRole.ADMIN)`, reusando `parseLimit`.

- [ ] **Step 5: Correr los tests**

Run: `cd backend && npx jest test/inventory-admin-screen.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/inventory backend/test/inventory-admin-screen.e2e-spec.ts
git commit -m "feat(inventory): historial admin con insumo, pedido y autor"
```

---

## Task 6: Capa de datos del dashboard

**Files:**
- Create: `dashboard/lib/stock/types.ts`, `dashboard/lib/stock/api.ts`, `dashboard/lib/stock/use-stock.ts`
- Test: `dashboard/lib/stock/api.test.ts`, `dashboard/lib/stock/use-stock.test.ts`

**Interfaces:**
- Consumes: los endpoints de Tasks 2-5; `apiFetch` de `lib/api/client.ts`; `parseQuantityToThousandths`/`formatThousandthsForInput` de `lib/products/quantity.ts`; `parsePriceToCents`/`formatCentsForInput` de `lib/products/price.ts`.
- Produces, en `types.ts`, los espejos **campo por campo** de los DTO del backend: `StockIngredient` copia `StockScreenRowDto` de la Task 4 (`ingredientId`, `name`, `unit`, `stockQuantity`, `minStock`, `belowMinimum`, `costPerUnitCents`, `lastPurchaseCostCents`, `archived`, `unitLocked`) y `StockMovement` copia `DetailedMovementDto` de la Task 5 (`id`, `ingredientId`, `ingredientName`, `type`, `quantity`, `reason`, `orderNumber`, `createdByName`, `unitCostCents`, `createdAt`) — sin renombrar nada en el camino. Además `MovementType = 'purchase' | 'waste' | 'adjustment'` e `IngredientFormInput` (`name`, `unit`, `minStock`, `costPerUnitCents`). En `api.ts` — `fetchMovements` pega a `/admin/inventory/movements/detailed`, nunca al compartido:

```ts
fetchStockIngredients(token: string, includeArchived: boolean): Promise<StockIngredient[]>
fetchMovements(token: string, params: { ingredientId?: string; limit?: number }): Promise<StockMovement[]>
registerMovement(token: string, input: { ingredientId: string; type: MovementType; quantity: number; reason?: string; unitCostCents?: number }): Promise<void>
createIngredient(token: string, input: IngredientFormInput): Promise<{ id: string }>
updateIngredient(token: string, id: string, input: Partial<IngredientFormInput>): Promise<void>
archiveIngredient(token: string, id: string): Promise<void>
restoreIngredient(token: string, id: string): Promise<void>
```

y en `use-stock.ts` la clave `STOCK_QUERY_KEY = ['stock-ingredients'] as const` más el hook `useStock(token, includeArchived)`.

- [ ] **Step 1: Escribir los tests que fallan**

`api.test.ts`, con MSW (`test/msw/server`), mismo estilo que `lib/products/api.test.ts`:

```ts
it('fetchStockIngredients manda el token y el query includeArchived', ...)
it('registerMovement manda type, quantity y reason en el cuerpo', ...)
it('registerMovement omite unitCostCents cuando no se pasa', ...)
it('registerMovement manda unitCostCents: 0 cuando el precio es cero', ...)
it('archiveIngredient propaga el mensaje del 409 del backend', ...)
```

`use-stock.test.ts`:

```ts
it('invalida la lista de insumos después de cargar un movimiento', ...)
it('expone el error de un movimiento fallido sin romper la lista', ...)
```

El tercer test de `api.test.ts` es el que fija que `0` no se pierda: `unitCostCents: 0` tiene que llegar al cuerpo, porque el backend trata `undefined` como "caé al costo del insumo".

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run lib/stock`
Expected: FAIL — los módulos no existen.

- [ ] **Step 3: Implementar**

`api.ts` reusa el wrapper `sendJson` del mismo estilo que `lib/products/api.ts`. `use-stock.ts` expone la lista por React Query y una mutación de movimiento que invalida `STOCK_QUERY_KEY` y el historial del insumo tocado en `onSettled`.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run lib/stock`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/stock
git commit -m "feat(dashboard): capa de datos de stock"
```

---

## Task 7: Tabla de insumos

**Files:**
- Create: `dashboard/components/stock/ingredient-table.tsx`
- Test: `dashboard/components/stock/ingredient-table.test.tsx`

**Interfaces:**
- Consumes: `StockIngredient` (Task 6).
- Produces:

```tsx
interface IngredientTableProps {
  ingredients: StockIngredient[];
  selectedId: string | null;
  onSelect(id: string): void;
}
export function IngredientTable(props: IngredientTableProps): JSX.Element
```

Filtrado y búsqueda viven **afuera** (Task 10): esta pieza pinta lo que recibe.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('marca la fila de un insumo por debajo del mínimo', ...)
it('marca distinto la fila de un insumo con existencia negativa y explica que el dato está desactualizado', ...)
it('marca el insumo cuya última compra no coincide con el costo de referencia', ...)
it('no marca diferencia de costo cuando lastPurchaseCostCents es null', ...)
it('muestra cantidades y precios con formato es-AR', ...)
it('avisa a onSelect con el id al tocar una fila', ...)
```

Un insumo con existencia negativa está además por debajo del mínimo: el test tiene que fijar que gana el estado **negativo**, que es el más grave.

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/stock/ingredient-table`
Expected: FAIL — el componente no existe.

- [ ] **Step 3: Implementar**

Tres estados visuales con tokens: normal, `--color-warning` para bajo mínimo, `--color-danger` para negativo. La marca de costo desactualizado se calcula comparando `lastPurchaseCostCents` con `costPerUnitCents`, ignorando `null`.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/stock/ingredient-table`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/stock/ingredient-table.tsx dashboard/components/stock/ingredient-table.test.tsx
git commit -m "feat(dashboard): tabla de insumos de stock"
```

---

## Task 8: Formulario de movimiento y panel del insumo

**Files:**
- Create: `dashboard/components/stock/movement-form.tsx`, `dashboard/components/stock/ingredient-panel.tsx`
- Test: `dashboard/components/stock/movement-form.test.tsx`, `dashboard/components/stock/ingredient-panel.test.tsx`

**Interfaces:**
- Consumes: `registerMovement`, `fetchMovements`, `StockIngredient`, `StockMovement` (Task 6).
- Produces:

```tsx
interface MovementFormProps {
  ingredient: StockIngredient;
  onSubmit(input: { type: MovementType; quantity: number; reason?: string; unitCostCents?: number }): void;
  isPending: boolean;
  error: string | null;
}
interface IngredientPanelProps {
  token: string;
  ingredient: StockIngredient;
  onEdit(): void;
}
```

Archivar **no** vive acá: el panel solo abre el editor con `onEdit`, y el botón de archivar/reactivar está adentro del editor (Task 10), igual que `ProductEditor` es dueño de eliminar un producto. Un solo lugar donde se archiva, un solo lugar donde se muestra el 409.

- [ ] **Step 1: Escribir los tests que fallan**

`movement-form.test.tsx`:

```tsx
it('el campo de precio solo aparece cuando el tipo es compra', ...)
it('no deja enviar una merma sin motivo', ...)
it('no deja enviar una cantidad cero', ...)
it('rechaza una cantidad con más de 3 decimales antes de enviar', ...)
it('acepta "1,5" y lo manda como 1.5', ...)
it('en merma manda la cantidad en negativo y en compra en positivo', ...)
it('muestra el mensaje de error del backend sin vaciar el formulario', ...)
```

`ingredient-panel.test.tsx`:

```tsx
it('lista el historial del insumo, lo más nuevo primero', ...)
it('un consumo muestra el número de pedido', ...)
it('deja el formulario limpio y en el mismo insumo después de cargar', ...)
```

El sexto test de `movement-form` fija el signo: el backend recibe `quantity` firmada, y una merma que llegue en positivo sumaría stock en vez de restarlo.

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/stock/movement-form components/stock/ingredient-panel`
Expected: FAIL — los componentes no existen.

- [ ] **Step 3: Implementar**

`movement-form` usa `parseQuantityToThousandths` para validar los 3 decimales y la coma decimal, y `parsePriceToCents` para el precio. El panel pide el historial con `fetchMovements({ ingredientId, limit: 50 })` por React Query.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/stock`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/stock
git commit -m "feat(dashboard): panel de insumo con carga de movimientos"
```

---

## Task 9: Aviso de costo de referencia

**Files:**
- Modify: `dashboard/components/stock/ingredient-panel.tsx`
- Test: `dashboard/components/stock/ingredient-panel.test.tsx`

**Interfaces:**
- Consumes: `updateIngredient` (Task 6), `IngredientPanelProps` (Task 8).

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('después de una compra a un precio distinto, ofrece actualizar el costo de referencia mostrando los dos números', ...)
it('no ofrece nada cuando el precio pagado coincide con el costo de referencia', ...)
it('no ofrece nada cuando la compra se cargó sin precio', ...)
it('"Actualizar" manda solo costPerUnitCents en el PATCH, nunca stockQuantity', ...)
it('"Dejar como está" cierra el aviso sin tocar el insumo', ...)
```

El cuarto test es la guarda del anti-objetivo: el `PATCH` de catálogo acepta `stockQuantity` y esta pantalla no puede mandarlo nunca.

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/stock/ingredient-panel`
Expected: FAIL — el aviso no existe.

- [ ] **Step 3: Implementar**

El aviso aparece tras una compra exitosa cuyo `unitCostCents` difiere del `costPerUnitCents` del insumo, con los dos importes y los dos botones.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/stock`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/stock
git commit -m "feat(dashboard): avisar cuando la compra no coincide con el costo de referencia"
```

---

## Task 10: Alta y edición del insumo

**Files:**
- Create: `dashboard/components/stock/ingredient-editor.tsx`
- Test: `dashboard/components/stock/ingredient-editor.test.tsx`

**Interfaces:**
- Consumes: `createIngredient`, `updateIngredient`, `registerMovement`, `archiveIngredient`, `restoreIngredient` (Task 6).
- Produces:

```tsx
interface IngredientEditorProps {
  token: string;
  /** `null` = alta. */
  ingredient: StockIngredient | null;
  onClose(): void;
}
export const INGREDIENT_UNITS = ['kg', 'g', 'l', 'ml', 'unidad'] as const;
```

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('el alta ofrece las unidades kg, g, l, ml y unidad, y no deja escribir otra', ...)
it('el alta con existencia inicial crea el insumo y después carga un ajuste con motivo "stock inicial"', ...)
it('el alta con existencia inicial vacía o cero no carga ningún movimiento', ...)
it('la edición no ofrece cambiar la existencia', ...)
it('la edición deshabilita la unidad cuando unitLocked es true y explica por qué', ...)
it('la edición deja cambiar la unidad cuando unitLocked es false', ...)
it('el PATCH de edición nunca incluye stockQuantity', ...)
it('archivar un insumo en uso muestra el mensaje del 409 con los productos', ...)
it('editar un insumo archivado muestra "Reactivar" en vez de "Archivar" y llama a restoreIngredient', ...)
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/stock/ingredient-editor`
Expected: FAIL — el componente no existe.

- [ ] **Step 3: Implementar**

Modal con el mismo patrón de `components/products/product-editor.tsx` (errores con `role="alert"` y tokens, nunca `window.alert`). La existencia inicial del alta se carga como un segundo llamado: `createIngredient` y después `registerMovement` con `type: 'adjustment'` y `reason: 'stock inicial'`.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run components/stock`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/stock
git commit -m "feat(dashboard): alta, edición y archivado de insumos"
```

---

## Task 11: La página /stock

**Files:**
- Create: `dashboard/app/(shell)/stock/page.tsx`, `dashboard/components/stock/movement-feed.tsx`
- Test: `dashboard/components/stock/movement-feed.test.tsx`, `dashboard/app/(shell)/stock/page.test.tsx`

**Interfaces:**
- Consumes: todo lo de Tasks 6-10; `useGateSession` de `components/session/session-gate`.

- [ ] **Step 1: Escribir los tests que fallan**

`movement-feed.test.tsx`:

```tsx
it('lista los movimientos de todos los insumos con su nombre, lo más nuevo primero', ...)
it('muestra el motivo de una merma y el número de pedido de un consumo', ...)
```

`page.test.tsx`:

```tsx
it('un usuario staff no ve la pantalla', ...)
it('el buscador filtra la tabla por nombre', ...)
it('el filtro de bajo mínimo deja solo los que están por debajo', ...)
it('el filtro de archivados los muestra y permite reactivar', ...)
it('elegir una fila abre el panel de ese insumo', ...)
it('la pestaña de movimientos muestra el historial global', ...)
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/stock/movement-feed app/\(shell\)/stock`
Expected: FAIL — la página no existe.

- [ ] **Step 3: Implementar**

Página cliente con el contenedor `theme-ops-light`, dos pestañas (Insumos / Movimientos), buscador y filtros en estado local, y el mismo patrón de `enabled: isAdmin` que usa `/productos` para no disparar requests que el backend va a rechazar.

- [ ] **Step 4: Correr los tests**

Run: `cd dashboard && npx vitest run`
Expected: PASS, toda la suite del dashboard

- [ ] **Step 5: Correr la suite completa del backend**

Run: `cd backend && npx jest --maxWorkers=2`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add dashboard/app dashboard/components/stock
git commit -m "feat(dashboard): pantalla de stock"
```
