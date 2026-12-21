# Pantalla de Productos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir `/productos` en el dashboard: grilla de tarjetas por categoría con interruptor de disponibilidad de un toque, y editor en modal con precios por tamaño y foto.

**Architecture:** Tres `GET` de lectura nuevos en el módulo `catalog` del backend más un campo en la lista de productos, y encima una pantalla de dashboard con la estructura que ya usa `/pedidos`: un módulo `lib/products/` (tipos, cliente de API, lógica pura de precios, hooks de React Query) y componentes presentacionales en `components/products/`. Ningún endpoint de escritura se modifica: el alta, la edición, la foto y la disponibilidad usan los que ya existen.

**Tech Stack:** NestJS 11 + Fastify + TypeORM (SQL crudo) + PostgreSQL en `backend/`; Next.js 16.5 + React 19.3 + Tailwind v4 + TanStack Query v5 + Vitest + RTL + MSW en `dashboard/`.

**Spec:** `docs/superpowers/specs/2026-12-21-dashboard-productos-design.md`

## Global Constraints

- Plata **siempre en centavos enteros**, nunca float; columnas `_cents`.
- Backend: **SQL parametrizado crudo** (`dataSource.query` / `manager.query`), nunca repositorios de TypeORM.
- Backend: borrado **lógico** (`deleted_at`), nunca `DELETE` físico.
- Backend: los tests sólo corren si el archivo termina en `*.e2e-spec.ts`; la suite completa necesita `--maxWorkers=2`.
- **Ningún endpoint de escritura se modifica.** Sólo se agregan lecturas y un campo a una lectura existente.
- `PATCH /admin/products/:id/availability` es el único endpoint de catálogo que `staff` puede tocar; todo el resto es `@Roles(UserRole.ADMIN)`.
- Dashboard: la pantalla lleva `.theme-ops-light` **más** `bg-[color:var(--color-bg)]` explícito en su contenedor raíz (el `<main>` del shell no trae fondo propio).
- Dashboard: el modal sigue el patrón de `components/orders/order-detail.tsx` — `fixed inset-0 z-50 flex items-center justify-center`, telón `bg-[color:var(--surface-scrim)]`, panel `SURFACE_RAISED`.
- Dashboard: los botones consumen los tokens ya definidos; nada de colores crudos.
- Todo el trabajo ocurre en el worktree, que contiene `backend/` y `dashboard/`.

## Review Focus

1. **Producto sin ningún tamaño activo** (`fromPriceCents === null`, `activeSizeCount === 0`): la tarjeta dice `Sin precio`, no `desde $NaN` ni se rompe. → Task 6.
2. **Precio con centavos no redondos** (`450050`): se muestra `4.500,50` en el campo, se edita y se guarda sin perderlos. → Task 4 y Task 8.
3. **Dos interruptores distintos tocados antes de que el primero resuelva**: cada producto mantiene su propio estado en vuelo y ninguno pisa al otro. → Task 5.
4. **La imagen falla después de que el producto se creó bien**: el producto queda creado, se avisa que la foto no subió, y nunca se borra el producto. → Task 9.
5. **`staff` entrando a `/productos`**: ve la grilla y puede tocar interruptores, no ve "Nuevo producto", no puede abrir el editor, y **no se dispara ninguna llamada a `/admin/categories` ni `/admin/sizes`** (le darían 403). → Task 10.

---

## Task 1: `activeSizeCount` en la lista de productos

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`AdminProductListItem` ~línea 161, `listProductsForAdmin` ~línea 355)
- Test: `backend/test/catalog-admin-list.e2e-spec.ts`

**Interfaces:**
- Produces: `AdminProductListItem` suma `activeSizeCount: number`.

- [ ] **Step 1: Escribir el test que falla**

En el `describe` existente, usando los helpers `seedProduct`/`seedCategory` que ya están en el archivo:

```ts
it('devuelve activeSizeCount con la cantidad de tamaños activos con precio', async () => {
  // producto con 3 tamaños, uno inactivo -> activeSizeCount === 2
  // producto con 1 tamaño activo        -> activeSizeCount === 1
  // producto sin ningún tamaño          -> activeSizeCount === 0 y fromPriceCents === null
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npx jest test/catalog-admin-list.e2e-spec.ts -t activeSizeCount`
Expected: FAIL — `activeSizeCount` es `undefined`.

- [ ] **Step 3: Agregar `count(*) as active_size_count` a la subconsulta `prices` de `listProductsForAdmin` y mapearlo**

La subconsulta ya agrupa `product_sizes where active = true group by product_id`: el contador sale del mismo `group by`, sin consulta extra. Un producto sin filas en la subconsulta (`left join` sin match) da `0`, no `null`.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `cd backend && npx jest test/catalog-admin-list.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog/catalog.service.ts backend/test/catalog-admin-list.e2e-spec.ts
git commit -m "feat(catalog): activeSizeCount en GET /admin/products"
```

---

## Task 2: `GET /admin/products/:id`

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts`
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Test: `backend/test/catalog-admin-read.e2e-spec.ts` (nuevo; copiar el andamiaje de `catalog-admin-list.e2e-spec.ts`)

**Interfaces:**
- Produces:
  ```ts
  export interface AdminProductSizeDto {
    sizeId: string; sizeName: string; basePriceCents: number; active: boolean;
  }
  export interface AdminProductDetailDto extends AdminProductDto {
    sizes: AdminProductSizeDto[];
  }
  // CatalogService
  getProductForAdmin(id: string): Promise<AdminProductDetailDto>
  ```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve el producto con todos sus tamaños, ordenados por sort_order', async () => { /* … */ });
it('incluye los tamaños con active = false', async () => { /* el caso que el endpoint público esconde */ });
it('404 si el producto no existe', async () => { /* … */ });
it('403 para staff', async () => { /* es admin-only, a diferencia de la lista */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/catalog-admin-read.e2e-spec.ts`
Expected: FAIL — 404 de ruta inexistente.

- [ ] **Step 3: Implementar `getProductForAdmin` en `CatalogService`**

Reusa `findProductRow(id)` (ya existe, ~línea 745) y tira `NotFoundException` si no hay fila. Los tamaños salen de un `select` sobre `product_sizes ps join sizes s` filtrando **sólo** por `ps.product_id`, sin tocar `ps.active`, ordenado por `s.sort_order`.

- [ ] **Step 4: Agregar `@Get('products/:id')` al controller**

Sin override de `@Roles`: hereda el `@Roles(UserRole.ADMIN)` de la clase. Devuelve `Promise<AdminProductDetailDto>`.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest test/catalog-admin-read.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog backend/test/catalog-admin-read.e2e-spec.ts
git commit -m "feat(catalog): GET /admin/products/:id con sus tamaños"
```

---

## Task 3: `GET /admin/categories` y `GET /admin/sizes`

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts`
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Test: `backend/test/catalog-admin-read.e2e-spec.ts`

**Interfaces:**
- Consumes: `AdminSizeDto` (ya existe, `{ id, name, sortOrder }`).
- Produces:
  ```ts
  export interface AdminCategoryDto { id: string; name: string; sortOrder: number; active: boolean; }
  listCategoriesForAdmin(): Promise<AdminCategoryDto[]>
  listSizesForAdmin(): Promise<AdminSizeDto[]>
  ```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('lista todas las categorías, incluidas las inactivas, por sort_order', async () => { /* … */ });
it('lista todos los tamaños por sort_order', async () => { /* … */ });
it('403 para staff en ambos', async () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd backend && npx jest test/catalog-admin-read.e2e-spec.ts`
Expected: FAIL

- [ ] **Step 3: Implementar los dos métodos y sus rutas `@Get('categories')` / `@Get('sizes')`**

Dos `select` directos, sin filtro de `active`, ordenados por `sort_order asc, name asc`. Admin-only por herencia de la clase.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest test/catalog-admin-read.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Correr la suite de catálogo completa**

Run: `cd backend && npx jest --maxWorkers=2 -t catalog`
Expected: PASS, sin regresiones.

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog backend/test/catalog-admin-read.e2e-spec.ts
git commit -m "feat(catalog): GET /admin/categories y GET /admin/sizes"
```

---

## Task 4: Tipos, cliente de API y parseo de precios del dashboard

**Files:**
- Create: `dashboard/lib/products/types.ts`
- Create: `dashboard/lib/products/api.ts`
- Create: `dashboard/lib/products/price.ts`
- Test: `dashboard/lib/products/price.test.ts`, `dashboard/lib/products/api.test.ts`

**Interfaces:**
- Consumes: `apiFetch` de `lib/api/client.ts`; las rutas de las Tasks 1-3.
- Produces:
  ```ts
  // types.ts — espejo de los DTO del backend
  interface ProductListItem { id, categoryId, categoryName, name, imageThumbUrl: string|null,
                              active: boolean, deletedAt: string|null,
                              fromPriceCents: number|null, activeSizeCount: number }
  interface ProductSize { sizeId: string; sizeName: string; basePriceCents: number; active: boolean }
  interface ProductDetail { id, categoryId, name, description: string|null, imageUrl: string|null,
                            imageThumbUrl: string|null, allowsHalves: boolean, active: boolean,
                            deletedAt: string|null, sizes: ProductSize[] }
  interface CategoryOption { id: string; name: string; sortOrder: number; active: boolean }
  interface SizeOption { id: string; name: string; sortOrder: number }
  interface ProductFormInput { categoryId: string; name: string; description: string|null;
                               allowsHalves: boolean; active: boolean;
                               sizes: Array<{ sizeId: string; basePriceCents: number; active: boolean }> }

  // api.ts
  fetchProducts(token: string): Promise<ProductListItem[]>
  fetchProduct(token: string, id: string): Promise<ProductDetail>
  fetchCategories(token: string): Promise<CategoryOption[]>
  fetchSizes(token: string): Promise<SizeOption[]>
  setProductAvailability(token: string, id: string, active: boolean): Promise<void>
  createProduct(token: string, input: ProductFormInput): Promise<{ id: string }>
  updateProduct(token: string, id: string, input: Partial<ProductFormInput>): Promise<void>
  uploadProductImage(token: string, id: string, file: File): Promise<void>
  deleteProduct(token: string, id: string): Promise<void>

  // price.ts — puro, sin React
  parsePriceToCents(input: string): number | null   // null = inválido
  formatCentsForInput(cents: number): string        // sin el "$"
  ```

- [ ] **Step 1: Escribir los tests de `price.ts`**

```ts
// parsePriceToCents
'4500'      -> 450000
'4.500'     -> 450000      // separador de miles
'4500,50'   -> 450050      // coma decimal, dos decimales
'4.500,5'   -> 450050      // un solo decimal
'0'         -> null        // tiene que ser mayor a cero
''          -> null
'abc'       -> null
'-100'      -> null
'4500,555'  -> null        // más de dos decimales no se redondea en silencio

// formatCentsForInput
450000 -> '4.500'
450050 -> '4.500,50'
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run lib/products/price.test.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Implementar `price.ts`**

Sin aritmética de punto flotante: separar la parte entera de los decimales como strings y componer los centavos con enteros, igual que hace `lib/format/money.ts` al revés.

- [ ] **Step 4: Escribir `types.ts` y `api.ts`, y los tests de `api.ts` con MSW**

Siguiendo el estilo de `lib/orders/api.ts` y `lib/orders/api.test.ts`. El test que importa:

```ts
it('uploadProductImage manda FormData sin Content-Type propio', async () => {
  // el browser tiene que poner el boundary; si el cliente fija Content-Type, se rompe
});
```

- [ ] **Step 5: Correr todos los tests del módulo**

Run: `cd dashboard && npx vitest run lib/products`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib/products
git commit -m "feat(dashboard): tipos, cliente de API y parseo de precios de productos"
```

---

## Task 5: Hook de lista con interruptor optimista

**Files:**
- Create: `dashboard/lib/products/use-products.ts`
- Test: `dashboard/lib/products/use-products.test.tsx`

**Interfaces:**
- Consumes: `fetchProducts`, `setProductAvailability` (Task 4).
- Produces:
  ```ts
  export const PRODUCTS_QUERY_KEY = ['products'] as const;
  interface UseProductsResult {
    products: ProductListItem[];
    isLoading: boolean;
    error: Error | null;
    /** ids con un cambio de disponibilidad en vuelo */
    pendingIds: ReadonlySet<string>;
    /** id -> mensaje, del último fallo de ese producto */
    toggleErrors: ReadonlyMap<string, string>;
    toggleAvailability(id: string, active: boolean): void;
  }
  useProducts(token: string): UseProductsResult
  ```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('cambia el estado del producto en el acto, antes de que responda el servidor', async () => { /* … */ });
it('revierte y expone el error si la llamada falla', async () => { /* … */ });
it('dos productos distintos en vuelo a la vez no se pisan', async () => {
  // Review Focus 3: tocar A, y antes de que A resuelva tocar B.
  // Los dos quedan en pendingIds; que A falle no revierte a B.
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run lib/products/use-products.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implementar `useProducts`**

`useQuery` sobre `PRODUCTS_QUERY_KEY` más una mutación por producto. El estado en vuelo y los errores van **por `id`** (un `Set`/`Map`, no un booleano único): el bug que esto evita es el mismo que `use-order-drag.ts` documenta en `PendingMoveMap`. El optimismo se hace con `queryClient.setQueryData` sobre la lista y se revierte al snapshot previo ante error.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run lib/products/use-products.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/products/use-products.ts dashboard/lib/products/use-products.test.tsx
git commit -m "feat(dashboard): hook de productos con disponibilidad optimista"
```

---

## Task 6: Tarjeta de producto

**Files:**
- Create: `dashboard/components/products/product-card.tsx`
- Test: `dashboard/components/products/product-card.test.tsx`

**Interfaces:**
- Consumes: `ProductListItem` (Task 4), `formatMoneyFromCents` de `lib/format/money.ts`.
- Produces:
  ```ts
  interface ProductCardProps {
    product: ProductListItem;
    pending: boolean;
    /** mensaje del último fallo de disponibilidad de ESTE producto, o null */
    error: string | null;
    canEdit: boolean;
    onToggle(active: boolean): void;
    onOpen(): void;
  }
  export function ProductCard(props: ProductCardProps): JSX.Element
  ```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra "desde $4.500" con más de un tamaño activo', () => { /* activeSizeCount: 3 */ });
it('muestra "$1.500" sin "desde" con un solo tamaño', () => { /* activeSizeCount: 1 */ });
it('muestra "Sin precio" cuando fromPriceCents es null', () => {
  // Review Focus 1: activeSizeCount 0, fromPriceCents null — nunca "NaN"
});
it('muestra la inicial del producto cuando no hay imageThumbUrl', () => { /* … */ });
it('se ve atenuada y dice "Agotado" cuando active es false', () => { /* … */ });
it('el interruptor queda deshabilitado mientras pending es true', () => { /* … */ });
it('tocar el interruptor llama a onToggle y NO a onOpen', () => { /* … */ });
it('no deja abrir el editor cuando canEdit es false', () => { /* … */ });
it('muestra el mensaje de error de disponibilidad en la tarjeta', () => {
  // es donde el usuario miró último; el error viaja por producto, no global
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/products/product-card.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implementar `ProductCard`**

Tarjeta `SURFACE_RAISED` con el radio y la sombra del tema. El interruptor es un `<button role="switch" aria-checked>` con `aria-label` que nombra el producto, y frena la propagación para no abrir el editor.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run components/products/product-card.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/products/product-card.tsx dashboard/components/products/product-card.test.tsx
git commit -m "feat(dashboard): tarjeta de producto"
```

---

## Task 7: Grilla con buscador y filtros por categoría

**Files:**
- Create: `dashboard/components/products/product-grid.tsx`
- Test: `dashboard/components/products/product-grid.test.tsx`

**Interfaces:**
- Consumes: `ProductCard` (Task 6), `ProductListItem` (Task 4).
- Produces:
  ```ts
  interface ProductGridProps {
    products: ProductListItem[];
    pendingIds: ReadonlySet<string>;
    toggleErrors: ReadonlyMap<string, string>;
    canEdit: boolean;
    onToggle(id: string, active: boolean): void;
    onOpen(id: string): void;
  }
  export function ProductGrid(props: ProductGridProps): JSX.Element
  ```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('agrupa los productos en una sección por categoría', () => { /* … */ });
it('arma los chips de categoría a partir de los productos, no de un endpoint', () => {
  // una categoría sin productos no genera chip ni sección vacía
});
it('el buscador filtra por nombre sin distinguir mayúsculas ni acentos', () => { /* … */ });
it('el chip de categoría filtra, y "Todas" vuelve a mostrar todo', () => { /* … */ });
it('muestra un estado vacío cuando la búsqueda no encuentra nada', () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/products/product-grid.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implementar `ProductGrid`**

Las categorías salen de `categoryId`/`categoryName` de los propios productos, deduplicadas, en el orden en que llegan (el backend ya ordena por `sort_order` de categoría). El buscador y el chip activo son estado local del componente.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run components/products/product-grid.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/products/product-grid.tsx dashboard/components/products/product-grid.test.tsx
git commit -m "feat(dashboard): grilla de productos con buscador y filtros"
```

---

## Task 8: Editor — formulario, precios y validación

**Files:**
- Create: `dashboard/components/products/product-editor.tsx`
- Test: `dashboard/components/products/product-editor.test.tsx`

**Interfaces:**
- Consumes: `fetchProduct`, `createProduct`, `updateProduct`, `deleteProduct`, `parsePriceToCents`, `formatCentsForInput` (Task 4); `PRODUCTS_QUERY_KEY` (Task 5).
- Produces:
  ```ts
  interface ProductEditorProps {
    token: string;
    /** null = alta */
    productId: string | null;
    categories: CategoryOption[];
    sizes: SizeOption[];
    onClose(): void;
  }
  export function ProductEditor(props: ProductEditorProps): JSX.Element
  ```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('carga el producto y muestra un renglón por tamaño con su precio', async () => { /* … */ });
it('muestra 4.500,50 para un precio de 450050 centavos y lo guarda igual', async () => {
  // Review Focus 2
});
it('no deja guardar con el nombre vacío', async () => { /* … */ });
it('marca el renglón del precio inválido y no guarda', async () => { /* … */ });
it('exige al menos un tamaño con precio válido', async () => { /* … */ });
it('deja guardar con todos los tamaños despausados', async () => {
  // producto pausado por tamaño: legítimo, la grilla lo mostrará "Sin precio"
});
it('el selector ofrece la categoría inactiva actual del producto', async () => { /* … */ });
it('"+ agregar tamaño" sólo ofrece los tamaños que al producto le faltan', async () => { /* … */ });
it('guarda "Disponible para la venta" con PATCH /admin/products/:id, no con el de availability', async () => { /* … */ });
it('eliminar pide confirmación antes de llamar al backend', async () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/products/product-editor.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implementar `ProductEditor` sin la parte de foto**

Los campos, en este orden: **nombre** (requerido), **categoría** (selector), **descripción** (opcional), **precios por tamaño** (un renglón por tamaño del producto, con precio editable y una casilla "a la venta" que escribe el `active` de ese tamaño, más "+ agregar tamaño"), casilla **"Permite mitad y mitad"** (`allowsHalves`) y casilla **"Disponible para la venta"** (`active`). En el pie: **Eliminar** a la izquierda, **Cancelar** y **Guardar** a la derecha.

Modal con el patrón de `order-detail.tsx`. En modo edición carga con `useQuery` sobre `['product', productId]`; en modo alta arranca vacío. Al guardar invalida `PRODUCTS_QUERY_KEY`. El campo de precio guarda el texto crudo y se valida con `parsePriceToCents` al escribir y al guardar.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run components/products/product-editor.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/products/product-editor.tsx dashboard/components/products/product-editor.test.tsx
git commit -m "feat(dashboard): editor de producto con precios por tamaño"
```

---

## Task 9: Editor — foto y guardado en dos pasos

**Files:**
- Modify: `dashboard/components/products/product-editor.tsx`
- Test: `dashboard/components/products/product-editor.test.tsx`

**Interfaces:**
- Consumes: `uploadProductImage` (Task 4), el `ProductEditor` de la Task 8.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('no sube la foto al elegirla: sólo muestra la vista previa', async () => { /* … */ });
it('cancelar después de elegir una foto no sube nada', async () => {
  // Review Focus 4 (la mitad barata): el endpoint de imagen no es reversible
});
it('al crear, primero crea el producto y después sube la imagen', async () => { /* … */ });
it('si la creación falla, no sube ninguna imagen y el modal queda abierto', async () => { /* … */ });
it('si la imagen falla tras crear, el producto queda creado y se avisa', async () => {
  // Review Focus 4: nunca se borra el producto recién creado
});
it('"Quitar" manda PATCH con imageUrl e imageThumbUrl en null', async () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/products/product-editor.test.tsx`
Expected: FAIL

- [ ] **Step 3: Agregar la zona de foto y la secuencia de guardado**

El `File` elegido vive en estado del componente y la vista previa sale de `URL.createObjectURL` (revocada al desmontar). Guardar es siempre: primero los datos (`POST` o `PATCH`), después la imagen si hay una nueva. Un fallo de imagen tras un alta exitosa cierra el modal, invalida la lista y avisa.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run components/products/product-editor.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/products/product-editor.tsx dashboard/components/products/product-editor.test.tsx
git commit -m "feat(dashboard): foto del producto con guardado en dos pasos"
```

---

## Task 10: La página `/productos` y los permisos

**Files:**
- Create: `dashboard/app/(shell)/productos/page.tsx`
- Test: `dashboard/app/(shell)/productos/page.test.tsx`

**Interfaces:**
- Consumes: `useProducts` (Task 5), `ProductGrid` (Task 7), `ProductEditor` (Tasks 8-9), `fetchCategories`/`fetchSizes` (Task 4), `useGateSession` de `components/session/session-gate.tsx`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('muestra la grilla con los productos del backend', async () => { /* … */ });
it('admin ve "Nuevo producto" y puede abrir el editor', async () => { /* … */ });
it('staff no ve "Nuevo producto" ni puede abrir el editor', async () => { /* Review Focus 5 */ });
it('staff no dispara ninguna llamada a /admin/categories ni /admin/sizes', async () => {
  // Review Focus 5: le darían 403
});
it('staff puede tocar el interruptor de disponibilidad', async () => { /* … */ });
it('muestra el error cuando la carga de la lista falla', async () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run "app/(shell)/productos"`
Expected: FAIL

- [ ] **Step 3: Implementar la página**

Contenedor raíz con `theme-ops-light … bg-[color:var(--color-bg)]`, igual que `/pedidos`. El rol sale de `useGateSession()`. Las queries de categorías y tamaños van con `enabled: role === 'admin'`, que es lo que impide el 403 del Review Focus 5. El editor se monta sólo cuando hay un `productId` seleccionado o se apretó "Nuevo producto".

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd dashboard && npx vitest run "app/(shell)/productos"`
Expected: PASS

- [ ] **Step 5: Correr la suite completa del dashboard y el type-check**

Run: `cd dashboard && npx vitest run && npx tsc --noEmit -p .`
Expected: PASS (`app/layout.tsx: Cannot find name 'LayoutProps'` es un error preexistente ajeno a esta tarea).

- [ ] **Step 6: Commit**

```bash
git add "dashboard/app/(shell)/productos"
git commit -m "feat(dashboard): pantalla /productos"
```
