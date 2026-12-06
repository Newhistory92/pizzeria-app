# Backend: stock por receta — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el stock de insumos baje solo cuando la cocina acepta un pedido,
que el dueño se entere cuando un insumo cae por debajo de su mínimo, y que
pueda registrar a mano las compras, los desperdicios y los ajustes.

**Architecture:** El consumo se **congela al crear el pedido**, no se resuelve
al aceptarlo. Es obligado: `order_items`/`order_item_halves` guardan sólo
nombres (`size_name_snapshot`, `product_name_snapshot`), sin ids, así que un
pedido ya hecho no puede volver a `product_ingredients` — y resolverlo por
nombre sería frágil. En cambio, al crear el pedido el resultado de `pricing`
sí trae todo (`PricedItem.sizeId`, `PricedHalf.productId`,
`PricedModifier.ingredientId` de cada quitado), así que ahí se resuelve la
receta una sola vez y se guarda en `order_ingredient_consumptions`. Al
aceptar, descontar es sumar esas filas y aplicarlas: una resta, sin receta ni
catálogo de por medio. Mismo criterio que los precios (el pedido congela lo
que valía al comprarlo), con el mismo beneficio: editar una receta después no
reescribe lo que un pedido ya vendido iba a consumir.

**Tech Stack:** NestJS 11, TypeORM 0.3 con SQL crudo parametrizado,
PostgreSQL (`numeric` para cantidades físicas, enteros en centavos para
dinero), Socket.IO (gateway del plan 3), Jest + Supertest.

**Spec:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

**Planes previos:** `2026-11-27-backend-base-auth-catalogo.md` (catálogo, con
`ingredients`/`product_ingredients`), `2026-11-28-backend-pricing-pedidos-pagos.md`
(`pricing`, pedidos, `transition()`), `2026-11-29-backend-realtime-push.md`
(sockets, sala `kitchen`) y `2026-11-30-backend-repartidor.md` (rol
repartidor). Los cuatro están mergeados en `main`. Este es el segundo plan de
la fase 2.

## Global Constraints

- **Fase 2 del spec, texto completo del alcance:** "Descuento automático de
  stock por receta, alertas de stock mínimo y registro de movimientos."
- **Cantidades físicas en `numeric`, dinero en centavos enteros.**
  `ingredients.stock_quantity`/`min_stock` y `stock_movements.quantity` son
  `numeric(10,3)` (kilos, litros: admiten fracciones);
  `ingredients.cost_per_unit_cents` es entero. Este plan no toca ninguna
  columna de dinero.
- **`stock_movements.quantity` es firmada:** positiva suma stock, negativa lo
  descuenta (lo dice el comentario de la entidad, ya escrita). Un consumo es
  negativo; una compra, positiva.
- **El stock nunca bloquea la operación del local.** Aceptar un pedido sin
  stock suficiente descuenta igual y deja la cantidad en negativo: el stock es
  informativo, no un portón. El diseño ya asume que un faltante se resuelve
  cancelando el pedido ("Deja al dueño sin salida cuando falta stock después
  del pago", en los enfoques considerados), no impidiendo aceptarlo. Un número
  en negativo es información honesta; un pedido que no se puede aceptar porque
  el inventario está desactualizado es el local parado.
- **Un fallo al descontar nunca rompe el cambio de estado.** El pedido ya está
  `accepted` y commiteado; el descuento se loguea y sigue, igual que el socket
  y el push del plan 3.
- **`transition()` sigue siendo el único que escribe `orders.status`.** Este
  plan no lo toca.
- **`stock_movements.reason` existe en la tabla aunque el esquema del spec no
  lo liste.** El plan 1 la creó con `reason character varying` nullable
  (verificado en `1795920509321-marketing-stock-finance.ts`); este plan la usa
  para el motivo de un desperdicio o un ajuste. No es una columna inventada.
- **La matriz de permisos no menciona stock.** Decisión: registrar
  movimientos y ver existencias es `admin` + `staff` (recibir una compra o
  tirar una pizza quemada es tarea de cocina/caja, no del dueño a distancia);
  el **costo** de los insumos no se expone en ningún endpoint de este plan,
  porque "ver finanzas y márgenes" es sólo de `admin` en la matriz y nadie
  necesita el costo para reponer. El costo entra con el plan de reportes
  financieros, admin-only.
- **Fuera de alcance, a propósito — los extras no consumen stock.**
  `modifier_options` no tiene ningún vínculo con `ingredients` (sólo
  `modifier_group_id` y `name`), así que un "doble queso" es invisible para el
  inventario. Vincularlos es un cambio del catálogo *y* de su ABM, con su
  propia pantalla en el dashboard: otro plan. Hasta entonces el descuento
  cubre la receta base menos los quitados, y un local que vende muchos extras
  va a ver el stock derivar de la realidad. Queda señalado, no silenciado.
- **Fuera de alcance, a propósito:** reponer stock cuando un pedido ya
  aceptado se cancela o rechaza. El insumo ya se usó (la pizza se hizo o se
  tiró), así que "devolverlo" sería mentir; si sobró de verdad, el camino
  correcto es un movimiento manual de tipo `adjustment`, que este plan sí
  construye.
- **Fuera de alcance, a propósito:** el ABM de `ingredients` (alta de insumos,
  editar `min_stock`/`cost_per_unit_cents`). Es catálogo, no stock, y el plan
  1 ya dejó la tabla; este plan sólo mueve cantidades de insumos que ya
  existen.

## Review Focus

1. **Aceptar dos veces el mismo pedido no descuenta dos veces.** La máquina de
   estados ya rechaza el segundo `accept` con 409, pero el descuento tiene que
   ser idempotente por sí mismo, no por suerte de quién lo llama. Test en
   Task 3.
2. **Un pedido mitad y mitad descuenta media receta de cada producto**, no una
   entera de cada uno: son una sola pizza física. Test en Task 2.
3. **Un "sin cebolla" no descuenta cebolla.** El quitado está en el snapshot
   (`order_item_modifiers.kind = 'remove'` con `ingredient_id_snapshot`) y
   tiene que salir del consumo congelado. Test en Task 2.
4. **Un insumo que ya estaba por debajo del mínimo no vuelve a alertar en cada
   pedido.** La alerta es del *cruce* hacia abajo, no del estado; si no, la
   cocina recibe la misma alerta cada vez que se vende una pizza. Test en
   Task 4.
5. **Un ajuste manual con cantidad cero o no numérica no escribe nada.** Un
   `quantity` basura que llegue a `numeric` tira en Postgres y deja un 500 sin
   movimiento; tiene que ser 400 antes de la base. Test en Task 5.

---

## Estructura de archivos

Sólo lo que este plan crea o modifica.

```
backend/
├── src/database/migrations/
│   └── <ts>-order-ingredient-consumptions.ts   # NUEVO: la tabla del consumo congelado
├── src/modules/inventory/
│   ├── entities/
│   │   └── order-ingredient-consumption.entity.ts  # NUEVO
│   ├── inventory.module.ts                     # NUEVO
│   ├── inventory.service.ts                    # NUEVO: congelar, descontar, mover a mano
│   └── inventory-admin.controller.ts           # NUEVO: /admin/inventory
├── src/modules/orders/
│   ├── orders.service.ts                       # 2 ganchos: congelar al crear, descontar al aceptar
│   └── orders.module.ts                        # + InventoryModule
├── src/modules/realtime/
│   └── orders.gateway.ts                       # + emitStockAlert
└── test/
    ├── stock-consumption.e2e-spec.ts           # NUEVO: congelado + descuento
    └── stock-movements.e2e-spec.ts             # NUEVO: alertas + movimientos manuales
```

---

### Task 1: La tabla del consumo congelado

**Files:**
- Create: `backend/src/modules/inventory/entities/order-ingredient-consumption.entity.ts`
- Create: `backend/src/database/migrations/<timestamp>-order-ingredient-consumptions.ts`
- Create: `backend/src/modules/inventory/inventory.module.ts`
- Test: `backend/test/migrations-stock.e2e-spec.ts`

**Interfaces:**
- Produces: la entidad `OrderIngredientConsumption` y su tabla
  `order_ingredient_consumptions`, que Task 2 escribe y Task 3 lee.

Columnas: `id` (uuid PK), `order_id` (uuid, FK a `orders` con
`ON DELETE CASCADE` — si se borra un pedido de prueba, su consumo se va con
él), `ingredient_id` (uuid, FK a `ingredients` con `ON DELETE RESTRICT`, mismo
criterio que `stock_movements.ingredient_id`), `quantity`
(`numeric(10,3)`, **positiva**: es "cuánto va a consumir", no un movimiento
firmado), `created_at` (`timestamptz`, default `now()`). Unique
`(order_id, ingredient_id)`: una fila por insumo por pedido, con la cantidad
ya sumada de todos los ítems — no una fila por ítem. Eso hace del descuento
de Task 3 un recorrido plano y del unique la garantía de que congelar dos
veces el mismo pedido es un error de programa, no una suma silenciosa.

El nombre del archivo de migración usa el patrón del proyecto
(`<timestamp>-<kebab-case>.ts`, clase `<PascalCase><timestamp>`); mirar
`1795933302486-payments-checkout-preference.ts` como referencia de forma, y
generar el timestamp mayor al último existente.

`InventoryModule` arranca acá con sólo
`TypeOrmModule.forFeature([OrderIngredientConsumption])` y sin providers:
Task 2 le agrega el service y Task 5 el controller. Registrarlo en
`app.module.ts` recién en Task 2, cuando tenga algo que exportar.

- [ ] **Step 1: Escribir el test que falla**

Mismo patrón que los otros specs de migraciones del proyecto (ver
`test/migrations-phase2.e2e-spec.ts`): consultar `information_schema` y las
constraints reales, no la entidad.

```ts
it('order_ingredient_consumptions tiene las columnas y tipos esperados', async () => {
  const rows = await dataSource.query(
    `select column_name, data_type, is_nullable, numeric_precision, numeric_scale
     from information_schema.columns
     where table_name = 'order_ingredient_consumptions' order by column_name`,
  );
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ column_name: 'quantity', data_type: 'numeric', numeric_precision: 10, numeric_scale: 3, is_nullable: 'NO' }),
    expect.objectContaining({ column_name: 'order_id', data_type: 'uuid', is_nullable: 'NO' }),
    expect.objectContaining({ column_name: 'ingredient_id', data_type: 'uuid', is_nullable: 'NO' }),
  ]));
});

it('un mismo insumo no puede repetirse en el mismo pedido', async () => {
  const [row] = await dataSource.query(
    `select constraint_name from information_schema.table_constraints
     where table_name = 'order_ingredient_consumptions' and constraint_type = 'UNIQUE'`,
  );
  expect(row).toBeDefined();
});

it('borrar el pedido se lleva su consumo, y un insumo en uso no se puede borrar', async () => {
  const reglas = await dataSource.query(
    `select rc.delete_rule, kcu.column_name
     from information_schema.referential_constraints rc
     join information_schema.key_column_usage kcu on kcu.constraint_name = rc.constraint_name
     where kcu.table_name = 'order_ingredient_consumptions'`,
  );
  expect(reglas).toEqual(expect.arrayContaining([
    expect.objectContaining({ column_name: 'order_id', delete_rule: 'CASCADE' }),
    expect.objectContaining({ column_name: 'ingredient_id', delete_rule: 'RESTRICT' }),
  ]));
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npm test -- migrations-stock`
Expected: FAIL (la tabla no existe)

- [ ] **Step 3: Escribir la entidad y la migración**

- [ ] **Step 4: Correr la migración y el test**

Run: `npm run migration:run && npm test -- migrations-stock`
Expected: PASS

- [ ] **Step 5: Verificar que `down()` revierte de verdad**

Run: `npm run migration:revert && npm run migration:run && npm test -- migrations-stock`
Expected: PASS — el `down()` tiene que dejar la base como estaba, no a medias.

- [ ] **Step 6: Commit**

```bash
git add backend/src/database/migrations backend/src/modules/inventory backend/test/migrations-stock.e2e-spec.ts
git commit -m "feat(inventory): tabla del consumo congelado por pedido"
```

---

### Task 2: Congelar el consumo al crear el pedido

**Files:**
- Create: `backend/src/modules/inventory/inventory.service.ts`
- Modify: `backend/src/modules/inventory/inventory.module.ts`
- Modify: `backend/src/modules/orders/orders.service.ts` (dentro de la transacción de `createOrder`)
- Modify: `backend/src/modules/orders/orders.module.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/test/stock-consumption.e2e-spec.ts`

**Interfaces:**
- Consumes: `PricedItem[]` (de `PricingService`, ya disponible dentro de
  `createOrder`): cada `PricedItem` trae `sizeId` y `quantity`, cada
  `PricedHalf` trae `productId` y `half` (`'full' | 'left' | 'right'`), y cada
  `PricedModifier` trae `kind` (`'add' | 'remove'`) e `ingredientId`
  (no nulo sólo en un `remove`).
- Produces: `InventoryService.freezeConsumption(manager: EntityManager, orderId: string, items: PricedItem[]): Promise<void>`,
  que Task 3 complementa leyendo esas filas.

**Cómo se resuelve la receta.** Para cada mitad, las filas de
`product_ingredients` de su `productId` que apliquen a el `sizeId` del ítem:
una fila con `size_id = $sizeId` **sobreescribe** a la fila con
`size_id is null` del mismo `(product_id, ingredient_id)`; una fila con
`size_id is null` aplica si no hay específica. No es un `union` de las dos.

**Las tres multiplicaciones que definen la cantidad**, en este orden:
1. **La mitad:** `half = 'full'` cuenta la receta entera (×1);
   `'left'`/`'right'` cuentan media (×0.5). Son una sola pizza física
   ("Las dos mitades comparten tamaño y masa"), así que una mitad lleva medio
   topping. Si los dos productos comparten un insumo con la misma cantidad,
   0.5 + 0.5 da exactamente 1 — el total sale bien sin ningún caso especial.
2. **Los quitados:** un insumo con un `remove` en los modificadores de *esa*
   mitad no entra en el consumo de esa mitad. El `remove` cuelga de la mitad,
   no del ítem, así que "sin cebolla en la izquierda" no afecta a la derecha.
3. **La cantidad del ítem:** el subtotal de la pizza entera (ya sumadas sus
   mitades) ×`item.quantity`.

Después se agrupa por `ingredient_id` sumando todos los ítems del pedido, y se
inserta una fila por insumo. Un pedido cuyos productos no tienen receta
cargada no inserta nada y no es un error: el local puede vender algo que
todavía no tiene insumos declarados.

**Dónde va el gancho.** `OrdersService` ya tiene un
`insertItems(manager, orderId, items)` privado que corre dentro de la
transacción de `createOrder` y recibe exactamente esos `PricedItem[]`.
La llamada a `freezeConsumption` va **dentro de la misma transacción**, junto
a ese insert: si el pedido no se crea, su consumo tampoco. A diferencia del
socket y el push (plan 3), esto no es un efecto secundario que se pueda
perder — es parte del pedido.

- [ ] **Step 1: Escribir los tests que fallan**

Scaffolding de fixtures como el resto de los specs de pedidos (ver
`test/orders-create.e2e-spec.ts`): zona, dirección, catálogo propio. Acá hacen
falta además insumos (`ingredients`) y recetas (`product_ingredients`) propias
del spec. Crear el pedido por HTTP (`POST /orders`) y leer
`order_ingredient_consumptions` directo por SQL.

```ts
it('una pizza entera congela la receta de su tamaño', async () => {
  const { body } = await crearPedido([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  const filas = await consumoDe(body.id);
  // receta de napolitana en grande: 0.300 de queso, 0.200 de tomate
  expect(filas).toEqual([
    { ingredient_id: queso, quantity: '0.300' },
    { ingredient_id: tomate, quantity: '0.200' },
  ]);
});

it('una fila con size_id puntual sobreescribe a la de todos los tamaños', async () => {
  // queso: 0.200 para size_id null, 0.300 para grande
  const { body } = await crearPedido([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  expect(await cantidadDe(body.id, queso)).toBe('0.300');
});

// Review Focus 2
it('mitad y mitad congela media receta de cada producto', async () => {
  const { body } = await crearPedido([
    { sizeId: grande, halves: [napolitana, fugazzeta], quantity: 1 },
  ]);
  // napolitana: 0.300 queso; fugazzeta: 0.400 queso + 0.100 cebolla
  expect(await cantidadDe(body.id, queso)).toBe('0.350'); // 0.150 + 0.200
  expect(await cantidadDe(body.id, cebolla)).toBe('0.050'); // 0.100 / 2
});

// Review Focus 3
it('un "sin cebolla" no congela cebolla', async () => {
  const { body } = await crearPedido([
    { sizeId: grande, productId: fugazzeta, quantity: 1, removedIngredientIds: [cebolla] },
  ]);
  expect(await cantidadDe(body.id, cebolla)).toBeUndefined();
  expect(await cantidadDe(body.id, queso)).toBe('0.400');
});

it('quitar un ingrediente de una sola mitad no afecta a la otra', async () => {
  const { body } = await crearPedido([
    { sizeId: grande, halves: [fugazzeta, fugazzeta], quantity: 1, removedFromLeft: [cebolla] },
  ]);
  expect(await cantidadDe(body.id, cebolla)).toBe('0.050'); // sólo la derecha
});

it('la cantidad del ítem multiplica el consumo', async () => {
  const { body } = await crearPedido([{ sizeId: grande, productId: napolitana, quantity: 3 }]);
  expect(await cantidadDe(body.id, queso)).toBe('0.900');
});

it('un producto sin receta cargada no congela nada y el pedido se crea igual', async () => {
  const { status, body } = await crearPedido([{ sizeId: grande, productId: sinReceta, quantity: 1 }]);
  expect(status).toBe(201);
  expect(await consumoDe(body.id)).toEqual([]);
});

it('si el pedido falla, no queda consumo colgado', async () => {
  // misma idempotency_key dos veces: la segunda no crea un pedido nuevo
  const key = randomUUID();
  const primero = await crearPedidoConKey(key, [{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await crearPedidoConKey(key, [{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  const filas = await dataSource.query(
    `select order_id from order_ingredient_consumptions where order_id = $1`, [primero.body.id]);
  expect(filas).toHaveLength(2); // queso y tomate, una sola vez
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- stock-consumption`
Expected: FAIL (la tabla queda vacía)

- [ ] **Step 3: Implementar `freezeConsumption` y engancharla**

El service resuelve la receta con SQL parametrizado (mismo estilo que el resto
del proyecto), agrupa en memoria y hace un solo insert por insumo. `OrdersService`
inyecta `InventoryService`; `OrdersModule` importa `InventoryModule`, que ahora
exporta el service. `InventoryModule` se registra en `app.module.ts`.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- stock-consumption`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `npm test`
Expected: PASS — este task toca `createOrder`, el camino más cubierto del
plan 2; sus specs tienen que seguir verdes sin tocarlas.

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/stock-consumption.e2e-spec.ts
git commit -m "feat(inventory): congelar el consumo de insumos al crear el pedido"
```

---

### Task 3: Descontar al aceptar el pedido

**Files:**
- Modify: `backend/src/modules/inventory/inventory.service.ts`
- Modify: `backend/src/modules/orders/orders-admin.controller.ts` (el `accept`)
- Test: `backend/test/stock-consumption.e2e-spec.ts`

**Interfaces:**
- Consumes: las filas de `order_ingredient_consumptions` (Task 2).
- Produces: `InventoryService.applyConsumption(orderId: string): Promise<void>`,
  que Task 4 extiende para alertar, y que es idempotente: si el pedido ya tiene
  movimientos de tipo `consumption`, no hace nada.

**Qué escribe, en una sola transacción propia:** por cada fila del consumo
congelado, un `stock_movements` con `type = 'consumption'`, `quantity`
**negativa** (la columna es firmada), `order_id` del pedido, `created_by` del
usuario que aceptó, y un `update ingredients set stock_quantity = stock_quantity - $qty`.
Sin `CHECK` de no-negatividad y sin abortar si queda en negativo (ver Global
Constraints: el stock no bloquea).

**La idempotencia es propia, no heredada.** Antes de escribir, un
`select 1 from stock_movements where order_id = $1 and type = 'consumption' limit 1`
dentro de la misma transacción: si ya hay, sale sin tocar nada. Hoy el 409 de
la máquina de estados ya hace imposible un segundo `accept`, pero esta función
no depende de eso.

**Dónde va el gancho.** En `OrdersAdminController.accept`, **después** de que
`transition(...)` devolvió (la transacción del cambio de estado ya commiteó),
envuelto en try/catch que loguea y no propaga — mismo criterio que
`OrderEventsService.emitStatusChanged` del plan 3, y por la misma razón: el
pedido ya está `accepted`, y un fallo al descontar no puede revertirlo. Va en
el controller y no dentro de `transition()` porque `transition` es genérica
para los nueve estados; sólo `accepted` consume insumos, y hoy el único camino
a `accepted` es este endpoint (verificado: ningún otro código llama a
`transition(..., ACCEPTED, ...)`).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('aceptar descuenta el stock y deja el movimiento registrado', async () => {
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await aceptar(orderId);
  expect(await stockDe(queso)).toBe('9.700'); // 10.000 - 0.300
  const [mov] = await dataSource.query(
    `select type, quantity, order_id, created_by from stock_movements
     where order_id = $1 and ingredient_id = $2`, [orderId, queso]);
  expect(mov).toMatchObject({ type: 'consumption', quantity: '-0.300', order_id: orderId });
  expect(mov.created_by).toBe(staffUserId);
});

// Review Focus 1
it('aplicar el consumo dos veces no descuenta dos veces', async () => {
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await aceptar(orderId);
  await inventoryService.applyConsumption(orderId); // segunda vez, directo
  expect(await stockDe(queso)).toBe('9.700');
  const movs = await dataSource.query(
    `select id from stock_movements where order_id = $1`, [orderId]);
  expect(movs).toHaveLength(2); // queso y tomate, una vez cada uno
});

it('stock insuficiente no impide aceptar: queda en negativo', async () => {
  await dataSource.query(`update ingredients set stock_quantity = 0.100 where id = $1`, [queso]);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  expect(await stockDe(queso)).toBe('-0.200');
});

it('un pedido sin consumo congelado se acepta sin tocar stock', async () => {
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: sinReceta, quantity: 1 }]);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  expect(await dataSource.query(
    `select id from stock_movements where order_id = $1`, [orderId])).toEqual([]);
});

it('un fallo al descontar no rompe el accept', async () => {
  jest.spyOn(inventoryService, 'applyConsumption')
    .mockRejectedValueOnce(new Error('inventario roto'));
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await request(server).post(`/admin/orders/${orderId}/accept`).set(auth(staffToken)).expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
  expect(o.status).toBe('accepted');
});

it('rechazar un pedido no descuenta stock', async () => {
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await request(server).post(`/admin/orders/${orderId}/reject`).set(auth(staffToken)).expect(200);
  expect(await stockDe(queso)).toBe('10.000');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- stock-consumption`
Expected: FAIL

- [ ] **Step 3: Implementar `applyConsumption` y engancharla en `accept`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- stock-consumption`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/test/stock-consumption.e2e-spec.ts
git commit -m "feat(inventory): descontar stock al aceptar el pedido"
```

---

### Task 4: Alerta de stock mínimo

**Files:**
- Modify: `backend/src/modules/inventory/inventory.service.ts`
- Modify: `backend/src/modules/realtime/orders.gateway.ts`
- Modify: `backend/src/modules/inventory/inventory.module.ts` (importar `RealtimeModule`)
- Test: `backend/test/stock-movements.e2e-spec.ts`

**Interfaces:**
- Consumes: `OrdersGateway` (exportado por `RealtimeModule`), y el `@WebSocketServer()`
  que ya usa para `emitToOrder`/`emitToKitchen`.
- Produces:
  - `OrdersGateway.emitStockAlert(payload: StockAlertPayload): void`, que
    emite `stock:low` a la sala `kitchen`, con
    `StockAlertPayload = { ingredientId: string; name: string; stockQuantity: string; minStock: string }`.
    `InventoryService` es su **único** llamador.
  - `InventoryService.alertIfCrossedMinimum(manager: EntityManager, ingredientId: string, stockBefore: string, stockAfter: string): Promise<void>`,
    privado del service pero compartido: lo llaman tanto `applyConsumption`
    (Task 3) como `registerMovement` (Task 5), para que la regla del cruce
    viva en un solo lugar y un ajuste manual alerte igual que una venta.

**La alerta es del cruce, no del estado.** Después de descontar, un insumo
alerta sólo si quedó `<= min_stock` **y** antes del descuento estaba por
encima. Si ya venía por debajo, no vuelve a alertar: la cocina recibiría la
misma alerta en cada pizza vendida y dejaría de mirarlas. Como
`applyConsumption` ya lee el stock previo para su propio update, la
comparación no cuesta una consulta extra.

La emisión es a la sala `kitchen` (admin/staff), donde el dashboard ya está
conectado desde el plan 3 — el repartidor no entra ahí, y un insumo bajo no es
asunto suyo. `emitStockAlert` es un método nuevo y no una reutilización de
`emitToKitchen` porque el comentario del gateway documenta que
`emitToOrder`/`emitToKitchen` tienen un único cliente (`OrderEventsService`):
ese invariante se mantiene dándole a esto su propio método con su propio único
cliente. Actualizar ese comentario como parte de este task.

Un `GET` para la carga inicial del dashboard (que entra después de que la
alerta ya pasó) va en Task 5, junto al resto del controller.

- [ ] **Step 1: Escribir los tests que fallan**

Socket de cocina como en `test/realtime-rooms.e2e-spec.ts` (`connect` +
`subscribeKitchen`), con el listener registrado **antes** del disparador.

```ts
it('cruzar el mínimo alerta a la cocina', async () => {
  await dataSource.query(`update ingredients set stock_quantity = 0.400, min_stock = 0.200 where id = $1`, [queso]);
  const cocina = await connectAndSubscribeKitchen(staffToken);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await expect(nextEvent(cocina, 'stock:low', () => aceptar(orderId))).resolves.toMatchObject({
    ingredientId: queso, stockQuantity: '0.100', minStock: '0.200',
  });
});

// Review Focus 4
it('un insumo que ya estaba por debajo del mínimo no vuelve a alertar', async () => {
  await dataSource.query(`update ingredients set stock_quantity = 0.100, min_stock = 0.200 where id = $1`, [queso]);
  const cocina = await connectAndSubscribeKitchen(staffToken);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  expect(await raceEvent(cocina, 'stock:low', () => aceptar(orderId))).toBeNull();
});

it('un descuento que no llega al mínimo no alerta', async () => {
  await dataSource.query(`update ingredients set stock_quantity = 10.000, min_stock = 0.200 where id = $1`, [queso]);
  const cocina = await connectAndSubscribeKitchen(staffToken);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  expect(await raceEvent(cocina, 'stock:low', () => aceptar(orderId))).toBeNull();
});

it('un fallo al emitir la alerta no rompe el descuento', async () => {
  jest.spyOn(gateway, 'emitStockAlert').mockImplementation(() => { throw new Error('socket roto'); });
  await dataSource.query(`update ingredients set stock_quantity = 0.400, min_stock = 0.200 where id = $1`, [queso]);
  const orderId = await pedidoPendiente([{ sizeId: grande, productId: napolitana, quantity: 1 }]);
  await aceptar(orderId);
  expect(await stockDe(queso)).toBe('0.100');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- stock-movements`
Expected: FAIL

- [ ] **Step 3: Implementar `emitStockAlert` y el chequeo del cruce**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- stock-movements`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/test/stock-movements.e2e-spec.ts
git commit -m "feat(inventory): alerta a cocina cuando un insumo cruza su mínimo"
```

---

### Task 5: Movimientos manuales y existencias

**Files:**
- Create: `backend/src/modules/inventory/inventory-admin.controller.ts`
- Modify: `backend/src/modules/inventory/inventory.service.ts`
- Modify: `backend/src/modules/inventory/inventory.module.ts`
- Test: `backend/test/stock-movements.e2e-spec.ts`

**Interfaces:**
- Consumes: `RolesGuard`/`AuthenticatedRequest` (`src/common/roles.guard.ts`),
  `Roles` (`src/common/roles.decorator.ts`), y el chequeo de cruce de Task 4
  (un ajuste manual hacia abajo también alerta).
- Produces:
  - `POST /admin/inventory/movements` con body
    `{ ingredientId: string; type: 'purchase' | 'waste' | 'adjustment'; quantity: number; reason?: string }`,
    responde `{ ok: true; stockQuantity: string }`.
  - `GET /admin/inventory/stock` → `StockRowDto[]` con
    `{ ingredientId, name, unit, stockQuantity, minStock, belowMinimum }`.
  - `GET /admin/inventory/movements?ingredientId=&limit=` → el log, más nuevo
    primero.
  - `InventoryService.registerMovement(input, createdBy): Promise<string>`
    (devuelve el `stock_quantity` resultante) y
    `InventoryService.listStock(): Promise<StockRowDto[]>`.

**Reglas del movimiento manual.** `type` sólo acepta los tres manuales:
`consumption` **no** se puede registrar a mano (lo escribe únicamente el
descuento de Task 3, con su `order_id`), y mandarlo es 400. El signo lo fija
el tipo, no el cliente: `purchase` suma, `waste` resta, `adjustment` acepta
el signo que venga (es la válvula para corregir hacia arriba o hacia abajo).
`quantity` se valida a mano antes de la base (como el resto del proyecto):
número finito, distinto de cero, y con 3 decimales como máximo — un `0` o un
`"abc"` es 400, no un 500 de Postgres. `reason` es obligatorio para `waste` y
`adjustment` (un ajuste sin explicación es un agujero en la auditoría) y
opcional para `purchase`.

**Ninguno de los tres endpoints devuelve `cost_per_unit_cents`** (ver Global
Constraints). `@Roles(UserRole.ADMIN, UserRole.STAFF)` a nivel de clase.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('una compra suma stock y queda registrada', async () => {
  const res = await request(server).post('/admin/inventory/movements')
    .set(auth(staffToken))
    .send({ ingredientId: queso, type: 'purchase', quantity: 5, reason: 'Proveedor' });
  expect(res.status).toBe(201);
  expect(res.body.stockQuantity).toBe('15.000');
  const [mov] = await dataSource.query(
    `select type, quantity, created_by, order_id from stock_movements where ingredient_id = $1`, [queso]);
  expect(mov).toMatchObject({ type: 'purchase', quantity: '5.000', created_by: staffUserId, order_id: null });
});

it('un desperdicio resta aunque la cantidad venga positiva', async () => {
  await registrar({ ingredientId: queso, type: 'waste', quantity: 2, reason: 'Se cayó' });
  expect(await stockDe(queso)).toBe('8.000');
});

it('un ajuste respeta el signo que viene', async () => {
  await registrar({ ingredientId: queso, type: 'adjustment', quantity: -1.5, reason: 'Recuento' });
  expect(await stockDe(queso)).toBe('8.500');
});

// Review Focus 5
it.each([
  ['cero', 0],
  ['no numérica', 'abc'],
  ['con más de 3 decimales', 0.0001],
  ['infinita', Number.POSITIVE_INFINITY],
])('rechaza una cantidad %s sin escribir nada', async (_caso, quantity) => {
  await request(server).post('/admin/inventory/movements').set(auth(staffToken))
    .send({ ingredientId: queso, type: 'purchase', quantity }).expect(400);
  expect(await stockDe(queso)).toBe('10.000');
  expect(await dataSource.query(`select id from stock_movements`)).toEqual([]);
});

it('no se puede registrar un consumo a mano', async () => {
  await request(server).post('/admin/inventory/movements').set(auth(staffToken))
    .send({ ingredientId: queso, type: 'consumption', quantity: 1 }).expect(400);
});

it.each(['waste', 'adjustment'])('%s exige un motivo', async (type) => {
  await request(server).post('/admin/inventory/movements').set(auth(staffToken))
    .send({ ingredientId: queso, type, quantity: 1 }).expect(400);
});

it('un insumo que no existe da 404', async () => {
  await request(server).post('/admin/inventory/movements').set(auth(staffToken))
    .send({ ingredientId: randomUUID(), type: 'purchase', quantity: 1 }).expect(404);
});

it('un ajuste hacia abajo que cruza el mínimo también alerta', async () => {
  await dataSource.query(`update ingredients set stock_quantity = 0.400, min_stock = 0.200 where id = $1`, [queso]);
  const cocina = await connectAndSubscribeKitchen(staffToken);
  await expect(nextEvent(cocina, 'stock:low', () =>
    registrar({ ingredientId: queso, type: 'waste', quantity: 0.3, reason: 'x' }),
  )).resolves.toMatchObject({ ingredientId: queso });
});

it('GET /admin/inventory/stock marca los que están bajo el mínimo y no expone el costo', async () => {
  await dataSource.query(`update ingredients set stock_quantity = 0.100, min_stock = 0.200 where id = $1`, [queso]);
  const res = await request(server).get('/admin/inventory/stock').set(auth(staffToken));
  expect(res.status).toBe(200);
  const fila = res.body.find((r) => r.ingredientId === queso);
  expect(fila).toMatchObject({ belowMinimum: true, stockQuantity: '0.100' });
  expect(fila).not.toHaveProperty('costPerUnitCents');
  expect(res.body.find((r) => r.ingredientId === tomate)).toMatchObject({ belowMinimum: false });
});

it('GET /admin/inventory/movements devuelve el log, más nuevo primero', async () => {
  await registrar({ ingredientId: queso, type: 'purchase', quantity: 1 });
  await registrar({ ingredientId: queso, type: 'purchase', quantity: 2 });
  const res = await request(server).get(`/admin/inventory/movements?ingredientId=${queso}`).set(auth(staffToken));
  expect(res.body.map((m) => m.quantity)).toEqual(['2.000', '1.000']);
});

it.each([
  ['customer', () => customerToken],
  ['rider', () => riderToken],
])('%s no entra a /admin/inventory', async (_rol, token) => {
  await request(server).get('/admin/inventory/stock').set(auth(token())).expect(403);
  await request(server).post('/admin/inventory/movements').set(auth(token()))
    .send({ ingredientId: queso, type: 'purchase', quantity: 1 }).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- stock-movements`
Expected: FAIL (404, las rutas no existen)

- [ ] **Step 3: Implementar el controller y los dos métodos del service**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- stock-movements`
Expected: PASS

- [ ] **Step 5: Correr la suite completa, dos veces**

Run: `npm test`
Expected: PASS — correrla dos veces: este plan agrega un socket nuevo y la
suite arrastra flakiness conocida entre workers en paralelo; confirmar
cualquier fallo con `npx jest --runInBand` antes de tratarlo como regresión.

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/stock-movements.e2e-spec.ts
git commit -m "feat(inventory): movimientos manuales de stock y existencias"
```
