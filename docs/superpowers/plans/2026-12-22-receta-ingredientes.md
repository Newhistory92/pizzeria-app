# Receta de producto (ingredientes por tamaño + visibilidad al cliente) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el admin pueda cargar la receta de un producto (ingrediente × cantidad por tamaño) desde el editor del dashboard, y decidir por ingrediente cuál se le muestra al cliente.

**Architecture:** El modelo de datos (`product_ingredients`) y el descuento de stock por venta ya existen y no se tocan. Se agrega una columna `visible_to_customer`, los endpoints admin para leer/escribir la receta dentro del `PATCH /admin/products/:id` que ya existe, y una sección nueva en el modal del editor. El endpoint público pasa a filtrar por visibilidad y a devolver un ingrediente por entrada.

**Tech Stack:** NestJS 11 + Fastify + TypeORM (sólo para migraciones y entidades; las queries son SQL crudo) + PostgreSQL. Dashboard: Next.js 16, React 19, Tailwind v4, TanStack Query v5, Vitest + RTL + MSW.

**Spec:** `docs/superpowers/specs/2026-12-22-receta-ingredientes-design.md`

## Global Constraints

- SQL crudo parametrizado vía `dataSource.query` / `manager.query`; **nunca** repositorios TypeORM. TypeORM se usa sólo para migraciones y entidades.
- Las cantidades viajan por la API como **entero en milésimas** (`quantityThousandths`), igual que la plata viaja en centavos. Sin floats en el JSON.
- En la base, `product_ingredients.quantity` es `numeric(10,3)` y se sigue guardando así.
- Separador decimal en la UI: **coma**; el punto es separador de miles (es-AR), igual que `lib/products/price.ts`. `"0.200"` se rechaza.
- Tailwind v4 sólo con valores arbitrarios de tokens CSS (`text-[color:var(--color-text-primary)]`), nunca hex crudo.
- Todo texto de UI en español rioplatense, igual que el resto del editor.
- Tests de backend sólo en archivos `*.e2e-spec.ts`. Suite completa: `npx jest --maxWorkers=2`. Un archivo: `npx jest --maxWorkers=2 <patrón-de-archivo>` (el flag `-t` filtra por nombre de test, no por archivo).
- Cada spec e2e siembra sus propias filas con sufijo aleatorio y las limpia al final: los workers de Jest comparten una sola base.

## Review Focus

- **Desactivar un tamaño y guardar la receta** → la receta de ese tamaño sobrevive; al reactivarlo sigue descontando lo que descontaba (Task 4).
- **Producto con filas legacy `size_id = null`** → el editor las ve expandidas por tamaño, y guardar no produce doble descuento ni borra la fila genérica (Tasks 3 y 4).
- **Fila con `removable = true` ya cargada** → sigue en `true` después de guardar la receta desde el editor (Task 4).
- **Cantidad tipeada con punto** (`"0.200"`, `"1.5"`) → se rechaza como inválida; nunca se interpreta como 200 ni como 1,5 (Task 6).
- **Ingrediente marcado como no visible** → desaparece de `GET /products/:id`; uno visible aparece **una sola vez** aunque tenga una fila por tamaño (Task 5).

---

## File Structure

**Backend**
- Create: `backend/src/database/migrations/1797100000000-product-ingredients-visibility.ts` — la columna nueva.
- Modify: `backend/src/modules/catalog/entities/product-ingredient.entity.ts` — propiedad `visibleToCustomer`.
- Modify: `backend/src/modules/catalog/catalog.service.ts` — DTOs, `listIngredientsForAdmin`, lectura de receta en `getProductForAdmin`, escritura en `updateProduct`, filtro + colapso en `loadIngredients`.
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts` — `GET /admin/ingredients`.
- Create: `backend/test/catalog-admin-recipe.e2e-spec.ts` — lectura y escritura de la receta.
- Modify: `backend/test/migrations-catalog.e2e-spec.ts` — la columna nueva.
- Create: `backend/test/catalog-public-ingredients.e2e-spec.ts` — filtro de visibilidad y colapso.

**Dashboard**
- Create: `dashboard/lib/products/quantity.ts` + `quantity.test.ts` — parser/formateador de cantidad.
- Modify: `dashboard/lib/products/types.ts` — tipos nuevos.
- Modify: `dashboard/lib/products/api.ts` — `fetchIngredients`.
- Create: `dashboard/components/products/product-ingredients-section.tsx` + `.test.tsx` — la grilla. Va en su propio archivo porque `product-editor.tsx` ya tiene ~730 líneas.
- Modify: `dashboard/components/products/product-editor.tsx` — estado, validación y payload.
- Modify: `dashboard/app/(shell)/productos/page.tsx` + `page.test.tsx` — fetch admin-only de insumos.

---

### Task 1: Columna `visible_to_customer`

**Files:**
- Create: `backend/src/database/migrations/1797100000000-product-ingredients-visibility.ts`
- Modify: `backend/src/modules/catalog/entities/product-ingredient.entity.ts`
- Test: `backend/test/migrations-catalog.e2e-spec.ts`

**Interfaces:**
- Produces: columna `product_ingredients.visible_to_customer boolean not null default true`; propiedad `ProductIngredient.visibleToCustomer: boolean`.

- [ ] **Step 1: Escribir el test que falla** en `backend/test/migrations-catalog.e2e-spec.ts`, junto a los demás `it` del archivo:

```ts
it('product_ingredients tiene visible_to_customer, no nulo y por default true', async () => {
  const info = await columnInfo('product_ingredients', 'visible_to_customer');
  expect(info.is_nullable).toBe('NO');
  expect(info.data_type).toBe('boolean');
  const [row] = await dataSource.query(
    `select column_default from information_schema.columns
     where table_schema='public' and table_name='product_ingredients'
       and column_name='visible_to_customer'`,
  );
  expect(row.column_default).toBe('true');
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx jest --maxWorkers=2 migrations-catalog`
Expected: FAIL — `columnInfo` devuelve `undefined` porque la columna no existe.

- [ ] **Step 3: Escribir la migración** `ProductIngredientsVisibility1797100000000` en el archivo nuevo, siguiendo el formato de `1796608000000-finance-report-columns.ts`. `up`: `ALTER TABLE "product_ingredients" ADD "visible_to_customer" boolean NOT NULL DEFAULT true`. `down`: el `DROP COLUMN`.

- [ ] **Step 4: Agregar la propiedad a la entidad** `ProductIngredient`:

```ts
@Column({ name: 'visible_to_customer', type: 'boolean', default: true })
visibleToCustomer: boolean;
```

- [ ] **Step 5: Correr la migración y el test**

Run: `npm run migration:run && npx jest --maxWorkers=2 migrations-catalog`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/database/migrations backend/src/modules/catalog/entities/product-ingredient.entity.ts backend/test/migrations-catalog.e2e-spec.ts
git commit -m "feat(catalog): columna visible_to_customer en product_ingredients"
```

---

### Task 2: `GET /admin/ingredients`

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts`
- Modify: `backend/src/modules/catalog/catalog-admin.controller.ts`
- Test: `backend/test/catalog-admin-recipe.e2e-spec.ts` (archivo nuevo; las demás pruebas de receta se le suman en Tasks 3 y 4)

**Interfaces:**
- Produces: `CatalogService.listIngredientsForAdmin(): Promise<AdminIngredientOptionDto[]>` con `interface AdminIngredientOptionDto { id: string; name: string; unit: string }`, ordenado por `name asc`. Ruta `GET /admin/ingredients`, admin-only (sin `@Roles`, igual que `GET /admin/categories`).

- [ ] **Step 1: Escribir los tests que fallan.** Armar el archivo nuevo copiando el harness de `backend/test/catalog-admin-read.e2e-spec.ts` (tokens admin/staff, `seedStaffEmail`, sufijos aleatorios, limpieza en `afterAll`). Tests:

```ts
it('devuelve los insumos con id, nombre y unidad, ordenados por nombre', async () => {
  const response = await request(server).get('/admin/ingredients').set(auth(adminToken));
  expect(response.status).toBe(200);
  const seeded = response.body.filter((row: any) => seededIngredientIds.includes(row.id));
  expect(seeded).toEqual([
    { id: expect.any(String), name: `Aceite ${suffix}`, unit: 'l' },
    { id: expect.any(String), name: `Muzzarella ${suffix}`, unit: 'kg' },
  ]);
});

it('staff no puede leerlo', async () => {
  const response = await request(server).get('/admin/ingredients').set(auth(staffToken));
  expect(response.status).toBe(403);
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx jest --maxWorkers=2 catalog-admin-recipe`
Expected: FAIL con 404 — la ruta no existe.

- [ ] **Step 3: Implementar `listIngredientsForAdmin()`** en `catalog.service.ts`, al lado de `listCategoriesForAdmin`/`listSizesForAdmin` y siguiendo su forma.

- [ ] **Step 4: Agregar `@Get('ingredients')`** en `catalog-admin.controller.ts`, en la sección de lectura para los selectores del editor (donde ya viven `categories` y `sizes`).

- [ ] **Step 5: Correr los tests**

Run: `npx jest --maxWorkers=2 catalog-admin-recipe`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/catalog backend/test/catalog-admin-recipe.e2e-spec.ts
git commit -m "feat(catalog): GET /admin/ingredients para el selector de insumos"
```

---

### Task 3: Leer la receta en `GET /admin/products/:id`

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`getProductForAdmin`, ~línea 439)
- Test: `backend/test/catalog-admin-recipe.e2e-spec.ts`

**Interfaces:**
- Consumes: la columna de Task 1.
- Produces: `AdminProductDetailDto.ingredients: AdminProductIngredientDto[]`, con

```ts
interface AdminProductIngredientQuantityDto { sizeId: string; quantityThousandths: number }
interface AdminProductIngredientDto {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  visibleToCustomer: boolean;
  quantities: AdminProductIngredientQuantityDto[];
}
```

Una entrada por ingrediente, ordenada por `ingredientName asc`. `quantities` trae una entrada por **tamaño activo** del producto: si hay fila puntual para ese tamaño se usa esa, si no y existe una fila con `size_id = null` se usa la genérica expandida, y si no hay ninguna de las dos el tamaño se omite de `quantities`. `visibleToCustomer` sale de cualquiera de las filas del ingrediente (la UI las mantiene iguales; ante filas legacy que discrepen, gana `true` sólo si lo es en todas).

- [ ] **Step 1: Escribir los tests que fallan** en `catalog-admin-recipe.e2e-spec.ts`:

```ts
it('devuelve la receta con una cantidad por tamaño activo', async () => {
  // producto con tamaños Chica/Grande activos; muzzarella 0.200 en Chica y 0.400 en Grande
  const response = await request(server).get(`/admin/products/${productId}`).set(auth(adminToken));
  expect(response.status).toBe(200);
  expect(response.body.ingredients).toEqual([
    {
      ingredientId: muzzarellaId,
      ingredientName: `Muzzarella ${suffix}`,
      unit: 'kg',
      visibleToCustomer: true,
      quantities: [
        { sizeId: chicaId, quantityThousandths: 200 },
        { sizeId: grandeId, quantityThousandths: 400 },
      ],
    },
  ]);
});

it('expande una fila con size_id null a todos los tamaños activos', async () => {
  // masa 0.100 cargada con size_id = null
  const response = await request(server).get(`/admin/products/${productId}`).set(auth(adminToken));
  const masa = response.body.ingredients.find((i: any) => i.ingredientId === masaId);
  expect(masa.quantities).toEqual([
    { sizeId: chicaId, quantityThousandths: 100 },
    { sizeId: grandeId, quantityThousandths: 100 },
  ]);
});

it('la fila puntual del tamaño le gana a la genérica', async () => {
  // masa: fila null = 0.100, fila Grande = 0.150
  const response = await request(server).get(`/admin/products/${productId}`).set(auth(adminToken));
  const masa = response.body.ingredients.find((i: any) => i.ingredientId === masaId);
  expect(masa.quantities).toEqual([
    { sizeId: chicaId, quantityThousandths: 100 },
    { sizeId: grandeId, quantityThousandths: 150 },
  ]);
});

it('un producto sin receta devuelve ingredients vacío', async () => {
  const response = await request(server).get(`/admin/products/${sinRecetaId}`).set(auth(adminToken));
  expect(response.body.ingredients).toEqual([]);
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx jest --maxWorkers=2 catalog-admin-recipe`
Expected: FAIL — `response.body.ingredients` es `undefined`.

- [ ] **Step 3: Implementar la lectura** en `getProductForAdmin`: una query que una `product_ingredients` con `ingredients`, y el armado del DTO en TypeScript. La resolución genérica-vs-puntual es la misma que ya hace `recipeFor` en `inventory.service.ts` (primero las `size_id is null`, después pisando con las puntuales) — mirarla antes de escribirla.

- [ ] **Step 4: Correr los tests**

Run: `npx jest --maxWorkers=2 catalog-admin-recipe`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog/catalog.service.ts backend/test/catalog-admin-recipe.e2e-spec.ts
git commit -m "feat(catalog): la receta viaja en GET /admin/products/:id"
```

---

### Task 4: Escribir la receta en `PATCH /admin/products/:id`

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`UpdateProductInput` ~línea 126, `updateProduct` ~línea 910)
- Test: `backend/test/catalog-admin-recipe.e2e-spec.ts`

**Interfaces:**
- Consumes: los DTOs de Task 3.
- Produces: `UpdateProductInput.ingredients?: AdminProductIngredientInput[]` con

```ts
interface AdminProductIngredientInput {
  ingredientId: string;
  visibleToCustomer: boolean;
  quantities: Array<{ sizeId: string; quantityThousandths: number }>;
}
```

Semántica: si la clave viene, reemplaza la receta **de los tamaños activos** del producto; si viene `undefined`, no toca nada. El `DELETE` se acota a `size_id = any(<tamaños activos>)`: las filas de tamaños inactivos y las de `size_id is null` quedan intactas. `removable` de cada fila nueva se copia de la fila previa de ese mismo `(ingredientId, sizeId)`, si no de la fila `size_id is null` de ese ingrediente, si no `false`.

- [ ] **Step 1: Escribir los tests que fallan** en `catalog-admin-recipe.e2e-spec.ts`:

```ts
it('guarda una cantidad distinta por tamaño', async () => { /* PATCH con 200 y 400 → GET los devuelve */ });

it('sacar un ingrediente del payload lo borra de la receta', async () => { /* PATCH sin muzzarella → GET no la trae */ });

it('no toca la receta cuando ingredients viene undefined', async () => {
  await request(server).patch(`/admin/products/${productId}`).set(auth(adminToken)).send({ name: 'Otro nombre' });
  const response = await request(server).get(`/admin/products/${productId}`).set(auth(adminToken));
  expect(response.body.ingredients).toHaveLength(1);
});

it('no borra la receta de un tamaño inactivo', async () => {
  // Grande inactivo con muzzarella 0.400 cargada; PATCH manda sólo Chica
  await request(server).patch(`/admin/products/${productId}`).set(auth(adminToken)).send({
    ingredients: [{ ingredientId: muzzarellaId, visibleToCustomer: true, quantities: [{ sizeId: chicaId, quantityThousandths: 200 }] }],
  });
  const [row] = await dataSource.query(
    `select quantity from product_ingredients where product_id = $1 and size_id = $2 and ingredient_id = $3`,
    [productId, grandeId, muzzarellaId],
  );
  expect(row.quantity).toBe('0.400');
});

it('no borra la fila con size_id null', async () => { /* idem, consultando size_id is null */ });

it('preserva removable al reescribir la receta', async () => {
  // cebolla con removable = true en Chica; PATCH la vuelve a mandar
  const [row] = await dataSource.query(
    `select removable from product_ingredients where product_id = $1 and size_id = $2 and ingredient_id = $3`,
    [productId, chicaId, cebollaId],
  );
  expect(row.removable).toBe(true);
});

it('rechaza con 400 un ingredientId inexistente', async () => { /* expect 400 */ });
it('rechaza con 400 un sizeId que no es del producto', async () => { /* expect 400 */ });
it('rechaza con 400 un par (ingrediente, tamaño) duplicado', async () => { /* expect 400 */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx jest --maxWorkers=2 catalog-admin-recipe`
Expected: FAIL — el `PATCH` ignora `ingredients`.

- [ ] **Step 3: Implementar la validación**: un método privado que, antes de abrir la transacción, verifique que cada `ingredientId` existe, que cada `sizeId` está entre los tamaños activos del producto, y que no hay pares `(ingredientId, sizeId)` repetidos en el body. Cada falla es un `BadRequestException` con mensaje propio en español.

- [ ] **Step 4: Implementar la escritura** dentro de la transacción que ya tiene `updateProduct`, después del bucle de `upsertProductSize`: leer las filas existentes del producto (para el `removable`), borrar las de los tamaños activos, insertar las nuevas. La cantidad se guarda convirtiendo milésimas enteras a `numeric` con aritmética entera y armado de string — nunca `/ 1000` en punto flotante.

- [ ] **Step 5: Correr los tests**

Run: `npx jest --maxWorkers=2 catalog-admin-recipe`
Expected: PASS

- [ ] **Step 6: Correr la suite entera de catálogo y de stock**, que son las que comparten estas tablas

Run: `npx jest --maxWorkers=2 catalog stock`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add backend/src/modules/catalog/catalog.service.ts backend/test/catalog-admin-recipe.e2e-spec.ts
git commit -m "feat(catalog): guardar la receta desde PATCH /admin/products/:id"
```

---

### Task 5: Filtro de visibilidad y colapso en el endpoint público

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`loadIngredients`, ~línea 643)
- Test: `backend/test/catalog-public-ingredients.e2e-spec.ts`

**Interfaces:**
- Consumes: la columna de Task 1.
- Produces: `ProductCustomizationIngredientDto` **sin cambios de forma** (`{ id, name, sizeId, removable }`), pero con una sola entrada por ingrediente: `sizeId` siempre `null`, `removable` en `true` sólo si lo es en todas las filas de ese ingrediente. Las filas con `visible_to_customer = false` no aparecen.

- [ ] **Step 1: Escribir los tests que fallan** en el archivo nuevo (harness del spec público existente, `catalog-public.e2e-spec.ts`):

```ts
it('no devuelve los ingredientes marcados como no visibles', async () => {
  // masa con visible_to_customer = false, muzzarella en true
  const response = await request(server).get(`/products/${productId}`);
  const names = response.body.ingredients.map((i: any) => i.name);
  expect(names).toContain(`Muzzarella ${suffix}`);
  expect(names).not.toContain(`Masa ${suffix}`);
});

it('devuelve un ingrediente una sola vez aunque tenga una fila por tamaño', async () => {
  // muzzarella con filas en Chica y Grande
  const response = await request(server).get(`/products/${productId}`);
  const muzzarella = response.body.ingredients.filter((i: any) => i.name === `Muzzarella ${suffix}`);
  expect(muzzarella).toHaveLength(1);
  expect(muzzarella[0].sizeId).toBeNull();
});

it('removable es true sólo si lo es en todas las filas del ingrediente', async () => {
  // cebolla: removable true en Chica, false en Grande
  const response = await request(server).get(`/products/${productId}`);
  const cebolla = response.body.ingredients.find((i: any) => i.name === `Cebolla ${suffix}`);
  expect(cebolla.removable).toBe(false);
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx jest --maxWorkers=2 catalog-public-ingredients`
Expected: FAIL — hoy devuelve la masa y la muzzarella repetida.

- [ ] **Step 3: Implementar el filtro y el colapso** en `loadIngredients`: agregar `and pi.visible_to_customer = true` al `where`, y agrupar por `ingredient_id` en TypeScript antes de devolver.

- [ ] **Step 4: Correr los tests**

Run: `npx jest --maxWorkers=2 catalog-public-ingredients`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/catalog/catalog.service.ts backend/test/catalog-public-ingredients.e2e-spec.ts
git commit -m "feat(catalog): el cliente sólo ve los ingredientes marcados visibles"
```

---

### Task 6: Parser de cantidad

**Files:**
- Create: `dashboard/lib/products/quantity.ts`
- Test: `dashboard/lib/products/quantity.test.ts`

**Interfaces:**
- Produces: `parseQuantityToThousandths(input: string): number | null` y `formatThousandthsForInput(thousandths: number): string`.

- [ ] **Step 1: Escribir los tests que fallan.** Mismo estilo de tabla que `price.test.ts`:

```ts
describe('parseQuantityToThousandths', () => {
  it.each([
    ['200', 200000],
    ['0,2', 200],
    ['0,200', 200],
    ['1,5', 1500],
    ['1.200', 1200000],
    ['0,001', 1],
  ])('acepta %s', (input, expected) => {
    expect(parseQuantityToThousandths(input)).toBe(expected);
  });

  it.each([
    ['0.200'],  // punto decimal: el punto es separador de MILES
    ['1.5'],
    ['12.5'],
    [''],
    ['-1'],
    ['0'],
    ['0,0001'], // más de 3 decimales
    ['abc'],
    ['1,2,3'],
  ])('rechaza %s', (input) => {
    expect(parseQuantityToThousandths(input)).toBeNull();
  });
});

describe('formatThousandthsForInput', () => {
  it.each([
    [200000, '200'],
    [200, '0,2'],
    [1500, '1,5'],
    [1200000, '1.200'],
    [1, '0,001'],
  ])('%s → %s', (input, expected) => {
    expect(formatThousandthsForInput(input)).toBe(expected);
  });
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx vitest run lib/products/quantity.test.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Implementar las dos funciones** en `quantity.ts`, con la misma técnica de `price.ts`: separar por coma, validar la parte entera con el patrón de miles de `price.ts` (`/^(\d+|\d{1,3}(\.\d{3})+)$/`), validar hasta 3 decimales, componer con aritmética entera. Nunca `parseFloat`. El resultado tiene que ser mayor a cero. Documentar en el encabezado por qué el punto no es separador decimal (ver Global Constraints).

- [ ] **Step 4: Correr los tests**

Run: `npx vitest run lib/products/quantity.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/products/quantity.ts dashboard/lib/products/quantity.test.ts
git commit -m "feat(dashboard): parser de cantidad de receta en milésimas"
```

---

### Task 7: Sección de ingredientes del editor

**Files:**
- Modify: `dashboard/lib/products/types.ts`
- Modify: `dashboard/lib/products/api.ts`
- Create: `dashboard/components/products/product-ingredients-section.tsx`
- Test: `dashboard/components/products/product-ingredients-section.test.tsx`

**Interfaces:**
- Consumes: `parseQuantityToThousandths` / `formatThousandthsForInput` (Task 6); `GET /admin/ingredients` (Task 2).
- Produces, en `types.ts`:

```ts
export interface IngredientOption { id: string; name: string; unit: string }
export interface ProductIngredientQuantity { sizeId: string; quantityThousandths: number }
export interface ProductIngredient {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  visibleToCustomer: boolean;
  quantities: ProductIngredientQuantity[];
}
```

`ProductDetail` suma `ingredients: ProductIngredient[]`; `ProductFormInput` suma `ingredients: Array<{ ingredientId: string; visibleToCustomer: boolean; quantities: ProductIngredientQuantity[] }>`.

En `api.ts`: `fetchIngredients(token: string): Promise<IngredientOption[]>`, mismo patrón que `fetchSizes`.

El componente:

```tsx
export interface IngredientRowState {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  visibleToCustomer: boolean;
  /** Texto crudo por tamaño activo, nunca la milésima parseada. */
  quantityTextBySizeId: Record<string, string>;
  errorBySizeId: Record<string, string>;
}

export interface ProductIngredientsSectionProps {
  rows: IngredientRowState[];
  activeSizes: Array<{ sizeId: string; sizeName: string }>;
  ingredientOptions: IngredientOption[];
  disabled: boolean;
  onChange(rows: IngredientRowState[]): void;
}

export function ProductIngredientsSection(props: ProductIngredientsSectionProps): JSX.Element;
```

Además exporta `validateIngredientRows(rows: IngredientRowState[], activeSizes: Array<{ sizeId: string }>): { rows: IngredientRowState[]; hasInvalid: boolean }`, que marca como error toda celda vacía o no parseable de un tamaño activo.

- [ ] **Step 1: Escribir los tests que fallan** en `product-ingredients-section.test.tsx`:

```tsx
it('muestra una columna de cantidad por tamaño activo, con la unidad del insumo', () => { /* ... */ });
it('agregar un ingrediente desde el select suma una fila con celdas vacías', () => { /* ... */ });
it('el select no ofrece los ingredientes que ya están en la receta', () => { /* ... */ });
it('quitar una fila la saca de la receta', () => { /* ... */ });
it('el checkbox de visibilidad es uno por ingrediente, no por tamaño', () => {
  // un solo checkbox por fila, sin importar cuántos tamaños haya
});
it('marca error en la celda cuya cantidad no parsea', () => { /* "0.200" → error en esa celda */ });
it('marca error en la celda vacía de un tamaño activo', () => { /* ... */ });
it('no muestra ninguna fila cuando la receta está vacía', () => { /* ... */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx vitest run components/products/product-ingredients-section.test.tsx`
Expected: FAIL — el componente no existe.

- [ ] **Step 3: Agregar los tipos** a `types.ts` y `fetchIngredients` a `api.ts`.

- [ ] **Step 4: Implementar el componente.** Mismo patrón visual que el `fieldset` "Precios por tamaño" de `product-editor.tsx` (legend, filas, select de "+ agregar"), reusando sus constantes de clase. Todo el texto en español; todos los inputs con `aria-label` propio, como el resto del editor.

- [ ] **Step 5: Correr los tests**

Run: `npx vitest run components/products/product-ingredients-section.test.tsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib/products dashboard/components/products/product-ingredients-section.tsx dashboard/components/products/product-ingredients-section.test.tsx
git commit -m "feat(dashboard): sección de ingredientes con grilla por tamaño"
```

---

### Task 8: Enchufar la sección en el editor y la página

**Files:**
- Modify: `dashboard/components/products/product-editor.tsx`
- Modify: `dashboard/components/products/product-editor.test.tsx`
- Modify: `dashboard/app/(shell)/productos/page.tsx`
- Modify: `dashboard/app/(shell)/productos/page.test.tsx`

**Interfaces:**
- Consumes: `ProductIngredientsSection`, `IngredientRowState`, `validateIngredientRows`, `IngredientOption` (Task 7); `parseQuantityToThousandths` (Task 6).
- Produces: `ProductEditorProps` suma `ingredients: IngredientOption[]`, igual que ya recibe `categories` y `sizes`.

- [ ] **Step 1: Escribir los tests que fallan.** En `product-editor.test.tsx`:

```tsx
it('precarga la receta del producto en la sección de ingredientes', () => { /* ... */ });
it('manda ingredients en el PATCH, con las cantidades en milésimas', () => {
  // tipeo "0,2" en Chica → el body lleva quantityThousandths: 200
});
it('una celda de cantidad inválida bloquea el guardado', () => {
  // no se llama a updateProduct
});
it('agregar un tamaño con la receta cargada deja celdas vacías que bloquean el guardado', () => { /* ... */ });
it('guarda sin ingredients cuando la receta está vacía', () => {
  // body.ingredients === []
});
```

En `page.test.tsx`:

```tsx
it('staff no dispara el fetch de insumos', () => { /* el spy de /admin/ingredients no registra llamadas */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `npx vitest run components/products/product-editor.test.tsx app/\(shell\)/productos/page.test.tsx`
Expected: FAIL

- [ ] **Step 3: Extender `FormState`** en `product-editor.tsx` con `ingredientRows: IngredientRowState[]`, y `formFromDetail`/`emptyForm` para llenarlo desde `detail.ingredients` usando `formatThousandthsForInput`.

- [ ] **Step 4: Renderizar la sección** debajo del `fieldset` de precios, pasándole los tamaños activos del form (`form.sizeRows.filter((row) => row.active)`).

- [ ] **Step 5: Extender `handleSave`**: correr `validateIngredientRows` junto a `validateRows`, sumar su `hasInvalid` al gate que ya existe, y armar `ingredients` en el payload con `parseQuantityToThousandths`.

- [ ] **Step 6: Agregar el fetch admin-only** en `page.tsx`: un `useQuery` de `fetchIngredients` con `enabled: isAdmin`, igual que los de categorías y tamaños, pasando el resultado al editor.

- [ ] **Step 7: Correr toda la suite del dashboard**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add dashboard/components/products dashboard/app
git commit -m "feat(dashboard): cargar la receta desde el editor de producto"
```
