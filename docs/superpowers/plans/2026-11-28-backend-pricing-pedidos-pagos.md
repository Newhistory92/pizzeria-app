# Backend: precios, pedidos y pagos — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un cliente pueda confirmar una pizza personalizada a un precio
calculado por el servidor, pagarla con Mercado Pago o en efectivo, y que la
cocina la vea, la acepte y la mueva hasta entregada — con el dinero y el estado
del pedido siempre consistentes entre sí.

**Architecture:** Se suman tres módulos al monolito NestJS que dejó el plan 1:
`pricing` (recalcula todo precio desde la composición; el cliente nunca manda un
importe), `orders` (pedido con snapshot histórico, máquina de estados y toda
transición registrada) y `payments` (Checkout Pro, efectivo, webhook idempotente
y reembolso). El webhook de Mercado Pago nunca se cree su propio body: valida
firma y vuelve a consultar el estado contra la API de MP antes de mover un
pedido. Mercado Pago se consume detrás de un token de inyección
(`MERCADO_PAGO_CLIENT`), igual que ya se hace con el cliente de Google OAuth, así
los tests corren contra un doble y nunca contra la API real.

**Tech Stack:** NestJS 11 + `@nestjs/platform-fastify`, TypeORM 0.3, PostgreSQL
18 + PostGIS, Jest + Supertest, `@nestjs/schedule` (expiración de pagos
pendientes), `fetch` nativo de Node 22 (cliente HTTP de Mercado Pago, sin SDK).

**Spec:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

**Plan previo:** `docs/superpowers/plans/2026-11-27-backend-base-auth-catalogo.md`
(base, auth, catálogo y zonas; ya implementado y mergeado). Este es el "plan 2"
que ese documento anticipa en sus Global Constraints.

## Global Constraints

- **Dinero: enteros en centavos.** Toda columna monetaria es `integer` y termina
  en `_cents`. Nunca float, nunca `numeric` para dinero. Se sigue la convención
  ya establecida en el plan 1 (`base_price_cents`, `delivery_fee_cents`).
- **El servidor manda el precio.** Ningún endpoint acepta un importe final del
  cliente. El cliente envía composición (producto, tamaño, masa, ingredientes
  quitados, extras, mitades) y `PricingService` recalcula. La única cifra que el
  cliente puede enviar y que el servidor respeta es el **envío cotizado**, y sólo
  para no cobrarle más de lo que vio (ver Task 4).
- **Pedido = snapshot, nunca referencia.** `order_items`, `order_item_halves` y
  `order_item_modifiers` guardan nombre y precio al momento del pedido. Ninguna
  consulta de pedidos hace join al catálogo vivo.
- **Toda transición de estado escribe `order_status_history`** con
  `changed_by_user_id` (null cuando la mueve el sistema: webhook o job).
- **A la cocina sólo llegan pedidos con plata asegurada.** Un `pending_payment`
  no aparece en el kanban de `GET /admin/orders` bajo ninguna condición.
- **El webhook no es fuente de verdad.** Valida firma HMAC y relee el estado del
  pago contra la API de Mercado Pago antes de tocar un pedido.
- **Zona horaria:** marcas de tiempo en `timestamptz`; la lógica de negocio
  evalúa en la zona de `store_settings.timezone`.
- **Roles:** la matriz del diseño es la fuente de verdad. `staff` acepta,
  rechaza, mueve estados, asigna repartidor y marca efectivo cobrado; `staff` no
  cancela un pedido pago ni reembolsa (sólo `admin`).
- **Migraciones versionadas** generadas desde las entidades con
  `npm run migration:generate`, nunca `synchronize: true`.
- **El carrito vive en la app, no en el servidor.** No hay tabla ni endpoint de
  carrito: el paso 8 del flujo es estado local del cliente y `POST /orders`
  recibe los ítems completos en una sola llamada. La venta cruzada del paso 7 es
  UI y se arma con el catálogo que ya existe.
- **Fuera de alcance de este plan, a propósito:** Socket.IO (salas por pedido y
  "cocina") y notificaciones push con Expo. Son el plan 3. Este plan deja los
  endpoints REST que esas dos cosas van a empujar; nada acá emite eventos.
- **Promociones, cupones, fidelización, stock y gastos:** este plan crea sus
  tablas (Task 12) y nada más. `discountTotalCents` existe en los DTOs y en
  `orders`, y vale siempre `0` en el MVP. Las features son de fase 2.

## Review Focus

1. **Doble tap en "confirmar pedido".** El mismo `idempotencyKey` enviado dos
   veces (red lenta, cliente que reintenta) tiene que devolver el mismo pedido,
   no cobrar dos veces ni crear dos filas. Test en Task 4.
2. **Webhook de Mercado Pago entregado dos veces, o con el body mentido.** MP
   reintenta notificaciones y el endpoint es público: dos entregas del mismo
   evento tienen que dejar un solo cambio de estado y una sola fila de
   `order_status_history`, y un body que dice `approved` cuando la API dice
   `pending` no puede aprobar nada. Tests en Task 9.
3. **El local cierra con el carrito armado.** Entre el paso 2 y el paso 11 el
   local pudo cerrar por horario o pausarse a mano: el checkout tiene que
   bloquearse con un mensaje claro, no aceptar un pedido que nadie va a cocinar.
   Test en Task 4.
4. **La zona del paso 2 no coincide con la de la dirección del paso 10.** Si el
   envío resultó más caro, se cobra el que vio el cliente; si resultó más
   barato, paga menos. Una dirección cuya zona ya no está activa no puede
   pedir. Tests en Task 4.
5. **Cancelar o rechazar dos veces un pedido ya pagado.** Tiene que haber un
   solo reembolso contra MP (misma clave de idempotencia), no dos. Tests en
   Task 10.

---

## Estructura de archivos

Sólo lo que este plan crea o modifica; el resto queda como lo dejó el plan 1.

```
backend/
├── package.json                      # + @nestjs/schedule; testRegex más estricto
├── .env.example                      # + MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, APP_DEEP_LINK_BASE
├── src/
│   ├── app.module.ts                 # + PricingModule, OrdersModule, PaymentsModule, ScheduleModule
│   ├── config/env.ts                 # + las tres variables nuevas
│   ├── database/migrations/
│   │   ├── <ts>-orders-and-payments.ts
│   │   ├── <ts>-logistics.ts
│   │   ├── <ts>-marketing-stock-finance.ts
│   │   └── <ts>-order-ratings.ts
│   └── modules/
│       ├── delivery/
│       │   └── addresses.controller.ts        # POST/GET /addresses (paso 10)
│       ├── pricing/
│       │   ├── pricing.module.ts
│       │   └── pricing.service.ts             # el motor; nada de HTTP
│       ├── orders/
│       │   ├── orders.module.ts
│       │   ├── orders.service.ts              # creación + snapshot + idempotencia
│       │   ├── orders.controller.ts           # cliente: crear, mis pedidos, seguimiento
│       │   ├── orders-admin.controller.ts     # cocina: kanban y transiciones
│       │   ├── order-state-machine.ts         # transiciones permitidas, sin I/O
│       │   ├── order-expiry.service.ts        # job de pending_payment
│       │   └── entities/{order,order-item,order-item-half,order-item-modifier,
│       │                 order-status-history,rider,delivery,order-rating}.entity.ts
│       └── payments/
│           ├── payments.module.ts
│           ├── payments.service.ts             # confirmar, sincronizar, reembolsar
│           ├── payments.controller.ts          # webhook público + sync del cliente
│           ├── mercado-pago.client.ts          # MERCADO_PAGO_CLIENT + impl sobre fetch
│           ├── mercado-pago.signature.ts       # validación HMAC del webhook
│           └── entities/{payment,payment-event,refund}.entity.ts
└── test/
    ├── fixtures/catalog-fixtures.ts   # fixtures compartidos de catálogo
    └── *.e2e-spec.ts
```

`order-state-machine.ts` y `mercado-pago.signature.ts` quedan afuera de los
servicios a propósito: son las dos piezas de lógica pura que más se van a leer
en una revisión, y aisladas se testean sin levantar la app.

---

### Task 1: Direcciones del cliente

El paso 10 del flujo necesita guardar la dirección con su zona ya resuelta. El
plan 1 creó la tabla `addresses` y dejó escrito que los endpoints son de este
plan. Todo lo demás acá depende de poder crear una dirección.

**Files:**
- Create: `backend/src/modules/delivery/addresses.controller.ts`
- Modify: `backend/src/modules/delivery/delivery.module.ts` (registrar el controller)
- Test: `backend/test/addresses.e2e-spec.ts`

**Interfaces:**
- Consumes: entidad `Address` y `ZoneResolverService.resolveZoneForPoint(lat, lng): Promise<DeliveryZone | null>` del plan 1; `RolesGuard` y `AuthenticatedRequest` de `src/common/roles.guard.ts`.
- Produces: `POST /addresses`, `GET /addresses`, y
  `AddressDto = { id, label, lat, lng, formattedAddress, referenceNote, deliveryZoneId, deliveryFeeCents, etaMinMinutes, etaMaxMinutes }`.
  Task 4 consume `AddressDto.id` como `addressId`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/addresses.e2e-spec.ts
it('guarda una dirección con la zona resuelta y su envío', async () => {
  const res = await request(server).post('/addresses').set(auth(customerToken))
    .send({ label: 'Casa', lat: -31.537, lng: -68.536,
            formattedAddress: 'Av. Libertador 1234', referenceNote: 'Portón verde' });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    deliveryZoneId: zoneId, deliveryFeeCents: 150000,
    etaMinMinutes: 30, etaMaxMinutes: 45,
  });
});

it('una dirección fuera de toda zona no se puede guardar', async () => {
  const res = await request(server).post('/addresses').set(auth(customerToken))
    .send({ label: 'Lejos', lat: 0, lng: 0, formattedAddress: 'Nada' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/área de reparto/i);
});

it('GET /addresses sólo devuelve las direcciones del usuario del token', async () => {
  await seedAddressFor(otroUsuarioId);
  const res = await request(server).get('/addresses').set(auth(customerToken));
  expect(res.body.map((a: AddressDto) => a.id)).toEqual([miDireccionId]);
});

it('sin token es 401', async () => {
  await request(server).post('/addresses').send({}).expect(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npm test -- addresses`
Expected: FAIL — `/addresses` no existe.

- [ ] **Step 3: Implementar `AddressesController`**

`@Controller('addresses')` con `@UseGuards(RolesGuard)` a nivel de clase y sin
`@Roles(...)`: cualquier usuario autenticado administra sus propias direcciones.
`POST` valida el body a mano (mismo estilo que `StoreAdminController`: `lat` y
`lng` numéricos finitos, `label` y `formattedAddress` strings no vacíos),
resuelve la zona con `ZoneResolverService` y guarda `delivery_zone_id`. Zona
nula ⇒ `BadRequestException('La dirección está fuera del área de reparto')`.
`userId` sale siempre de `request.user.sub`, nunca del body.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- addresses`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/delivery backend/test/addresses.e2e-spec.ts
git commit -m "feat(delivery): alta y listado de direcciones del cliente"
```

---

### Task 2: Motor de precios

El punto donde un bug se traduce directo en plata. El diseño lo marca como test
no negociable junto con el webhook y el reembolso.

**Files:**
- Create: `backend/src/modules/pricing/pricing.service.ts`
- Create: `backend/src/modules/pricing/pricing.module.ts`
- Create: `backend/test/fixtures/catalog-fixtures.ts`
- Modify: `backend/package.json` (bloque `jest`)
- Modify: `backend/src/app.module.ts` (importar `PricingModule`)
- Test: `backend/test/pricing.e2e-spec.ts`

**Interfaces:**
- Consumes: tablas de catálogo del plan 1 (`products`, `product_sizes`, `sizes`,
  `crusts`, `crust_prices`, `product_ingredients`, `modifier_groups`,
  `modifier_options`, `modifier_option_prices`, `option_rules`).
- Produces: `PricingService.priceOrder(input: PriceOrderInput): Promise<PricedOrder>`
  y estos tipos, exportados desde `pricing.service.ts` y consumidos tal cual por
  Task 4 y Task 5:

```ts
export interface PriceHalfInput {
  productId: string;
  removedIngredientIds?: string[];
  addedOptionIds?: string[];
}
export interface PriceItemInput {
  sizeId: string;
  crustId: string;
  quantity: number;
  halves: PriceHalfInput[];            // 1 = pizza entera, 2 = mitad y mitad
}
export interface PriceOrderInput {
  items: PriceItemInput[];
  deliveryFeeCents: number;
  discountTotalCents?: number;         // MVP: siempre 0
}
export interface PricedModifier {
  kind: 'add' | 'remove';
  optionId: string | null;             // null en un 'remove'
  ingredientId: string | null;         // null en un 'add'
  nameSnapshot: string;
  priceCents: number;                  // 0 en un 'remove'
}
export interface PricedHalf {
  half: 'full' | 'left' | 'right';
  productId: string;
  productNameSnapshot: string;
  priceCents: number;                  // base del tamaño para ESE producto
  modifiers: PricedModifier[];
}
export interface PricedItem {
  sizeId: string;
  sizeNameSnapshot: string;
  crustId: string;
  crustNameSnapshot: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  halves: PricedHalf[];
}
export interface PricedOrder {
  items: PricedItem[];
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
}
```

Fórmula, fijada por el diseño ("se cobra el precio de la mitad más cara, no el
promedio"; "los extras de cada mitad se suman por separado"):

```
unitPriceCents = max(halves.priceCents)
               + crust_prices.extra_price_cents(crustId, sizeId)
               + Σ todas las mitades Σ sus addedOptionIds → modifier_option_prices.price_cents(optionId, sizeId)
lineTotalCents = unitPriceCents * quantity
subtotalCents  = Σ lineTotalCents
totalCents     = subtotalCents + deliveryFeeCents - discountTotalCents
```

- [ ] **Step 1: Acotar `testRegex` de Jest y crear los fixtures compartidos**

El `testRegex` actual (`(/test/.*|(\.|/)(e2e-spec))\.ts$`) toma como suite
cualquier `.ts` bajo `test/`, así que un archivo de fixtures sin tests haría
fallar la corrida ("Your test suite must contain at least one test"). En
`package.json`, dejarlo en `(\\.|/)e2e-spec\\.ts$` y agregar
`"testPathIgnorePatterns": ["/node_modules/", "/dist/"]` — eso además evita que
una carpeta `dist/` de un build previo aporte suites vacías.

`test/fixtures/catalog-fixtures.ts` exporta `createCatalogFixture(dataSource)`,
que devuelve un objeto con los ids creados (`productId`, `sizeIds`, `crustId`,
`optionIds`, `ingredientIds`, …) y un `cleanUp()` que borra **sólo por esos
ids**. Los nombres llevan sufijo aleatorio, como ya hace
`catalog-public.e2e-spec.ts`: dos specs corriendo en workers distintos de Jest
no pueden pisarse por nombre.

- [ ] **Step 2: Escribir los tests que fallan**

```ts
// test/pricing.e2e-spec.ts
it('una pizza entera cobra el precio del tamaño más el recargo de la masa', async () => {
  const r = await pricing.priceOrder({ items: [{ sizeId: grande, crustId: rellena,
    quantity: 1, halves: [{ productId: napolitana }] }], deliveryFeeCents: 0 });
  expect(r.items[0].unitPriceCents).toBe(720000 + 80000);
  expect(r.items[0].halves[0].half).toBe('full');
});

it('mitad y mitad cobra la mitad más cara, no el promedio', async () => {
  const r = await pricing.priceOrder({ items: [{ sizeId: grande, crustId: comun,
    quantity: 1, halves: [{ productId: napolitana }, { productId: muzzarella }] }],
    deliveryFeeCents: 0 });
  expect(r.items[0].unitPriceCents).toBe(720000);       // no (720000 + 600000) / 2
  expect(r.items[0].halves.map((h) => h.half)).toEqual(['left', 'right']);
});

it('los extras de cada mitad se suman por separado', async () => {
  const r = await pricing.priceOrder({ items: [{ sizeId: grande, crustId: comun,
    quantity: 1, halves: [{ productId: napolitana, addedOptionIds: [jamonGrande] },
                          { productId: muzzarella, addedOptionIds: [jamonGrande] }] }],
    deliveryFeeCents: 0 });
  expect(r.items[0].unitPriceCents).toBe(720000 + 90000 + 90000);
});

it('el extra se cobra al precio de su tamaño', async () => {
  const chica = await pricing.priceOrder({ items: [{ sizeId: individual, crustId: comun,
    quantity: 1, halves: [{ productId: napolitana, addedOptionIds: [jamon] }] }],
    deliveryFeeCents: 0 });
  expect(chica.items[0].unitPriceCents).toBe(520000 + 50000);  // no el precio de Grande
});

it('quitar un ingrediente base no cambia el precio y queda como remove', async () => {
  const r = await pricing.priceOrder({ items: [{ sizeId: grande, crustId: comun,
    quantity: 1, halves: [{ productId: napolitana, removedIngredientIds: [cebolla] }] }],
    deliveryFeeCents: 0 });
  expect(r.items[0].unitPriceCents).toBe(720000);
  expect(r.items[0].halves[0].modifiers).toEqual([
    { kind: 'remove', optionId: null, ingredientId: cebolla,
      nameSnapshot: 'Cebolla', priceCents: 0 },
  ]);
});

it('multiplica por cantidad y arma subtotal y total', async () => {
  const r = await pricing.priceOrder({ items: [{ sizeId: grande, crustId: comun,
    quantity: 3, halves: [{ productId: napolitana }] }], deliveryFeeCents: 150000 });
  expect(r.items[0].lineTotalCents).toBe(720000 * 3);
  expect(r.subtotalCents).toBe(720000 * 3);
  expect(r.totalCents).toBe(720000 * 3 + 150000);
});

it.each([
  ['un ingrediente no removable', { removedIngredientIds: [queso] }, /no se puede quitar/i],
  ['menos opciones que min_select', { addedOptionIds: [] }, /al menos/i],
  ['más opciones que max_select', { addedOptionIds: [o1, o2, o3] }, /como máximo/i],
  ['dos opciones en conflicto', { addedOptionIds: [anana, anchoa] }, /no se pueden combinar/i],
  ['una opción que requiere otra ausente', { addedOptionIds: [extraSalsa] }, /requiere/i],
  ['una opción de otro producto', { addedOptionIds: [opcionDeEmpanada] }, /no aplica/i],
])('rechaza %s', async (_caso, parcheDeMitad, mensaje) => {
  await expect(pricing.priceOrder({ items: [{ sizeId: grande, crustId: comun,
    quantity: 1, halves: [{ productId: conGrupoMinMax, ...parcheDeMitad }] }],
    deliveryFeeCents: 0 })).rejects.toThrow(mensaje);
});

it.each([
  ['un producto que no admite mitades', { halves: [{ productId: empanada }, { productId: napolitana }] }, /mitades/i],
  ['tres mitades', { halves: [{ productId: a }, { productId: b }, { productId: c }] }, /una o dos/i],
  ['un tamaño sin precio activo para el producto', { sizeId: sinPrecio }, /tamaño/i],
  ['una masa sin precio para ese tamaño', { crustId: sinPrecioParaGrande }, /masa/i],
  ['cantidad cero', { quantity: 0 }, /cantidad/i],
  ['un producto borrado lógicamente', { halves: [{ productId: borrado }] }, /no disponible/i],
])('rechaza %s', async (_caso, parcheDeItem, mensaje) => {
  await expect(pricing.priceOrder({ items: [{ sizeId: grande, crustId: comun,
    quantity: 1, halves: [{ productId: napolitana }], ...parcheDeItem }],
    deliveryFeeCents: 0 })).rejects.toThrow(mensaje);
});
```

- [ ] **Step 3: Correr los tests y verificar que fallan**

Run: `npm test -- pricing`
Expected: FAIL — `PricingService` no existe.

- [ ] **Step 4: Implementar `PricingService.priceOrder`**

Una sola pasada por ítem, con las consultas al catálogo agrupadas por ítem (no
una consulta por mitad): seguir el estilo de `CatalogService` (SQL crudo vía
`dataSource.query`, filas snake_case mapeadas a DTOs camelCase). Todas las
validaciones levantan `BadRequestException` con el mensaje que afirma cada test.

Reglas que no se deducen de la firma:
- Un producto sólo entra si `deleted_at is null and active = true`.
- `halves.length === 2` exige `products.allows_halves = true` en **ambas**
  mitades; con una sola mitad, `half = 'full'`.
- `min_select`/`max_select` se cuentan **por mitad y por grupo**, contra los
  grupos del producto de esa mitad (`modifier_groups.product_id = producto` o
  `null`, que es global).
- `option_rules` se evalúa dentro de la misma mitad: `conflicts_with_option_id`
  entre dos seleccionadas falla; `requires_option_id` ausente falla.
- `removedIngredientIds` tienen que existir en `product_ingredients` para ese
  producto (con `size_id` igual al elegido o `null`) y tener `removable = true`.
- `nameSnapshot` de un `remove` es el nombre pelado del ingrediente
  ("Cebolla"); el "Sin " lo agrega la UI de cocina, no la base.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- pricing`
Expected: PASS

- [ ] **Step 6: Correr la suite completa**

Run: `npm test`
Expected: PASS — el `testRegex` nuevo no dejó ninguna spec afuera (siguen siendo
las 11 suites del plan 1 más `pricing` y `addresses`).

- [ ] **Step 7: Commit**

```bash
git add backend/package.json backend/src backend/test
git commit -m "feat(pricing): motor de precios con mitades, extras por tamaño y reglas de opciones"
```

---

### Task 3: Migración de pedidos y pagos

**Files:**
- Create: `backend/src/modules/orders/entities/order.entity.ts`
- Create: `backend/src/modules/orders/entities/order-item.entity.ts`
- Create: `backend/src/modules/orders/entities/order-item-half.entity.ts`
- Create: `backend/src/modules/orders/entities/order-item-modifier.entity.ts`
- Create: `backend/src/modules/orders/entities/order-status-history.entity.ts`
- Create: `backend/src/modules/payments/entities/payment.entity.ts`
- Create: `backend/src/modules/payments/entities/payment-event.entity.ts`
- Create: `backend/src/modules/payments/entities/refund.entity.ts`
- Create: `backend/src/database/migrations/<ts>-orders-and-payments.ts`
- Test: `backend/test/migrations-orders.e2e-spec.ts`

**Interfaces:**
- Consumes: `User` (plan 1), `Address` y `DeliveryZone` (plan 1).
- Produces los enums y entidades que usan todas las tareas siguientes:

```ts
export enum OrderStatus {
  PENDING_PAYMENT = 'pending_payment',
  PENDING_ACCEPTANCE = 'pending_acceptance',
  ACCEPTED = 'accepted',
  READY = 'ready',
  ON_THE_WAY = 'on_the_way',
  DELIVERED = 'delivered',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}
export enum PaymentMethod { MERCADOPAGO = 'mercadopago', CASH = 'cash' }
export enum PaymentStatus {
  PENDING = 'pending', APPROVED = 'approved',
  REJECTED = 'rejected', REFUNDED = 'refunded',
}
export enum OrderItemModifierKind { ADD = 'add', REMOVE = 'remove' }
export enum OrderItemHalfPosition { FULL = 'full', LEFT = 'left', RIGHT = 'right' }
```

Columnas que el diseño fija y que las tareas siguientes dan por hechas:
`orders` lleva `user_id`, `address_id`, el snapshot de dirección embebido
(`address_formatted_snapshot`, `address_reference_snapshot`, `address_lat`,
`address_lng`), `delivery_zone_id`, `eta_min_minutes`/`eta_max_minutes`
(snapshot de la zona), `status`, `subtotal_cents`, `delivery_fee_cents`,
`discount_total_cents`, `total_cents`, `payment_method`, `idempotency_key`
(unique), `rider_id`, `expires_at`, `created_at`.
`payments` lleva `order_id`, `provider`, `mp_payment_id`, `status`,
`amount_cents`, `cash_change_for_cents`, `idempotency_key`.
`refunds` lleva `payment_id`, `mp_refund_id`, `amount_cents`, `reason`,
`status`, `idempotency_key` (unique), `created_by`, `created_at`.
`order_items` lleva `order_id`, `size_name_snapshot`, `crust_name_snapshot`,
`unit_price_snapshot_cents`, `quantity`. `order_item_halves` lleva
`order_item_id`, `half`, `product_name_snapshot`, `price_snapshot_cents`.
`order_item_modifiers` lleva `order_item_half_id`, `kind`,
`ingredient_id_snapshot` (nullable, sólo en un `remove`),
`option_id_snapshot` (nullable, sólo en un `add`), `name_snapshot`,
`price_snapshot_cents`. `order_status_history` lleva `order_id`, `status`,
`changed_by_user_id` (nullable), `created_at`. Los `_snapshot` monetarios
llevan sufijo `_cents` (no `_snapshot` a secas) para que el grep de
"toda columna de dinero termina en `_cents`" (Global Constraints) siga
valiendo sin excepción.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/migrations-orders.e2e-spec.ts
it('la migración crea las tablas de pedidos y pagos', async () => {
  const names = (await dataSource.query(
    `select table_name from information_schema.tables where table_schema='public'`
  )).map((t: any) => t.table_name);
  expect(names).toEqual(expect.arrayContaining([
    'orders', 'order_items', 'order_item_halves', 'order_item_modifiers',
    'order_status_history', 'payments', 'payment_events', 'refunds',
  ]));
});

it('todas las columnas de dinero son enteros en centavos', async () => {
  const cols = await dataSource.query(
    `select table_name, column_name, data_type from information_schema.columns
     where table_schema='public' and column_name like '%_cents'`
  );
  expect(cols.length).toBeGreaterThan(0);
  for (const c of cols) expect(c.data_type).toBe('integer');
});

it('order_status tiene los nueve estados del plan', async () => {
  const labels = (await dataSource.query(
    `select unnest(enum_range(null::order_status))::text as label`
  )).map((r: any) => r.label);
  expect(labels.sort()).toEqual([
    'accepted', 'cancelled', 'delivered', 'expired', 'on_the_way',
    'pending_acceptance', 'pending_payment', 'ready', 'rejected',
  ]);
});

it('orders.idempotency_key y refunds.idempotency_key son únicos', async () => {
  const idx = await dataSource.query(
    `select indexdef from pg_indexes where tablename in ('orders','refunds')`
  );
  const defs = idx.map((i: any) => i.indexdef).join('\n');
  expect(defs).toMatch(/UNIQUE.*orders.*idempotency_key/is);
  expect(defs).toMatch(/UNIQUE.*refunds.*idempotency_key/is);
});

it('un modificador cuelga de una mitad, no del ítem', async () => {
  const cols = (await dataSource.query(
    `select column_name from information_schema.columns
     where table_name='order_item_modifiers'`
  )).map((c: any) => c.column_name);
  expect(cols).toContain('order_item_half_id');
  expect(cols).toContain('kind');
  expect(cols).not.toContain('order_item_id');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- migrations-orders`
Expected: FAIL — las tablas no existen.

- [ ] **Step 3: Escribir las entidades**

Una entidad por archivo, en el módulo dueño. `order_items` → `order_item_halves`
→ `order_item_modifiers` con `ON DELETE CASCADE` hacia arriba (borrar un pedido
de prueba no deja huérfanos). `orders.address_id` y `orders.delivery_zone_id` con
`ON DELETE RESTRICT`: una dirección o una zona no se borran si hay pedidos que
las referencian, y de todos modos el pedido ya tiene su snapshot. Los enums usan
`enumName` explícito, como ya hace `UserRole`.

- [ ] **Step 4: Generar y revisar la migración**

Run: `npm run migration:generate -- src/database/migrations/orders-and-payments`
Revisar el SQL generado antes de correrlo: que no toque ninguna tabla del plan 1
y que los `_cents` hayan salido `integer`.

- [ ] **Step 5: Correr la migración y los tests**

Run: `npm run migration:run && npm test -- migrations-orders`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test
git commit -m "feat(orders): esquema de pedidos y pagos con snapshot histórico"
```

---

### Task 4: Creación de pedido en efectivo

El camino de efectivo primero: ejercita toda la maquinaria de snapshot,
idempotencia, local abierto y envío sin necesitar Mercado Pago.

**Files:**
- Create: `backend/src/modules/orders/orders.module.ts`
- Create: `backend/src/modules/orders/orders.service.ts`
- Create: `backend/src/modules/orders/orders.controller.ts`
- Modify: `backend/src/app.module.ts` (importar `OrdersModule`)
- Test: `backend/test/orders-create.e2e-spec.ts`
- Modify: `backend/test/store.e2e-spec.ts` (agrega un describe nuevo para los
  tres tests que mutan `store_settings`/`business_hours` — ver nota debajo
  del bloque de tests de este task)

**Interfaces:**
- Consumes: `PricingService.priceOrder` (Task 2); entidades de Task 3;
  `StoreHoursService.isOpenAt(when: Date)` y `StoreSettings` (plan 1, ya
  exportados por `StoreModule`); `Address` (Task 1). Los tests usan
  `createCatalogFixture(dataSource)` de Task 2 para armar producto, tamaños,
  masas y extras, y crean además zona, horario y usuario cliente.
- Produces: `POST /orders`, `OrdersService.createOrder(userId: string, input: CreateOrderInput): Promise<OrderDto>`,
  y los tipos que consumen Task 5, 6, 8 y 10:

```ts
export interface CreateOrderInput {
  idempotencyKey: string;
  addressId: string;
  paymentMethod: PaymentMethod;
  cashChangeForCents?: number;          // sólo con paymentMethod = cash
  quotedDeliveryFeeCents?: number;      // lo que el cliente vio en el paso 2
  items: PriceItemInput[];
}
export interface OrderDto {
  id: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  address: { formattedAddress: string; referenceNote: string | null };
  items: PricedItem[];                  // reconstruido desde el snapshot
  createdAt: string;
  checkoutUrl?: string;                 // sólo Mercado Pago (Task 8)
}
```

Regla del envío, del diseño ("si subió, lo absorbe el local; si bajó, el cliente
paga menos"):
`deliveryFeeCents = quotedDeliveryFeeCents === undefined ? zona.deliveryFeeCents : min(quotedDeliveryFeeCents, zona.deliveryFeeCents)`

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-create.e2e-spec.ts
it('un pedido en efectivo queda esperando que la cocina lo acepte', async () => {
  const res = await request(server).post('/orders').set(auth(customerToken)).send({
    idempotencyKey: 'k-1', addressId, paymentMethod: 'cash',
    cashChangeForCents: 1000000, quotedDeliveryFeeCents: 150000,
    items: [{ sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] }],
  });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    status: 'pending_acceptance', paymentStatus: 'pending',
    subtotalCents: 720000, deliveryFeeCents: 150000, totalCents: 870000,
  });
  const [pago] = await dataSource.query(
    `select provider, status, cash_change_for_cents from payments where order_id = $1`, [res.body.id]);
  expect(pago).toMatchObject({ provider: 'cash', status: 'pending',
    cash_change_for_cents: 1000000 });
});

// Review Focus 1
it('el mismo idempotencyKey dos veces devuelve el mismo pedido', async () => {
  const body = { idempotencyKey: 'k-2', addressId, paymentMethod: 'cash',
    items: [{ sizeId: grande, crustId: comun, quantity: 1, halves: [{ productId: napolitana }] }] };
  const a = await request(server).post('/orders').set(auth(customerToken)).send(body);
  const b = await request(server).post('/orders').set(auth(customerToken)).send(body);
  expect(b.body.id).toBe(a.body.id);
  const filas = await dataSource.query(`select id from orders where idempotency_key = 'k-2'`);
  expect(filas).toHaveLength(1);
});

// Review Focus 3 — estos tres van en test/store.e2e-spec.ts (ver nota debajo
// del bloque de tests), no acá:
//
// it('con el local cerrado por horario el checkout se bloquea', async () => {
//   await seedHours({ ...horario que no cubre "ahora"... });
//   const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoValido('k-3'));
//   expect(res.status).toBe(409);
//   expect(res.body.message).toMatch(/cerrado/i);
// });
//
// it('con los pedidos pausados a mano el checkout se bloquea', async () => {
//   await setAcceptingOrders(false);
//   const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoValido('k-4'));
//   expect(res.status).toBe(409);
// });
//
// it('un subtotal por debajo del mínimo se rechaza', async () => {
//   await dataSource.query(`update store_settings set min_order_amount_cents = 5000000 where id = 1`);
//   const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoValido('k-5'));
//   expect(res.status).toBe(400);
//   expect(res.body.message).toMatch(/mínimo/i);
// });

// Review Focus 4
it('si la zona de la dirección salió más caro, se cobra el envío que vio el cliente', async () => {
  await dataSource.query(`update delivery_zones set delivery_fee_cents = 300000 where id = $1`, [zoneId]);
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('k-6'), quotedDeliveryFeeCents: 150000 });
  expect(res.body.deliveryFeeCents).toBe(150000);
});

it('si salió más barato, el cliente paga el más barato', async () => {
  await dataSource.query(`update delivery_zones set delivery_fee_cents = 100000 where id = $1`, [zoneId]);
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('k-7'), quotedDeliveryFeeCents: 150000 });
  expect(res.body.deliveryFeeCents).toBe(100000);
});

it('una dirección cuya zona quedó inactiva no puede pedir', async () => {
  await dataSource.query(`update delivery_zones set active = false where id = $1`, [zoneId]);
  const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoValido('k-8'));
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/área de reparto/i);
});

it('la dirección de otro usuario no se puede usar', async () => {
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('k-9'), addressId: direccionDeOtro });
  expect(res.status).toBe(404);
});

it('el pedido guarda snapshot: cambiar el catálogo después no lo altera', async () => {
  const res = await request(server).post('/orders').set(auth(customerToken)).send(pedidoValido('k-10'));
  await dataSource.query(`update product_sizes set base_price_cents = 999000
                          where product_id = $1 and size_id = $2`, [napolitana, grande]);
  await dataSource.query(`update products set name = 'Renombrada' where id = $1`, [napolitana]);
  const vuelto = await request(server).get(`/orders/${res.body.id}`).set(auth(customerToken));
  expect(vuelto.body.totalCents).toBe(res.body.totalCents);
  expect(vuelto.body.items[0].halves[0].productNameSnapshot).toBe('Napolitana');
});

it('no acepta un importe enviado por el cliente', async () => {
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('k-11'), totalCents: 1 });
  expect(res.body.totalCents).toBe(870000);
});
```

**Por qué tres tests van en otro archivo:** `store_settings` y `business_hours`
son filas/tablas globales de un solo local — el plan 1 ya tuvo una carrera real
entre specs de archivos distintos mutándolas en paralelo (workers default de
Jest) y la resolvió uniendo todo lo que las toca en `test/store.e2e-spec.ts`. Los
tres tests de arriba comentados ("cerrado por horario", "pausado a mano",
"debajo del mínimo") mutan esas mismas filas, así que agregan un describe nuevo
al final de `test/store.e2e-spec.ts` (p. ej. `'Checkout bloqueado por
configuración del local (e2e)'`), con su propio `beforeAll` que bootstrea
`AppModule` (ya incluye `OrdersModule` una vez commiteado este task) y crea
address/zona/cliente igual que el resto de este task. Reusan `seedHours` y
`setAcceptingOrders` si ese archivo ya los expone en un scope accesible, o los
redeclaran dentro del describe nuevo. El resto de los tests de este task (los
no comentados arriba) sí van en `orders-create.e2e-spec.ts`: no tocan ningún
recurso compartido entre archivos.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-create && npm test -- store.e2e-spec`
Expected: FAIL — `/orders` no existe.

- [ ] **Step 3: Implementar `OrdersService.createOrder`**

Todo en una sola transacción (`dataSource.transaction`), en este orden: resolver
la dirección del usuario (`user_id` del token; ajena o inexistente ⇒
`NotFoundException`), validar que su zona esté activa, validar local abierto
(`isOpenAt(new Date())`) y `accepting_orders` (⇒ `ConflictException`), pricear con
`PricingService`, validar `min_order_amount_cents` contra el subtotal, insertar
`orders` + `order_items` + `order_item_halves` + `order_item_modifiers` + la
primera fila de `order_status_history`, e insertar `payments`.

Idempotencia: insertar `orders` con `idempotency_key` y capturar la violación de
unique (código `23505`, ya hay precedente en `CatalogService`); ante colisión,
devolver el pedido existente de esa clave con 201 y sin tocar nada. El test exige
que la segunda llamada no cree ni una fila extra de `payments`.

Efectivo ⇒ `status = pending_acceptance`, `payments.status = pending`,
`cash_change_for_cents` del body (entero ≥ total o null; un valor menor al total
es `BadRequestException`). `expires_at` queda null: sólo expiran los
`pending_payment` (Task 11).

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- orders-create && npm test -- store.e2e-spec`
Expected: PASS en los dos archivos.

- [ ] **Step 5: Correr toda la suite**

Run: `npm test`
Expected: PASS — confirma que agregar un describe a `store.e2e-spec.ts` no
reintrodujo la carrera que el plan 1 cerró (correr dos o tres veces si hay
cualquier duda).

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/orders backend/src/app.module.ts backend/test/orders-create.e2e-spec.ts backend/test/store.e2e-spec.ts
git commit -m "feat(orders): creación de pedido en efectivo con snapshot e idempotencia"
```

---

### Task 5: Seguimiento del pedido para el cliente

**Files:**
- Modify: `backend/src/modules/orders/orders.controller.ts` (dos endpoints nuevos)
- Modify: `backend/src/modules/orders/orders.service.ts` (lectura desde snapshot)
- Test: `backend/test/orders-tracking.e2e-spec.ts`

**Interfaces:**
- Consumes: `OrderDto` y las entidades de Task 3/4.
- Produces: `GET /orders/mine`, `GET /orders/:id`,
  `OrdersService.findForUser(userId: string): Promise<OrderDto[]>` y
  `OrdersService.findByIdFor(orderId: string, requester: AccessTokenPayload): Promise<OrderDto>`.
  Task 9 reusa `findByIdFor` para devolver el pedido ya reconciliado.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-tracking.e2e-spec.ts
it('el dueño ve su pedido con el ETA de la zona y los items del snapshot', async () => {
  const res = await request(server).get(`/orders/${orderId}`).set(auth(customerToken));
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ etaMinMinutes: 30, etaMaxMinutes: 45 });
  expect(res.body.items[0].halves[0].productNameSnapshot).toBe('Napolitana');
  expect(res.body.address.formattedAddress).toBe('Av. Libertador 1234');
});

it('un pedido de otro cliente no se ve', async () => {
  await request(server).get(`/orders/${orderId}`).set(auth(otroClienteToken)).expect(404);
});

it('staff puede ver cualquier pedido', async () => {
  await request(server).get(`/orders/${orderId}`).set(auth(staffToken)).expect(200);
});

it('GET /orders/mine devuelve sólo los del token, más nuevo primero', async () => {
  const res = await request(server).get('/orders/mine').set(auth(customerToken));
  expect(res.body.map((o: OrderDto) => o.id)).toEqual([masNuevo, masViejo]);
});

it('un pedido esperando pago se informa como pendiente, nunca como pagado', async () => {
  const res = await request(server).get(`/orders/${pendingPaymentId}`).set(auth(customerToken));
  expect(res.body).toMatchObject({ status: 'pending_payment', paymentStatus: 'pending' });
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-tracking`
Expected: FAIL

- [ ] **Step 3: Implementar las lecturas**

Una consulta por pedido que trae `orders` + sus `order_items` + `halves` +
`modifiers` (tres queries con `where ... = any($1)` y armado en memoria, como
hace `CatalogService.getPublicCatalog`), **sin un solo join al catálogo**: ese es
el punto del snapshot y el test de Task 4 lo verifica. `etaMinMinutes` y
`etaMaxMinutes` salen de las columnas del pedido, no de `delivery_zones`
(la zona pudo cambiar su ETA después). Un pedido que no es del requester y cuyo
rol es `customer` ⇒ `NotFoundException` (no 403: no se le confirma a un cliente
que el id existe).

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- orders-tracking`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/orders backend/test/orders-tracking.e2e-spec.ts
git commit -m "feat(orders): seguimiento del pedido para el cliente"
```

---

### Task 6: Máquina de estados de cocina

**Files:**
- Create: `backend/src/modules/orders/order-state-machine.ts`
- Create: `backend/src/modules/orders/orders-admin.controller.ts`
- Modify: `backend/src/modules/orders/orders.service.ts` (`transition`)
- Test: `backend/test/orders-kitchen.e2e-spec.ts`

**Interfaces:**
- Consumes: `OrderStatus` (Task 3), `RolesGuard` y `@Roles` (plan 1).
- Produces: `GET /admin/orders`, `POST /admin/orders/:id/{accept,reject,ready,on-the-way,delivered}`,
  `canTransition(from: OrderStatus, to: OrderStatus): boolean`, y
  `OrdersService.transition(orderId: string, to: OrderStatus, changedBy: string | null): Promise<OrderDto>`.
  Task 9, 10 y 11 llaman a `transition` (con `changedBy = null` el webhook y el job).

Transiciones permitidas (nada más; el resto ⇒ 409):

```
pending_payment    → pending_acceptance | expired
pending_acceptance → accepted | rejected
accepted           → ready | cancelled
ready              → on_the_way | cancelled
on_the_way         → delivered | cancelled
```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-kitchen.e2e-spec.ts
it('el kanban no muestra pedidos esperando pago', async () => {
  const res = await request(server).get('/admin/orders').set(auth(staffToken));
  const ids = res.body.map((o: OrderDto) => o.id);
  expect(ids).toContain(pedidoEfectivoId);
  expect(ids).not.toContain(pendingPaymentId);
});

it('aceptar mueve el estado y queda registrado quién lo movió', async () => {
  await request(server).post(`/admin/orders/${pedidoEfectivoId}/accept`)
    .set(auth(staffToken)).expect(200);
  const hist = await dataSource.query(
    `select status, changed_by_user_id from order_status_history
     where order_id = $1 order by created_at asc`, [pedidoEfectivoId]);
  expect(hist.map((h: any) => h.status)).toEqual(['pending_acceptance', 'accepted']);
  expect(hist[1].changed_by_user_id).toBe(staffUserId);
});

it('recorre el camino completo hasta entregado', async () => {
  for (const paso of ['accept', 'ready', 'on-the-way', 'delivered']) {
    await request(server).post(`/admin/orders/${pedidoEfectivoId}/${paso}`)
      .set(auth(staffToken)).expect(200);
  }
  const [o] = await dataSource.query(`select status from orders where id = $1`, [pedidoEfectivoId]);
  expect(o.status).toBe('delivered');
});

it('una transición inválida responde 409 y no cambia nada', async () => {
  const res = await request(server).post(`/admin/orders/${entregadoId}/accept`).set(auth(staffToken));
  expect(res.status).toBe(409);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [entregadoId]);
  expect(o.status).toBe('delivered');
});

it('rechazar un pedido en efectivo lo deja rechazado', async () => {
  await request(server).post(`/admin/orders/${otroEfectivoId}/reject`).set(auth(staffToken)).expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [otroEfectivoId]);
  expect(o.status).toBe('rejected');
});

it('un cliente no puede mover pedidos', async () => {
  await request(server).post(`/admin/orders/${pedidoEfectivoId}/accept`)
    .set(auth(customerToken)).expect(403);
});

it('sin token es 401, no 403', async () => {
  await request(server).post(`/admin/orders/${pedidoEfectivoId}/accept`).expect(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-kitchen`
Expected: FAIL

- [ ] **Step 3: Implementar `order-state-machine.ts` y el controller**

`order-state-machine.ts` es un `Record<OrderStatus, OrderStatus[]>` y
`canTransition`, sin dependencias ni I/O.

`OrdersService.transition` corre en transacción con `select ... for update` sobre
la fila del pedido: lee el estado actual, consulta `canTransition` (⇒
`ConflictException` con el estado actual y el pedido), actualiza `orders.status`
e inserta la fila de `order_status_history`. Es el **único** camino por el que
cambia `orders.status` en todo el código.

`OrdersAdminController` con `@UseGuards(RolesGuard)` y
`@Roles(UserRole.ADMIN, UserRole.STAFF)` a nivel de clase — la matriz del diseño
da estas cinco acciones a ambos roles. `GET /admin/orders` filtra
`status != 'pending_payment'` y ordena por `created_at asc` (lo más viejo primero:
es una cola de cocina, no un feed).

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- orders-kitchen`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/orders backend/test/orders-kitchen.e2e-spec.ts
git commit -m "feat(orders): kanban de cocina y máquina de estados con historial"
```

---

### Task 7: Repartidor y cobro en efectivo

En el MVP las pantallas de repartidor no existen: `deliveries` la escribe el
dashboard (decisión del diseño, "Pantallas de repartidor → fase 2").

**Files:**
- Create: `backend/src/modules/orders/entities/rider.entity.ts`
- Create: `backend/src/modules/orders/entities/delivery.entity.ts`
- Create: `backend/src/database/migrations/<ts>-logistics.ts`
- Modify: `backend/src/modules/orders/orders-admin.controller.ts`
- Modify: `backend/src/modules/orders/orders.service.ts`
- Test: `backend/test/orders-delivery.e2e-spec.ts`

**Interfaces:**
- Consumes: `transition` (Task 6), `Payment` (Task 3).
- Produces: `POST /admin/orders/:id/assign-rider` (body `{ riderUserId }`),
  `POST /admin/orders/:id/cash-collected`; entidades `Rider` (`user_id`,
  `vehicle_type`, `available`) y `Delivery` (`order_id`, `rider_id`,
  `assigned_at`, `picked_up_at`, `delivered_at`).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-delivery.e2e-spec.ts
it('asignar un repartidor crea la fila de deliveries y lo guarda en el pedido', async () => {
  await request(server).post(`/admin/orders/${orderId}/assign-rider`)
    .set(auth(staffToken)).send({ riderUserId }).expect(200);
  const [d] = await dataSource.query(`select rider_id, assigned_at from deliveries where order_id = $1`, [orderId]);
  expect(d.rider_id).toBe(riderUserId);
  expect(d.assigned_at).not.toBeNull();
  const [o] = await dataSource.query(`select rider_id from orders where id = $1`, [orderId]);
  expect(o.rider_id).toBe(riderUserId);
});

it('marcar en camino sella picked_up_at y entregado sella delivered_at', async () => {
  await request(server).post(`/admin/orders/${orderId}/on-the-way`).set(auth(staffToken)).expect(200);
  await request(server).post(`/admin/orders/${orderId}/delivered`).set(auth(staffToken)).expect(200);
  const [d] = await dataSource.query(`select picked_up_at, delivered_at from deliveries where order_id = $1`, [orderId]);
  expect(d.picked_up_at).not.toBeNull();
  expect(d.delivered_at).not.toBeNull();
});

it('un usuario que no es repartidor no se puede asignar', async () => {
  const res = await request(server).post(`/admin/orders/${orderId}/assign-rider`)
    .set(auth(staffToken)).send({ riderUserId: customerUserId });
  expect(res.status).toBe(400);
});

it('marcar el efectivo como cobrado aprueba el pago', async () => {
  await request(server).post(`/admin/orders/${orderId}/cash-collected`).set(auth(staffToken)).expect(200);
  const [p] = await dataSource.query(`select status from payments where order_id = $1`, [orderId]);
  expect(p.status).toBe('approved');
});

it('no se puede marcar cobrado un pedido de Mercado Pago', async () => {
  const res = await request(server).post(`/admin/orders/${orderMpId}/cash-collected`).set(auth(staffToken));
  expect(res.status).toBe(400);
});

it('un cliente no puede asignar repartidor ni marcar cobrado', async () => {
  await request(server).post(`/admin/orders/${orderId}/assign-rider`)
    .set(auth(customerToken)).send({ riderUserId }).expect(403);
  await request(server).post(`/admin/orders/${orderId}/cash-collected`)
    .set(auth(customerToken)).expect(403);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-delivery`
Expected: FAIL

- [ ] **Step 3: Escribir las entidades y generar la migración**

Run: `npm run migration:generate -- src/database/migrations/logistics`
`riders.user_id` es PK y FK a `users`; `deliveries.order_id` es unique (un pedido
tiene a lo sumo un reparto).

- [ ] **Step 4: Implementar los dos endpoints**

`assign-rider` valida que exista la fila en `riders` (⇒ `BadRequestException`),
hace `upsert` en `deliveries` por `order_id` y setea `orders.rider_id`.
`on-the-way` y `delivered` siguen llamando a `transition` y además sellan
`picked_up_at`/`delivered_at` en `deliveries` si hay fila (un pedido sin
repartidor asignado se puede entregar igual: lo retira el propio dueño del
local).
`cash-collected` exige `payments.provider = 'cash'` (⇒ `BadRequestException`) y
pasa el pago a `approved`; no toca `orders.status`.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- orders-delivery`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/orders-delivery.e2e-spec.ts
git commit -m "feat(orders): asignación de repartidor y cobro en efectivo desde el dashboard"
```

---

### Task 8: Preferencia de Mercado Pago

**Files:**
- Create: `backend/src/modules/payments/mercado-pago.client.ts`
- Create: `backend/src/modules/payments/mercado-pago.module.ts`
- Create: `backend/src/modules/payments/payments.module.ts`
- Modify: `backend/src/config/env.ts` (`MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `APP_DEEP_LINK_BASE`)
- Modify: `backend/.env.example`
- Modify: `backend/src/modules/orders/orders.module.ts` (importar `MercadoPagoModule`)
- Modify: `backend/src/modules/orders/orders.service.ts` (camino Mercado Pago)
- Test: `backend/test/orders-mercadopago.e2e-spec.ts`

**Interfaces:**
- Consumes: `createOrder` (Task 4).
- Produces el puerto que Task 9 y Task 10 también usan, con el token de
  inyección que los tests sobreescriben (mismo patrón que `GOOGLE_OAUTH_CLIENT`):

**Decisión de wiring (por qué hay un módulo nuevo acá):** `OrdersService`
necesita el cliente de Mercado Pago (este task) y, más adelante,
`PaymentsService` necesita `OrdersService.transition` (Task 9) — un ciclo
real entre `OrdersModule` y `PaymentsModule`. Para la mitad de ese ciclo que
resuelve este task, el cliente de MP sale de un tercer módulo chico,
`MercadoPagoModule` (sólo provee y exporta `MERCADO_PAGO_CLIENT`; no importa
ni a `OrdersModule` ni a `PaymentsModule`), que tanto `OrdersModule` como
`PaymentsModule` importan directamente. Así `OrdersModule` nunca necesita
importar `PaymentsModule` para esto. La otra mitad del ciclo (Task 9) se
resuelve con `forwardRef`, documentado ahí.

```ts
export const MERCADO_PAGO_CLIENT = 'MERCADO_PAGO_CLIENT';

export interface MercadoPagoPreference { id: string; initPoint: string }
export interface MercadoPagoPayment {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'refunded' | 'cancelled';
  externalReference: string;
  amountCents: number;
}
export interface MercadoPagoClient {
  createPreference(input: {
    orderId: string; totalCents: number; description: string;
  }): Promise<MercadoPagoPreference>;
  getPayment(mpPaymentId: string): Promise<MercadoPagoPayment>;
  findPaymentByExternalReference(orderId: string): Promise<MercadoPagoPayment | null>;
  refund(input: {
    mpPaymentId: string; amountCents: number; idempotencyKey: string;
  }): Promise<{ id: string; status: 'approved' | 'pending' | 'rejected' }>;
}
```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-mercadopago.e2e-spec.ts
it('un pedido de Mercado Pago queda esperando pago y devuelve el link de checkout', async () => {
  createPreference.mockResolvedValue({ id: 'pref-1', initPoint: 'https://mp/checkout/pref-1' });
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('mp-1'), paymentMethod: 'mercadopago' });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ status: 'pending_payment', checkoutUrl: 'https://mp/checkout/pref-1' });
  expect(createPreference).toHaveBeenCalledWith(
    expect.objectContaining({ orderId: res.body.id, totalCents: 870000 }));
});

it('expira a los 30 minutos de creado', async () => {
  createPreference.mockResolvedValue({ id: 'pref-2', initPoint: 'https://mp/x' });
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('mp-2'), paymentMethod: 'mercadopago' });
  const [o] = await dataSource.query(
    `select expires_at - created_at as ventana from orders where id = $1`, [res.body.id]);
  expect(o.ventana).toMatchObject({ minutes: 30 });
});

it('si Mercado Pago falla, no queda ningún pedido a medio crear', async () => {
  createPreference.mockRejectedValue(new Error('MP caído'));
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('mp-3'), paymentMethod: 'mercadopago' });
  expect(res.status).toBe(502);
  const filas = await dataSource.query(`select id from orders where idempotency_key = 'mp-3'`);
  expect(filas).toHaveLength(0);
});

it('un pedido de Mercado Pago no acepta vuelto de efectivo', async () => {
  const res = await request(server).post('/orders').set(auth(customerToken))
    .send({ ...pedidoValido('mp-4'), paymentMethod: 'mercadopago', cashChangeForCents: 500000 });
  expect(res.status).toBe(400);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-mercadopago`
Expected: FAIL

- [ ] **Step 3: Implementar el cliente HTTP y el camino Mercado Pago**

`mercado-pago.client.ts` exporta el token, la interfaz y
`MercadoPagoHttpClient implements MercadoPagoClient` sobre `fetch` nativo contra
`https://api.mercadopago.com`, con `Authorization: Bearer ${MP_ACCESS_TOKEN}`. No
se agrega el SDK de MP: el `X-Idempotency-Key` del reembolso (Task 10) tiene que
ser explícito y auditable, y la superficie que usamos son cuatro llamadas.
`createPreference` manda `external_reference = orderId`,
`notification_url = ${PUBLIC_BASE_URL}/payments/mercadopago/webhook`,
`back_urls` apuntando a `${APP_DEEP_LINK_BASE}/${orderId}` y los montos en pesos
(`totalCents / 100`): MP factura en unidades, no en centavos; la conversión vive
sólo en este archivo.

`mercado-pago.module.ts` es un `@Module` minúsculo: `providers: [{ provide:
MERCADO_PAGO_CLIENT, useClass: MercadoPagoHttpClient }]`,
`exports: [MERCADO_PAGO_CLIENT]`, sin `imports`. `payments.module.ts` lo
importa (lo va a necesitar `PaymentsService` en Task 9/10) y también lo
importa `orders.module.ts` (modificado en este task), así `OrdersService`
inyecta `@Inject(MERCADO_PAGO_CLIENT) private readonly mercadoPago:
MercadoPagoClient` sin que `OrdersModule` dependa de `PaymentsModule`.

En `createOrder`, el camino Mercado Pago inserta el pedido con
`status = pending_payment` y `expires_at = created_at + interval '30 minutes'`,
y pide la preferencia **dentro** de la transacción: si MP falla, hace rollback y
levanta `BadGatewayException` (502), que es lo que afirma el test. `payments`
queda con `provider = mercadopago`, `status = pending`, `mp_payment_id` null
(todavía no hay pago, hay preferencia).

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- orders-mercadopago`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/.env.example backend/test/orders-mercadopago.e2e-spec.ts
git commit -m "feat(payments): preferencia de Checkout Pro y pedido en estado pending_payment"
```

---

### Task 9: Webhook y confirmación de pago

El segundo test no negociable del diseño. Acá se decide que nadie pueda
declararse pagado solo.

**Files:**
- Create: `backend/src/modules/payments/mercado-pago.signature.ts`
- Create: `backend/src/modules/payments/payments.service.ts`
- Create: `backend/src/modules/payments/payments.controller.ts`
- Modify: `backend/src/modules/payments/payments.module.ts` (agregar `PaymentsService`, `PaymentsController`, importar `OrdersModule`, exportar `PaymentsService`)
- Modify: `backend/src/app.module.ts` (importar `PaymentsModule`)
- Test: `backend/test/payments-webhook.e2e-spec.ts`

**Interfaces:**
- Consumes: `MercadoPagoClient` (Task 8), `OrdersService.transition` y
  `OrdersService.findByIdFor` (Task 6/5).
- Produces: `POST /payments/mercadopago/webhook` (público, sin JWT),
  `POST /orders/:id/payment/sync` (cliente dueño del pedido),
  `PaymentsService.confirmFromProvider(orderId: string): Promise<PaymentStatus>`,
  y `verifyWebhookSignature(input: { dataId: string; requestId: string | undefined; signatureHeader: string | undefined; secret: string }): boolean`.

**Decisión de wiring (continúa la de Task 8):** `PaymentsModule` importa
`OrdersModule` para usar `OrdersService`, pero `OrdersModule` va a necesitar
importar `PaymentsModule` de vuelta en Task 10 (el admin de pedidos
reembolsa al cancelar/rechazar) — un ciclo real entre ambos dominios, no un
error de diseño. Se resuelve con `forwardRef`, en los dos lados: acá,
`payments.module.ts` importa `forwardRef(() => OrdersModule)` (dejarlo así
desde este task, no esperar a Task 10, porque NestJS exige `forwardRef` en
ambos extremos de un ciclo o no alcanza con arreglarlo de un solo lado) y
`PaymentsService` inyecta `@Inject(forwardRef(() => OrdersService))
private readonly orders: OrdersService`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/payments-webhook.e2e-spec.ts
it('un webhook válido aprueba el pago y manda el pedido a la cocina', async () => {
  getPayment.mockResolvedValue({ id: 'mp-pay-1', status: 'approved',
    externalReference: orderId, amountCents: 870000 });
  await request(server).post('/payments/mercadopago/webhook')
    .set(firmaValida('mp-pay-1')).send({ type: 'payment', data: { id: 'mp-pay-1' } })
    .expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
  expect(o.status).toBe('pending_acceptance');
  const [p] = await dataSource.query(`select status, mp_payment_id from payments where order_id = $1`, [orderId]);
  expect(p).toMatchObject({ status: 'approved', mp_payment_id: 'mp-pay-1' });
});

// Review Focus 2
it('el mismo webhook entregado dos veces deja un solo cambio de estado', async () => {
  getPayment.mockResolvedValue({ id: 'mp-pay-2', status: 'approved',
    externalReference: orderId, amountCents: 870000 });
  const entrega = () => request(server).post('/payments/mercadopago/webhook')
    .set(firmaValida('mp-pay-2')).send({ type: 'payment', data: { id: 'mp-pay-2' } });
  await entrega();
  await entrega();
  const hist = await dataSource.query(
    `select status from order_status_history where order_id = $1 and status = 'pending_acceptance'`, [orderId]);
  expect(hist).toHaveLength(1);
});

// Review Focus 2
it('no se cree el body: si la API dice pending, no aprueba nada', async () => {
  getPayment.mockResolvedValue({ id: 'mp-pay-3', status: 'pending',
    externalReference: orderId, amountCents: 870000 });
  await request(server).post('/payments/mercadopago/webhook')
    .set(firmaValida('mp-pay-3'))
    .send({ type: 'payment', data: { id: 'mp-pay-3' }, status: 'approved' })
    .expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
  expect(o.status).toBe('pending_payment');
});

it('una firma inválida se rechaza con 401 y no consulta a MP', async () => {
  await request(server).post('/payments/mercadopago/webhook')
    .set({ 'x-signature': 'ts=1,v1=basura', 'x-request-id': 'r-1' })
    .send({ type: 'payment', data: { id: 'mp-pay-4' } })
    .expect(401);
  expect(getPayment).not.toHaveBeenCalled();
});

it('un pago rechazado deja el pedido esperando pago, no en la cocina', async () => {
  getPayment.mockResolvedValue({ id: 'mp-pay-5', status: 'rejected',
    externalReference: orderId, amountCents: 870000 });
  await request(server).post('/payments/mercadopago/webhook')
    .set(firmaValida('mp-pay-5')).send({ type: 'payment', data: { id: 'mp-pay-5' } }).expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderId]);
  expect(o.status).toBe('pending_payment');
});

it('cada entrega queda registrada en payment_events', async () => {
  const eventos = await dataSource.query(
    `select processed from payment_events where payment_id = $1`, [paymentId]);
  expect(eventos.length).toBeGreaterThan(0);
  expect(eventos.every((e: any) => e.processed === true)).toBe(true);
});

it('el cliente que volvió de MP sin webhook puede sincronizar su pago', async () => {
  findPaymentByExternalReference.mockResolvedValue({ id: 'mp-pay-6', status: 'approved',
    externalReference: orderId, amountCents: 870000 });
  const res = await request(server).post(`/orders/${orderId}/payment/sync`).set(auth(customerToken));
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ status: 'pending_acceptance', paymentStatus: 'approved' });
});

it('el sync de un pedido ajeno no existe para ese cliente', async () => {
  await request(server).post(`/orders/${orderId}/payment/sync`).set(auth(otroClienteToken)).expect(404);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- payments-webhook`
Expected: FAIL

- [ ] **Step 3: Implementar la validación de firma**

`mercado-pago.signature.ts` arma el manifest
`id:<data.id>;request-id:<x-request-id>;ts:<ts>;` y compara el `v1` del header
`x-signature` (formato `ts=...,v1=...`) con un HMAC-SHA256 del manifest usando
`MP_WEBHOOK_SECRET`, con `crypto.timingSafeEqual`. Verificar el formato exacto
contra la doc vigente de notificaciones de Mercado Pago antes de dar el paso por
cerrado: si MP cambió el manifest, el test de firma válida es el que lo detecta.

- [ ] **Step 4: Implementar `PaymentsService.confirmFromProvider`**

Flujo, en una transacción con `select ... for update` sobre la fila de `payments`:
insertar el evento en `payment_events` (`raw_payload`, `processed = false`),
pedirle el estado autoritativo a MP (`getPayment`, o
`findPaymentByExternalReference` en el sync), y recién entonces decidir. Si el
estado de MP es igual al guardado, no hace nada más que marcar el evento
procesado — eso es lo que vuelve idempotente la segunda entrega, sin depender de
deduplicar notificaciones. Si cambió a `approved`, actualiza `payments` y llama a
`transition(orderId, PENDING_ACCEPTANCE, null)`; `rejected` actualiza el pago y
deja el pedido donde está (el cliente puede reintentar hasta que expire).

El webhook responde 200 incluso cuando no hay nada que hacer: un 500 hace que MP
reintente para siempre. Un `data.id` que no corresponde a ningún pedido nuestro
se registra y se responde 200 sin tocar nada.

`POST /orders/:id/payment/sync` en `PaymentsController` primero resuelve el
pedido con `this.orders.findByIdFor(orderId, request.user)` (ajeno ⇒
`NotFoundException`, mismo criterio de visibilidad que Task 5) y recién
después llama a `confirmFromProvider`, que para este camino usa
`findPaymentByExternalReference` en lugar de `getPayment` (todavía no hay
`mp_payment_id` guardado). Devuelve el pedido ya reconciliado
(`OrdersService.findByIdFor` de nuevo, después de confirmar).

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- payments-webhook`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/payments backend/src/app.module.ts backend/test/payments-webhook.e2e-spec.ts
git commit -m "feat(payments): webhook idempotente con firma y confirmación contra la API de MP"
```

---

### Task 10: Reembolso al cancelar o rechazar un pedido pago

Tercer test no negociable. El diseño pone el reembolso en el MVP porque "cancelar
un pedido pago va a pasar desde la primera semana".

**Files:**
- Modify: `backend/src/modules/payments/payments.service.ts` (`refundOrder`)
- Modify: `backend/src/modules/orders/orders-admin.controller.ts` (`cancel`, y el
  `reject` que ya existe desde Task 6, para disparar el reembolso)
- Modify: `backend/src/modules/orders/orders.module.ts` (importar `PaymentsModule`)
- Test: `backend/test/payments-refund.e2e-spec.ts`

**Interfaces:**
- Consumes: `MercadoPagoClient.refund` (Task 8), `transition` (Task 6),
  `PaymentsService` exportado por `PaymentsModule` (Task 9).
- Produces: `POST /admin/orders/:id/cancel` (body `{ reason }`, sólo `admin`) y
  `PaymentsService.refundOrder(orderId: string, reason: string, createdBy: string | null): Promise<void>`.

**Decisión de wiring (cierra el ciclo de Task 8/9):** `orders.module.ts`
importa `forwardRef(() => PaymentsModule)` (recíproco del `forwardRef` que
`payments.module.ts` ya tiene sobre `OrdersModule` desde Task 9).
`OrdersAdminController` (vive en `OrdersModule`) inyecta `PaymentsService`
normal, sin `forwardRef` en el constructor: el `forwardRef` sólo hace falta
donde el ciclo de módulos se cierra (los dos `imports`) y donde una clase
inyecta algo de un módulo que todavía se está resolviendo; un controller no
participa de ese ciclo de clases, sólo el `OrdersService ↔ PaymentsService`
si en algún lugar se inyectaran entre sí — cosa que este task evita a
propósito poniendo la orquestación en el controller: `OrdersService` nunca
inyecta `PaymentsService`, ni al revés. `cancel` y `reject` llaman primero a
`PaymentsService.refundOrder` (si corresponde) y recién después a
`OrdersService.transition(...)`, nunca al revés — un `cancelled`/`rejected`
con la plata todavía en MP es el anti-objetivo del diseño.

Decisión que el diseño deja abierta y que este plan cierra: la matriz de permisos
da "cancelar pedido pago / reembolsar" sólo a `admin`, pero "aceptar / rechazar"
también a `staff`. Si `staff` rechaza un pedido de Mercado Pago ya aprobado, el
reembolso se dispara igual, como **consecuencia** del rechazo y no como una
facultad de `staff`: la alternativa (bloquear el rechazo hasta que aparezca un
admin) deja a la cocina sin salida a la madrugada con la plata ya cobrada. La
fila de `refunds` queda con `created_by` del usuario que rechazó.

Idempotencia: `refunds.idempotency_key = 'refund:' + orderId`, con unique en la
columna (Task 3). El mismo valor se manda como `X-Idempotency-Key` a MP, así un
reintento devuelve el mismo reembolso del lado de MP y choca contra el unique
del nuestro.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/payments-refund.e2e-spec.ts
it('admin cancela un pedido pago y se devuelve la plata', async () => {
  refund.mockResolvedValue({ id: 'mp-ref-1', status: 'approved' });
  await request(server).post(`/admin/orders/${orderPagoId}/cancel`)
    .set(auth(adminToken)).send({ reason: 'Sin stock de muzzarella' }).expect(200);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [orderPagoId]);
  expect(o.status).toBe('cancelled');
  const [r] = await dataSource.query(`select amount_cents, status, idempotency_key, reason
                                      from refunds where payment_id = $1`, [paymentId]);
  expect(r).toMatchObject({ amount_cents: 870000, status: 'approved',
    idempotency_key: `refund:${orderPagoId}`, reason: 'Sin stock de muzzarella' });
  const [p] = await dataSource.query(`select status from payments where id = $1`, [paymentId]);
  expect(p.status).toBe('refunded');
  expect(refund).toHaveBeenCalledWith(expect.objectContaining({
    mpPaymentId: 'mp-pay-1', amountCents: 870000,
    idempotencyKey: `refund:${orderPagoId}` }));
});

// Review Focus 5
it('cancelar dos veces no reembolsa dos veces', async () => {
  refund.mockResolvedValue({ id: 'mp-ref-2', status: 'approved' });
  await request(server).post(`/admin/orders/${orderPagoId}/cancel`)
    .set(auth(adminToken)).send({ reason: 'x' });
  const segundo = await request(server).post(`/admin/orders/${orderPagoId}/cancel`)
    .set(auth(adminToken)).send({ reason: 'x' });
  expect(segundo.status).toBe(409);
  expect(refund).toHaveBeenCalledTimes(1);
  const filas = await dataSource.query(`select id from refunds where payment_id = $1`, [paymentId]);
  expect(filas).toHaveLength(1);
});

// Review Focus 5
it('rechazar un pedido de MP ya pagado también devuelve la plata, una sola vez', async () => {
  refund.mockResolvedValue({ id: 'mp-ref-3', status: 'approved' });
  await request(server).post(`/admin/orders/${otroPagoId}/reject`).set(auth(staffToken)).expect(200);
  await request(server).post(`/admin/orders/${otroPagoId}/reject`).set(auth(staffToken)).expect(409);
  expect(refund).toHaveBeenCalledTimes(1);
  const [r] = await dataSource.query(`select created_by from refunds where payment_id = $1`, [otroPaymentId]);
  expect(r.created_by).toBe(staffUserId);
});

it('staff no puede cancelar un pedido', async () => {
  await request(server).post(`/admin/orders/${orderPagoId}/cancel`)
    .set(auth(staffToken)).send({ reason: 'x' }).expect(403);
});

it('cancelar un pedido en efectivo no llama a Mercado Pago', async () => {
  await request(server).post(`/admin/orders/${orderEfectivoId}/cancel`)
    .set(auth(adminToken)).send({ reason: 'x' }).expect(200);
  expect(refund).not.toHaveBeenCalled();
  const filas = await dataSource.query(`select id from refunds`);
  expect(filas).toHaveLength(0);
});

it('si MP rechaza el reembolso, el pedido no queda cancelado', async () => {
  refund.mockRejectedValue(new Error('MP caído'));
  const res = await request(server).post(`/admin/orders/${terceroPagoId}/cancel`)
    .set(auth(adminToken)).send({ reason: 'x' });
  expect(res.status).toBe(502);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [terceroPagoId]);
  expect(o.status).not.toBe('cancelled');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- payments-refund`
Expected: FAIL

- [ ] **Step 3: Implementar `refundOrder` y el cancel**

`refundOrder` corre en transacción: `select ... for update` del pago, salir si ya
está `refunded` (⇒ `ConflictException`, que es el 409 del test), insertar
`refunds` con la clave determinística, llamar a `MercadoPagoClient.refund`, y
según la respuesta pasar `payments.status` a `refunded`. Un error de MP hace
rollback y levanta `BadGatewayException`: el test exige que el pedido no quede
cancelado si la plata no volvió.

`cancel` (sólo `@Roles(UserRole.ADMIN)`, que es la excepción de rol dentro de
`OrdersAdminController`) reembolsa primero y recién después llama a
`transition(..., CANCELLED, userId)`; el orden importa, porque un `cancelled` con
la plata en el limbo es justo el anti-objetivo del diseño. Para un pedido en
efectivo o con pago `pending`, cancela sin tocar MP.

En `reject`, si el pago del pedido es de Mercado Pago y está `approved`, llamar a
`refundOrder` antes de la transición, con `createdBy` del usuario que rechaza.

`OrdersAdminController` pasa a inyectar `PaymentsService` en su constructor
(provisto por `PaymentsModule`, que `OrdersModule` ya importa desde este
task) además del `OrdersService` que ya tenía desde Task 6.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- payments-refund`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src backend/test/payments-refund.e2e-spec.ts
git commit -m "feat(payments): reembolso idempotente al cancelar o rechazar un pedido pago"
```

---

### Task 11: Expiración de los pagos pendientes

"Un `pending_payment` expira a los 30 minutos por un job programado. Nada queda
colgado para siempre."

**Files:**
- Create: `backend/src/modules/orders/order-expiry.service.ts`
- Modify: `backend/package.json` (`@nestjs/schedule`)
- Modify: `backend/src/app.module.ts` (`ScheduleModule.forRoot()`)
- Modify: `backend/src/modules/orders/orders.module.ts`
- Test: `backend/test/orders-expiry.e2e-spec.ts`

**Interfaces:**
- Consumes: `transition` (Task 6).
- Produces: `OrderExpiryService.expireStalePendingPayments(now: Date): Promise<number>`
  (devuelve cuántos expiró) y un `@Cron('*/5 * * * *')` que la llama. El test
  llama al método directo, nunca al cron: el reloj del job no se testea.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-expiry.e2e-spec.ts
it('expira un pedido cuyo plazo de pago venció', async () => {
  const cuantos = await expiry.expireStalePendingPayments(new Date());
  expect(cuantos).toBe(1);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [vencidoId]);
  expect(o.status).toBe('expired');
  const hist = await dataSource.query(
    `select status, changed_by_user_id from order_status_history
     where order_id = $1 order by created_at desc limit 1`, [vencidoId]);
  expect(hist[0]).toMatchObject({ status: 'expired', changed_by_user_id: null });
});

it('no toca un pedido cuyo plazo sigue vigente', async () => {
  await expiry.expireStalePendingPayments(new Date());
  const [o] = await dataSource.query(`select status from orders where id = $1`, [vigenteId]);
  expect(o.status).toBe('pending_payment');
});

it('no expira un pedido que ya se pagó justo antes del corte', async () => {
  await dataSource.query(`update orders set status = 'pending_acceptance' where id = $1`, [vencidoId]);
  const cuantos = await expiry.expireStalePendingPayments(new Date());
  expect(cuantos).toBe(0);
  const [o] = await dataSource.query(`select status from orders where id = $1`, [vencidoId]);
  expect(o.status).toBe('pending_acceptance');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-expiry`
Expected: FAIL

- [ ] **Step 3: Implementar `expireStalePendingPayments`**

Selecciona los ids con `status = 'pending_payment' and expires_at <= $1` y llama
a `transition(id, EXPIRED, null)` uno por uno: así cada expiración pasa por la
misma máquina de estados y deja su fila de historial. Como `transition` toma la
fila con `for update` y revalida el estado, un webhook que aprueba el pago en el
mismo instante gana o pierde la carrera pero nunca deja un pedido pago y
expirado a la vez — el tercer test es exactamente ese caso.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npm test -- orders-expiry`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/package.json backend/src backend/test/orders-expiry.e2e-spec.ts
git commit -m "feat(orders): expiración de pedidos con pago pendiente a los 30 minutos"
```

---

### Task 12: Tablas de marketing, stock y finanzas

"Las tablas de stock, finanzas y marketing se crean desde el día uno para no
migrar después; lo que se posterga son las features que las consumen." Este plan
crea las tablas y nada más: no hay endpoints ni servicios acá.

**Files:**
- Create: `backend/src/modules/promotions/entities/{promotion,coupon,coupon-redemption}.entity.ts`
- Create: `backend/src/modules/promotions/entities/{loyalty-stamp-event,loyalty-reward,loyalty-redemption}.entity.ts`
- Create: `backend/src/modules/inventory/entities/stock-movement.entity.ts`
- Create: `backend/src/modules/finance/entities/expense.entity.ts`
- Create: `backend/src/database/migrations/<ts>-marketing-stock-finance.ts`
- Test: `backend/test/migrations-phase2.e2e-spec.ts`

**Interfaces:**
- Consumes: `User`, `Order`, `Ingredient`.
- Produces: sólo tablas. Ningún módulo de Nest las registra todavía; las
  entidades existen para que `migration:generate` las tome y para que la fase 2
  no tenga que migrar.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/migrations-phase2.e2e-spec.ts
it('crea las tablas de marketing, stock y finanzas', async () => {
  const names = (await dataSource.query(
    `select table_name from information_schema.tables where table_schema='public'`
  )).map((t: any) => t.table_name);
  expect(names).toEqual(expect.arrayContaining([
    'promotions', 'coupons', 'coupon_redemptions', 'loyalty_stamp_events',
    'loyalty_rewards', 'loyalty_redemptions', 'stock_movements', 'expenses',
  ]));
});

it('las ventanas de promoción son time, para poder cruzar medianoche', async () => {
  const cols = await dataSource.query(
    `select column_name, data_type from information_schema.columns
     where table_name='promotions' and column_name in ('start_time','end_time')`);
  expect(cols).toHaveLength(2);
  for (const c of cols) expect(c.data_type).toBe('time without time zone');
});

it('el dinero de cupones, premios y gastos también va en centavos enteros', async () => {
  const cols = await dataSource.query(
    `select table_name, data_type from information_schema.columns
     where table_schema='public' and column_name like '%_cents'
       and table_name in ('coupons','expenses')`);
  expect(cols.length).toBeGreaterThan(0);
  for (const c of cols) expect(c.data_type).toBe('integer');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- migrations-phase2`
Expected: FAIL

- [ ] **Step 3: Escribir las entidades**

Columnas según el diseño. `promotions`: `discount_type`, `discount_value`,
`days_of_week` (array de smallint), `start_time`/`end_time` como `time`,
`active`. `coupons`: `code` unique, `discount_type` (`percent | fixed`),
`discount_value`, `max_discount_amount_cents`, `min_order_amount_cents`,
`usage_limit_per_user`, `usage_limit_total`, `valid_from`, `valid_to`, `active`.
`stock_movements.type`: `purchase | waste | adjustment | consumption`.
`expenses`: `category`, `amount_cents`, `description`, `date`.
Los enums de Postgres se nombran igual que la columna
(`promotion_discount_type`, `stock_movement_type`), siguiendo a `user_role`.

- [ ] **Step 4: Generar y correr la migración**

Run: `npm run migration:generate -- src/database/migrations/marketing-stock-finance && npm run migration:run`

- [ ] **Step 5: Correr toda la suite**

Run: `npm test`
Expected: PASS — las 20+ suites, varias corridas seguidas, sin flake (el plan 1
dejó documentado que las specs que comparten un recurso global van en un solo
archivo; si una spec nueva de este plan toca `store_settings` o
`business_hours`, va en `test/store.e2e-spec.ts`, no en un archivo propio).

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/migrations-phase2.e2e-spec.ts
git commit -m "feat(backend): tablas de marketing, stock y finanzas para la fase 2"
```

---

### Task 13: Calificación rápida del pedido entregado

Paso 13 del flujo del cliente ("Confirmación de entrega + calificación rápida").
El esquema del diseño no define tabla para esto, así que la decide este plan:
`order_ratings`, una fila por pedido (`order_id` unique), `stars` 1–5 y un
comentario opcional. Se guarda el `user_id` para no depender del pedido a la hora
de leer calificaciones por cliente en la fase 2.

**Files:**
- Create: `backend/src/modules/orders/entities/order-rating.entity.ts`
- Create: `backend/src/database/migrations/<ts>-order-ratings.ts`
- Modify: `backend/src/modules/orders/orders.controller.ts`
- Modify: `backend/src/modules/orders/orders.service.ts`
- Test: `backend/test/orders-rating.e2e-spec.ts`

**Interfaces:**
- Consumes: `Order` (Task 3), `findByIdFor` (Task 5).
- Produces: `POST /orders/:id/rating` (body `{ stars, comment? }`) y
  `OrdersService.rateOrder(orderId: string, userId: string, stars: number, comment: string | null): Promise<void>`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/orders-rating.e2e-spec.ts
it('el dueño califica su pedido entregado', async () => {
  const res = await request(server).post(`/orders/${entregadoId}/rating`)
    .set(auth(customerToken)).send({ stars: 5, comment: 'Llegó caliente' });
  expect(res.status).toBe(201);
  const [r] = await dataSource.query(
    `select stars, comment, user_id from order_ratings where order_id = $1`, [entregadoId]);
  expect(r).toMatchObject({ stars: 5, comment: 'Llegó caliente', user_id: customerUserId });
});

it('no se puede calificar dos veces el mismo pedido', async () => {
  await request(server).post(`/orders/${entregadoId}/rating`)
    .set(auth(customerToken)).send({ stars: 4 });
  const segundo = await request(server).post(`/orders/${entregadoId}/rating`)
    .set(auth(customerToken)).send({ stars: 1 });
  expect(segundo.status).toBe(409);
  const filas = await dataSource.query(`select id from order_ratings where order_id = $1`, [entregadoId]);
  expect(filas).toHaveLength(1);
});

it('no se puede calificar un pedido que todavía no se entregó', async () => {
  const res = await request(server).post(`/orders/${enCaminoId}/rating`)
    .set(auth(customerToken)).send({ stars: 5 });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/entregado/i);
});

it('un pedido ajeno no se puede calificar', async () => {
  await request(server).post(`/orders/${entregadoId}/rating`)
    .set(auth(otroClienteToken)).send({ stars: 5 }).expect(404);
});

it.each([0, 6, 2.5])('rechaza %s estrellas', async (stars) => {
  const res = await request(server).post(`/orders/${otroEntregadoId}/rating`)
    .set(auth(customerToken)).send({ stars });
  expect(res.status).toBe(400);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npm test -- orders-rating`
Expected: FAIL

- [ ] **Step 3: Escribir la entidad y generar la migración**

Run: `npm run migration:generate -- src/database/migrations/order-ratings && npm run migration:run`
`order_id` unique con FK `ON DELETE CASCADE`; `stars` `smallint` con CHECK
`stars between 1 and 5` (la base también lo exige, no sólo el controller).

- [ ] **Step 4: Implementar `rateOrder`**

Resuelve el pedido con la misma regla de visibilidad de Task 5 (ajeno ⇒
`NotFoundException`), exige `status = delivered` (⇒ `BadRequestException`) y
`stars` entero entre 1 y 5. La segunda calificación choca contra el unique de
`order_id` y se traduce a `ConflictException` capturando el código `23505`,
igual que la idempotencia de Task 4.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npm test -- orders-rating`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add backend/src backend/test/orders-rating.e2e-spec.ts
git commit -m "feat(orders): calificación rápida del pedido entregado"
```
