# Marketing (promos, cupones, combos, sellos) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el dueño venda con promociones por día/horario, cupones, combos a precio fijo y sellos de fidelidad, y que el cliente vea antes de pagar el descuento exacto que se le va a cobrar.

**Architecture:** Approach A del design doc: un módulo `promotions` con su propio evaluador de descuentos; `PricingService` queda intacto y sigue recibiendo `discountTotalCents` ya calculado. Los combos viven en `catalog` y se expanden a líneas reales de pedido con el precio fijo repartido por unidad. `OrdersService` orquesta: expandir combos → preciar → evaluar descuento → armar total, y comparte ese orquestador entre `POST /orders/quote` y `POST /orders`.

**Tech Stack:** NestJS 11 + Fastify, TypeORM (entidades y migraciones), PostgreSQL, luxon, `node:crypto` (HMAC), Jest (`*.e2e-spec.ts`), zod (`config/env.ts`).

**Spec:** `docs/superpowers/specs/2026-12-07-marketing-design.md` (padre: `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`)

## Global Constraints

- Plata en centavos enteros, columnas `*_cents`. Nunca float. Nunca `parseFloat` sobre un monto.
- Lógica de negocio con SQL parametrizado crudo (`manager.query` / `dataSource.query`), nunca repositorios de TypeORM. Excepción existente y deliberada: `storeSettingsRepo` en `OrdersService` (ver el comentario en `orders.service.ts:208-214`).
- Hora local con luxon y `store_settings.timezone`, exactamente como `StoreHoursService.isOpenAt` (`store-hours.service.ts:40-75`): `DateTime.fromJSDate(when, { zone: timezone })`, día de semana con `local.weekday % 7` (0 = domingo … 6 = sábado).
- Todo lo del pedido es snapshot: nombres y precios congelados, nunca ids de catálogo vivos.
- `PricingService` nunca acepta un precio del cliente y rechaza una línea sin fila en `crust_prices` para ese par (masa, tamaño) — `pricing.service.ts:254-265`.
- Todo estado terminal se escribe por `OrdersService.writeTransition` (`orders.service.ts:643`), que corre dentro de la transacción del caller con el row lock de `orders` ya tomado. `PaymentsService.refundOrder` llama `lockForTransition`/`writeTransition` directo y nunca pasa por `transition()`.
- ABM de marketing es `@Roles(UserRole.ADMIN)` sin staff, como `catalog-admin`, `store-admin` y `finance-admin`. Validación de body a mano (sin class-validator), estilo `OrdersController.parseCreateOrderInput` y `FinanceAdminController`.
- Nunca DELETE físico en `promotions`, `coupons`, `loyalty_rewards`: `active = false`. FK de canje en `RESTRICT`.
- Secretos por `src/config/env.ts`, zod, obligatorios al arrancar.
- Los tests corren solo si el archivo termina en `*.e2e-spec.ts` (`testRegex` del proyecto), incluso los unitarios puros.
- La suite completa se corre con `npx jest --maxWorkers=2`; con los workers por default muere por OOM.
- Los tests corren en paralelo contra la misma base: una aserción de conteo o de monto exacto sobre agregados globales (reporte financiero) debe forzar sus filas a fechas futuras aisladas, como ya hace `finance-report.e2e-spec.ts` con `FUTURE_DAY = '2031-06-10'`.
- Migración nueva: `src/database/migrations/1796700000000-marketing.ts`, clase `Marketing1796700000000`, estilo `1796608000000-finance-report-columns.ts` (`queryRunner.query` con DDL literal, `down` en orden inverso).

## Review Focus

1. **Cupón `percent` con `max_discount_amount_cents` donde el tope corta.** 20% sobre $10.000 con tope $1.500 da $1.500, no $2.000. → Task 2.
2. **Franja horaria que cruza medianoche, mirada desde el día siguiente.** A las 00:30 del miércoles, la promo "martes 22:00–02:00" está vigente; a las 00:30 del martes no. → Task 2.
3. **Precio de combo que no divide exacto entre sus unidades.** El resto del redondeo tiene que ir a una sola línea y la suma tiene que dar el precio del combo al centavo. → Task 3.
4. **Dos pedidos simultáneos del mismo cliente gastando el mismo saldo de sellos.** Sin el `for update` sobre `users`, los dos leen 10 y el saldo queda negativo. → Task 6.
5. **Pedido pago de Mercado Pago cancelado con reembolso.** Pasa por `PaymentsService.refundOrder` → `writeTransition`, nunca por `transition()`: el cupón y los sellos tienen que volver igual. → Task 7.

---

## Estructura de archivos

**Nuevos:**
- `src/modules/promotions/promotions.module.ts` — declara los services y controllers del módulo; exporta `DiscountEvaluatorService`, `QuoteTokenService` y `LoyaltyService` para `OrdersModule` y `FinanceModule`.
- `src/modules/promotions/discount-evaluator.service.ts` — promos vigentes, validación de cupón, reglas de plata, descuento ganador.
- `src/modules/promotions/quote-token.service.ts` — huella del carrito, firma y verificación HMAC.
- `src/modules/promotions/loyalty.service.ts` — saldo, canje, otorgamiento y liberación de sellos.
- `src/modules/promotions/order-discounts.service.ts` — escritura y lectura de `order_discounts` (incluye el desglose por causa del reporte).
- `src/modules/promotions/promotions-admin.controller.ts` — ABM de promociones, cupones y premios (un controller, tres grupos de rutas).
- `src/modules/promotions/promotions.controller.ts` — `GET /promotions/active`, `GET /loyalty/me`.
- `src/modules/promotions/entities/order-discount.entity.ts`
- `src/modules/catalog/combos.service.ts` — expansión de combos y reparto del precio fijo.
- `src/database/migrations/1796700000000-marketing.ts`

**Modificados:**
- `src/modules/promotions/entities/{coupon-redemption,loyalty-redemption,loyalty-reward}.entity.ts`
- `src/modules/catalog/entities/combo-item.entity.ts`
- `src/modules/orders/entities/order-item.entity.ts`
- `src/modules/orders/orders.service.ts`, `orders.controller.ts`, `orders.module.ts`
- `src/modules/catalog/catalog.service.ts`, `catalog.controller.ts`, `catalog-admin.controller.ts`, `catalog.module.ts`
- `src/modules/finance/finance.service.ts`
- `src/config/env.ts`
- `src/app.module.ts`
- `src/database/seeds/dev-seed.ts`

---

### Task 1: Esquema

Los seis cambios aditivos del design doc, más la entidad `OrderDiscount`. Sin backfill.

**Files:**
- Create: `src/database/migrations/1796700000000-marketing.ts`
- Create: `src/modules/promotions/entities/order-discount.entity.ts`
- Modify: `src/modules/promotions/entities/coupon-redemption.entity.ts`, `loyalty-redemption.entity.ts`, `loyalty-reward.entity.ts`
- Modify: `src/modules/catalog/entities/combo-item.entity.ts`
- Modify: `src/modules/orders/entities/order-item.entity.ts`
- Test: `backend/test/migrations-marketing.e2e-spec.ts`

**Interfaces:**
- Produces: tabla `order_discounts (id uuid pk, order_id uuid not null references orders on delete cascade, origin discount_origin not null, source_id uuid null, label_snapshot varchar not null, amount_cents integer not null, created_at timestamptz not null default now())`; enum de Postgres `discount_origin` con `('promotion','coupon','loyalty_reward','quote_honor')`; índice `IDX_order_discounts_order` sobre `order_id`.
- Produces: `free_delivery` agregado a los enums `promotion_discount_type` y `coupon_discount_type`.
- Produces: `loyalty_rewards.product_id uuid null references products`, `size_id uuid null references sizes`, `crust_id uuid null references crusts` (nullable porque no hay backfill; el ABM de Task 8 los exige al crear).
- Produces: `coupon_redemptions.released_at timestamptz null`, `loyalty_redemptions.released_at timestamptz null`.
- Produces: `order_items.combo_name_snapshot varchar null`.
- Produces: `combo_items.crust_id uuid not null references crusts`; el índice único pasa de `UQ_combo_items_combo_product_size` a `UQ_combo_items_combo_product_size_crust` sobre `(combo_id, product_id, size_id, crust_id)`.
- Produces: `export enum DiscountOrigin { PROMOTION='promotion', COUPON='coupon', LOYALTY_REWARD='loyalty_reward', QUOTE_HONOR='quote_honor' }` y `export const DISCOUNT_ORIGIN_ENUM_NAME = 'discount_origin'` en `order-discount.entity.ts`.
- Nota para quien implemente: `combo_items` hoy está vacío en todos los entornos (no hay código que escriba combos), así que `crust_id` puede entrar `NOT NULL` sin default ni backfill. La migración debe borrar las filas existentes de `combo_items` antes de agregar la columna solo si hubiera alguna; usar `delete from combo_items` es aceptable y debe ir comentado como tal.
- Nota: `ALTER TYPE ... ADD VALUE` no corre dentro de un bloque de transacción en Postgres < 12; el proyecto usa Postgres con PostGIS moderno, pero si el `migration:run` falla por eso, los dos `ADD VALUE` van en su propia migración previa. Registrar la decisión si pasa.

- [ ] **Step 1: Escribir el test de esquema que falla**

En `backend/test/migrations-marketing.e2e-spec.ts`, siguiendo el patrón de aserción sobre `information_schema` de `migrations-finance.e2e-spec.ts`:

```ts
it('agrega free_delivery a los dos enums de descuento', async () => {
  const rows = await dataSource.query(
    `select t.typname, e.enumlabel
       from pg_type t join pg_enum e on e.enumtypid = t.oid
      where t.typname in ('promotion_discount_type','coupon_discount_type')
        and e.enumlabel = 'free_delivery'`,
  );
  expect(rows).toHaveLength(2);
});

it('crea order_discounts con el enum de origen', async () => {
  const cols = await dataSource.query(
    `select column_name, is_nullable from information_schema.columns
      where table_name = 'order_discounts'`,
  );
  expect(cols.map((c) => c.column_name).sort()).toEqual(
    ['amount_cents','created_at','id','label_snapshot','order_id','origin','source_id'],
  );
  expect(cols.find((c) => c.column_name === 'source_id').is_nullable).toBe('YES');
  expect(cols.find((c) => c.column_name === 'label_snapshot').is_nullable).toBe('NO');
});

it('agrega las columnas nullable de liberación y de snapshot', async () => {
  // coupon_redemptions.released_at, loyalty_redemptions.released_at,
  // order_items.combo_name_snapshot: las tres is_nullable = 'YES'
});

it('agrega el premio concreto a loyalty_rewards', async () => {
  // product_id, size_id, crust_id presentes
});

it('hace combo_items.crust_id NOT NULL y mueve el índice único', async () => {
  const [crust] = await dataSource.query(
    `select is_nullable from information_schema.columns
      where table_name = 'combo_items' and column_name = 'crust_id'`,
  );
  expect(crust.is_nullable).toBe('NO');
  const idx = await dataSource.query(
    `select indexname from pg_indexes where tablename = 'combo_items'`,
  );
  expect(idx.map((i) => i.indexname)).toContain('UQ_combo_items_combo_product_size_crust');
  expect(idx.map((i) => i.indexname)).not.toContain('UQ_combo_items_combo_product_size');
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx jest test/migrations-marketing.e2e-spec.ts`
Expected: FAIL — los enums no tienen `free_delivery` y `order_discounts` no existe.

- [ ] **Step 3: Escribir la migración**

`up()` en este orden: los dos `ALTER TYPE ... ADD VALUE`; `CREATE TYPE discount_origin`; `CREATE TABLE order_discounts` con su índice; los `ALTER TABLE ... ADD COLUMN` de los puntos 3-5; para `combo_items`, `DROP CONSTRAINT`/`DROP INDEX` del único viejo, `ADD COLUMN crust_id`, FK a `crusts`, y el único nuevo. `down()` en orden inverso; los valores de enum agregados no se pueden quitar en Postgres, así que `down()` los deja y lleva un comentario que lo dice.

- [ ] **Step 4: Actualizar las entidades**

`OrderDiscount` nueva con el enum y `enumName: DISCOUNT_ORIGIN_ENUM_NAME`. `DiscountType` en `promotion.entity.ts` gana `FREE_DELIVERY = 'free_delivery'` (el enum de TS es compartido por los dos enums de Postgres, igual que hoy). `ComboItem` gana `crustId`/`crust` con `@ManyToOne(() => Crust)` y su `@Unique` pasa a `['comboId','productId','sizeId','crustId']` con el nombre nuevo. `OrderItem` gana `comboNameSnapshot: string | null`. `LoyaltyReward` gana `productId`/`sizeId`/`crustId` nullable con sus relaciones. `CouponRedemption` y `LoyaltyRedemption` ganan `releasedAt: Date | null`.

- [ ] **Step 5: Correr la migración y el test**

Run: `npm run migration:run` y después `npx jest test/migrations-marketing.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Verificar que no hay drift de esquema**

Run: `npm run migration:generate -- src/database/migrations/tmp-drift-check`
Expected: falla con "No changes in database schema were found". Si genera un archivo, borrarlo y arreglar la entidad o la migración hasta que no genere nada.

- [ ] **Step 7: Commit**

```bash
git add src/database/migrations/1796700000000-marketing.ts src/modules/promotions/entities src/modules/catalog/entities/combo-item.entity.ts src/modules/orders/entities/order-item.entity.ts test/migrations-marketing.e2e-spec.ts
git commit -m "feat(marketing): esquema aditivo para descuentos, combos y premios"
```

---

### Task 2: El evaluador de descuentos

Promos vigentes, validación de cupón y las seis reglas de plata. No escribe nada.

**Files:**
- Create: `src/modules/promotions/discount-evaluator.service.ts`
- Create: `src/modules/promotions/promotions.module.ts`
- Modify: `src/app.module.ts` (agregar `PromotionsModule` a `imports`, alfabéticamente)
- Test: `backend/test/discount-evaluator.e2e-spec.ts`

**Interfaces:**
- Consumes: Task 1 (`DiscountType.FREE_DELIVERY`, `DiscountOrigin`).
- Produces:

```ts
export type CouponRejectionReason =
  | 'not_found' | 'inactive' | 'not_yet_valid' | 'expired'
  | 'min_order_not_met' | 'usage_limit_total_reached'
  | 'usage_limit_per_user_reached' | 'no_discount';

export interface EvaluatedDiscount {
  origin: DiscountOrigin.PROMOTION | DiscountOrigin.COUPON;
  sourceId: string;
  labelSnapshot: string;      // promotions.name | coupons.code
  amountCents: number;        // > 0 siempre
  isFreeDelivery: boolean;
}

export interface DiscountEvaluatorInput {
  userId: string;
  subtotalCents: number;           // completo, combos incluidos
  nonComboSubtotalCents: number;
  deliveryFeeCents: number;        // ya resuelto por la regla del envío
  when: Date;
  couponCode?: string;
  manager?: EntityManager;         // dentro de la transacción del pedido; si falta, this.dataSource
}

export interface DiscountEvaluation {
  winner: EvaluatedDiscount | null;
  couponRejectionReason: CouponRejectionReason | null;
}

export interface ActivePromotionDto {
  id: string;
  name: string;
  discountType: DiscountType;
  discountPercent: number | null;
  discountAmountCents: number | null;
}

@Injectable()
export class DiscountEvaluatorService {
  async evaluate(input: DiscountEvaluatorInput): Promise<DiscountEvaluation>;
  async activePromotions(when: Date): Promise<ActivePromotionDto[]>;
}
```

- `couponRejectionReason` es `null` cuando no vino código o cuando el cupón fue válido (haya ganado o no). `'no_discount'` es el caso de un cupón válido cuyo descuento calculado da 0 (p. ej. `free_delivery` con envío 0, o `percent` sobre un subtotal no-combo de 0).
- Resolución de "ahora": leer `store_settings.timezone` por `dataSource.query` y usar `DateTime.fromJSDate(when, { zone: timezone })`; día local con `local.weekday % 7`, hora local con `local.hour * 3600 + local.minute * 60 + local.second`, comparada contra `start_time`/`end_time` convertidos a segundos (el mismo `timeToSeconds` que usa `StoreHoursService`; extraerlo a un helper compartido o duplicar las cuatro líneas, a criterio de quien implemente).
- Filtro de ventana: si `endSeconds > startSeconds`, pertenece cuando `now >= start && now < end` y el día local tiene que estar en `days_of_week`. Si `endSeconds <= startSeconds` (cruza medianoche), pertenece cuando `now >= start` con el día local en `days_of_week`, **o** `now < end` con el día **anterior** (`(localDow + 6) % 7`) en `days_of_week`.
- Usos vivos de un cupón: `count(*) from coupon_redemptions where coupon_id = $1 and released_at is null`, y la variante con `and user_id = $2`.
- Cálculo del monto por tipo: `percent` → `Math.floor(nonComboSubtotalCents * percent / 100)`; `fixed` → `discount_amount_cents`; `free_delivery` → `deliveryFeeCents`. Tope de cupón `percent`: `Math.min(monto, max_discount_amount_cents)` si no es null. Topes por tipo: un descuento de subtotal se corta en `nonComboSubtotalCents`, un `free_delivery` en `deliveryFeeCents`.
- Desempate: con montos iguales gana la promoción. Un monto 0 no gana nunca y devuelve `winner: null` si es el único candidato.
- Si hay varias promociones vigentes, gana la de mayor monto; empate entre promociones se resuelve por `name` ascendente (determinismo para los tests).

- [ ] **Step 1: Escribir los tests que fallan**

En `backend/test/discount-evaluator.e2e-spec.ts`, levantando la app como el resto de los specs e2e y sembrando filas con `dataSource.query`. Cada test limpia sus propias filas (`delete from promotions where name like 'TEST-EVAL-%'`). Los tests fuerzan `when` como parámetro, así que no dependen del reloj. Fijar `store_settings.timezone` a `'America/Argentina/Buenos_Aires'` al inicio y restaurarlo al final, o mockear la lectura; a criterio de quien implemente, pero el spec no puede dejar la fila mutada.

```ts
it('aplica el porcentaje sobre el subtotal no-combo, no sobre el total', async () => {
  // promo percent 10; subtotal 20000, nonCombo 5000 => 500
  expect(result.winner).toMatchObject({ origin: 'promotion', amountCents: 500 });
});

it('corta un cupón percent en su max_discount_amount_cents', async () => {
  // cupón percent 20 con tope 1500; nonCombo 10000 => 1500, no 2000
  expect(result.winner).toMatchObject({ origin: 'coupon', amountCents: 1500 });
});

it('redondea el porcentaje hacia abajo una sola vez', async () => {
  // promo percent 7; nonCombo 1499 => floor(104.93) = 104
  expect(result.winner.amountCents).toBe(104);
});

it('mide el mínimo de compra contra el subtotal completo', async () => {
  // cupón con min_order_amount_cents 20000; subtotal 22000 (20000 en combo), nonCombo 2000
  // => el cupón NO se rechaza
  expect(result.couponRejectionReason).toBeNull();
});

it('rechaza el cupón por mínimo de compra cuando el subtotal completo no alcanza', async () => {
  expect(result.couponRejectionReason).toBe('min_order_not_met');
});

it('da el descuento que más plata le deja al cliente', async () => {
  // promo fixed 500 + cupón fixed 900 => gana el cupón
  expect(result.winner).toMatchObject({ origin: 'coupon', amountCents: 900 });
});

it('en empate gana la promoción y el cupón queda sin gastar', async () => {
  // promo fixed 700 + cupón fixed 700
  expect(result.winner).toMatchObject({ origin: 'promotion', amountCents: 700 });
});

it('vale el envío resuelto cuando el descuento es free_delivery', async () => {
  // promo free_delivery, deliveryFeeCents 1200 => 1200
  expect(result.winner).toMatchObject({ amountCents: 1200, isFreeDelivery: true });
});

it('no registra un free_delivery en un pedido con envío 0', async () => {
  expect(result.winner).toBeNull();
});

it('nunca da más descuento que el subtotal no-combo', async () => {
  // cupón fixed 50000; nonCombo 3000 => 3000
  expect(result.winner.amountCents).toBe(3000);
});

it('acepta la franja que cruza medianoche vista desde el día siguiente', async () => {
  // promo days_of_week [2] (martes), 22:00-02:00
  // when = miércoles 00:30 local => vigente
  expect(result.winner).not.toBeNull();
});

it('rechaza la franja que cruza medianoche vista desde el mismo día temprano', async () => {
  // misma promo, when = martes 00:30 local => no vigente
  expect(result.winner).toBeNull();
});

it('rechaza el cupón vencido, el inactivo y el que todavía no arrancó', async () => {
  // tres casos, tres reasons: 'expired', 'inactive', 'not_yet_valid'
});

it('rechaza el cupón cuyo límite total está agotado y no cuenta los liberados', async () => {
  // usage_limit_total 1 con una redemption released_at not null => sigue disponible
  // con una redemption viva => 'usage_limit_total_reached'
});

it('rechaza el cupón cuyo límite por usuario está agotado solo para ese usuario', async () => {
  expect(forSameUser.couponRejectionReason).toBe('usage_limit_per_user_reached');
  expect(forOtherUser.couponRejectionReason).toBeNull();
});

it('devuelve not_found para un código que no existe', async () => {
  expect(result.couponRejectionReason).toBe('not_found');
});

it('activePromotions devuelve solo las vigentes en ese momento', async () => {
  // dos promos, una dentro de franja y otra fuera
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/discount-evaluator.e2e-spec.ts`
Expected: FAIL — `DiscountEvaluatorService` no existe.

- [ ] **Step 3: Implementar `DiscountEvaluatorService` y `PromotionsModule`**

Una sola query trae las promociones candidatas (`active = true`), el filtro de ventana se hace en TS con luxon (la ventana depende del timezone y del cruce de medianoche; no vale la pena expresarlo en SQL). El cupón se trae por `lower(code) = lower($1)`. `PromotionsModule` declara el service y lo exporta; `app.module.ts` lo agrega a `imports`.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npx jest test/discount-evaluator.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/promotions src/app.module.ts test/discount-evaluator.e2e-spec.ts
git commit -m "feat(marketing): evaluador de descuentos con promos, cupones y reglas de plata"
```

---

### Task 3: Combos — expansión, reparto del precio y ABM

El combo entra al pedido como sus líneas reales; su precio fijo se reparte por unidad proporcional al precio de lista.

**Files:**
- Create: `src/modules/catalog/combos.service.ts`
- Modify: `src/modules/catalog/catalog.module.ts` (declarar y exportar `CombosService`)
- Modify: `src/modules/catalog/catalog.service.ts`, `catalog.controller.ts` (combos activos en el catálogo público)
- Modify: `src/modules/catalog/catalog-admin.controller.ts` (ABM de combos)
- Modify: `src/database/seeds/dev-seed.ts` (masa "Sin masa" a precio 0 para los tamaños de bebida/postre, y un combo de ejemplo)
- Test: `backend/test/combos.e2e-spec.ts`

**Interfaces:**
- Consumes: `PriceItemInput`, `PricedItem` de `pricing.service.ts`; Task 1 (`combo_items.crust_id`).
- Produces:

```ts
export interface ComboLineInput extends PriceItemInput {
  comboNameSnapshot: string;
}

export interface ExpandedCombos {
  items: ComboLineInput[];          // en el orden en que vinieron los comboIds
  fixedPriceByCombo: number[];      // precio del combo i, alineado con comboIds
  lineCountByCombo: number[];       // cuántas líneas aportó el combo i
}

@Injectable()
export class CombosService {
  /** Expande combos activos a líneas de pedido. Tira NotFound si un id no existe o está inactivo. */
  async expandCombos(comboIds: string[]): Promise<ExpandedCombos>;

  /**
   * Reparte `comboPriceCents` entre las unidades de `lines` (ya preciadas a
   * precio de lista por PricingService), proporcional al `unitPriceCents` de
   * cada unidad. Devuelve copias con `unitPriceCents` y `lineTotalCents`
   * reescritos.
   */
  applyFixedPrice(lines: PricedItem[], comboPriceCents: number): PricedItem[];
}
```

- Algoritmo de `applyFixedPrice`: sea `listTotal` la suma de `unitPriceCents * quantity` de las líneas. Para cada línea, `unitPriceCents = Math.floor(comboPriceCents * line.unitPriceCents / listTotal)` y `lineTotalCents = unitPriceCents * quantity`. Sea `resto = comboPriceCents - Σ lineTotalCents`. La línea que absorbe el resto es la de mayor `unitPriceCents` **original** (desempate por el índice más bajo), y absorbe subiendo su `unitPriceCents` en `Math.ceil(resto / quantity)`. Con `listTotal = 0` (todas las líneas a precio 0) el precio del combo se asigna entero al `unitPriceCents` de la primera línea, dividido por su `quantity` con la misma regla de `ceil`.
- **Invariante, y su ruling:** `Σ lineTotalCents >= comboPriceCents`, con el exceso siempre menor que la `quantity` de la línea que absorbió el resto. No es exacto al centavo **a propósito**: `order_items` guarda un `unit_price_snapshot_cents` entero que se multiplica por la cantidad, así que una línea de `quantity 3` no puede expresar un total de 2000 (666×3 = 1998, 667×3 = 2001). El exceso va para el lado del local, nunca para el del cliente, igual que el `floor` del descuento porcentual: el cliente nunca recibe un centavo que el dueño no decidió. En combos reales (precios en pesos, cantidades de un dígito) el exceso es de 0 a 2 centavos. Esto afina la frase del design doc "el subtotal ya es el precio del combo", que es exacta cuando el resto divide por la cantidad y difiere en centavos cuando no.
- `GET /catalog` gana un campo aditivo `combos: PublicComboDto[]` junto a `categories`, con `{ id, name, priceCents, items: Array<{ productName, sizeName, crustName, quantity }> }`. Solo combos `active = true` con todos sus productos activos y no borrados.
- ABM en `CatalogAdminController` (ya `@Roles(UserRole.ADMIN)` a nivel de clase): `POST /catalog-admin/combos` `{ name, priceCents, items: Array<{ productId, sizeId, crustId, quantity }> }`, `GET /catalog-admin/combos`, `PATCH /catalog-admin/combos/:id` (nombre, precio, `active`, y reemplazo completo de items), sin DELETE físico. Al guardar, valida que exista fila en `crust_prices` para cada par (masa, tamaño) y que ningún producto tenga grupos de modificadores obligatorios — si no, el combo sería incotizable. Rechaza `items` vacío y `priceCents <= 0`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('reparte el precio del combo proporcional al precio de lista y cierra al centavo', async () => {
  // dos líneas de lista 10000 y 5000, quantity 1 cada una, combo 12000
  // => 8000 y 4000; suma 12000
});

it('manda el resto del redondeo a la línea más cara', async () => {
  // tres líneas de lista 1000 cada una, quantity 1, combo 10000
  // => floor(3333.33) x3 = 9999; el centavo sobrante va a la línea 0
  expect(adjusted.map((l) => l.lineTotalCents)).toEqual([3334, 3333, 3333]);
  expect(sum).toBe(10000);
});

it('reparte por unidad y manda el resto al unitario, aceptando el exceso a favor del local', async () => {
  // una línea de lista 1000 con quantity 3, combo 2000
  // floor(2000*1000/3000) = 666 => lineTotal 1998; resto 2 => ceil(2/3) = 1 => unitario 667
  expect(adjusted[0].unitPriceCents).toBe(667);
  expect(adjusted[0].lineTotalCents).toBe(2001);
});

it('expande un combo a sus líneas con su masa y marca el nombre del combo', async () => {
  const out = await combos.expandCombos([comboId]);
  expect(out.items).toHaveLength(2);
  expect(out.items[0]).toMatchObject({ comboNameSnapshot: 'TEST-COMBO Familiar', quantity: 1 });
  expect(out.items[0].crustId).toBe(crustId);
});

it('rechaza un combo inactivo o inexistente', async () => {
  await expect(combos.expandCombos([inactiveId])).rejects.toBeInstanceOf(NotFoundException);
});

it('el catálogo público lista los combos activos con sus ítems', async () => {
  const res = await request(app).get('/catalog');
  expect(res.body.combos[0]).toMatchObject({ name: 'TEST-COMBO Familiar', priceCents: 12000 });
});

it('el ABM rechaza un combo con un producto que tiene modificadores obligatorios', async () => {
  expect(res.status).toBe(400);
});

it('el ABM rechaza un combo con un par masa/tamaño sin precio', async () => {
  expect(res.status).toBe(400);
});

it('el ABM no expone DELETE de combos', async () => {
  const res = await request(app).delete(`/catalog-admin/combos/${comboId}`).set(adminAuth);
  expect(res.status).toBe(404);
});

it('permite el mismo producto y tamaño en dos masas distintas', async () => {
  // dos items con el mismo productId/sizeId y crustId distinto => 201
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/combos.e2e-spec.ts`
Expected: FAIL — `CombosService` no existe.

- [ ] **Step 3: Implementar `CombosService`**

`expandCombos` con una query que trae combos + items + nombres, en el orden de `comboIds`. `applyFixedPrice` es pura, sin DB.

- [ ] **Step 4: Sumar los combos al catálogo público y el ABM**

- [ ] **Step 5: Sembrar la masa "Sin masa" y un combo en `dev-seed.ts`**

"Sin masa" como `crust` con `crust_prices` a 0 para los tamaños de bebida/postre ("Única"), y un combo de ejemplo que incluya una pizza y una Coca-Cola.

- [ ] **Step 6: Correr los tests y verificar que pasan**

Run: `npx jest test/combos.e2e-spec.ts test/catalog.e2e-spec.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/modules/catalog src/database/seeds/dev-seed.ts test/combos.e2e-spec.ts
git commit -m "feat(marketing): combos cerrados con reparto del precio fijo por unidad"
```

---

### Task 4: La cotización firmada

`POST /orders/quote` y el token HMAC que hace confiable la regla "nunca peor que lo cotizado".

**Files:**
- Create: `src/modules/promotions/quote-token.service.ts`
- Modify: `src/config/env.ts`
- Modify: `src/modules/orders/orders.service.ts`, `orders.controller.ts`, `orders.module.ts`
- Modify: `src/modules/promotions/promotions.module.ts` (declarar y exportar `QuoteTokenService`)
- Modify: `src/modules/catalog/catalog.module.ts` (exportar `CombosService`)
- Modify: `.env.example` si existe
- Test: `backend/test/orders-quote.e2e-spec.ts`

**Wiring:** `OrdersModule` agrega `CatalogModule` y `PromotionsModule` a sus `imports`, **sin `forwardRef`**: ninguno de los dos importa `OrdersModule` de vuelta, así que no hay ciclo (a diferencia de `PaymentsModule`, ver el comentario de `orders.module.ts`). `CatalogModule` tiene que exportar `CombosService` y `PromotionsModule` tiene que exportar `DiscountEvaluatorService` y `QuoteTokenService`. Documentar el import nuevo en el comentario de clase de `OrdersModule`, con el mismo nivel de detalle que los que ya están.

**Interfaces:**
- Consumes: Task 2 (`DiscountEvaluatorService`), Task 3 (`CombosService`).
- Produces en `env.ts`: `QUOTE_TOKEN_SECRET: z.string().min(32)`, obligatorio, junto a `JWT_SECRET`.
- Produces:

```ts
export interface QuotePayload {
  userId: string;
  fingerprint: string;
  competitiveDiscountCents: number;   // solo promo/cupón; el premio NO viaja acá
  exp: number;                        // epoch segundos
}

@Injectable()
export class QuoteTokenService {
  static readonly TTL_SECONDS = 300;
  /** sha256 hex de la forma canónica del carrito. */
  fingerprint(input: QuoteFingerprintInput): string;
  sign(p: Omit<QuotePayload, 'exp'>): { token: string; expiresAt: Date };
  /** null si el formato es inválido, la firma no verifica, o está vencido. */
  verify(token: string): QuotePayload | null;
}

export interface QuoteFingerprintInput {
  addressId: string;
  items: PriceItemInput[];
  comboIds: string[];
  couponCode: string | null;
  loyaltyRewardId: string | null;
}
```

- Formato del token: `base64url(JSON.stringify(payload)) + '.' + base64url(hmacSha256(secret, body))`. Comparar firmas con `crypto.timingSafeEqual` sobre buffers de igual longitud.
- Forma canónica de la huella: ordenar `comboIds`, ordenar los `addedOptionIds`/`removedIngredientIds` de cada mitad, ordenar las mitades por `productId`, y ordenar los ítems por la serialización de sus campos; `couponCode` en minúsculas. Dos carritos distintos no pueden compartir huella; dos carritos iguales con las listas en otro orden sí.
- Produces en `orders.service.ts`:

```ts
export interface QuoteOrderInput {
  addressId: string;
  items: PriceItemInput[];
  comboIds?: string[];
  couponCode?: string;
  loyaltyRewardId?: string;
  quotedDeliveryFeeCents?: number;
}

export interface AppliedDiscountDto {
  origin: DiscountOrigin;
  labelSnapshot: string;
  amountCents: number;
}

export interface OrderQuoteDto {
  subtotalCents: number;
  deliveryFeeCents: number;
  discounts: AppliedDiscountDto[];
  discountTotalCents: number;
  totalCents: number;
  couponRejectionReason: CouponRejectionReason | null;
  quoteToken: string;
  quoteExpiresAt: string;   // ISO
}

// interno, compartido con createOrder (Tasks 5 y 6)
interface PricingResolution {
  items: PricedItem[];                  // con el precio de combo ya aplicado
  comboNames: Array<string | null>;     // alineado con items
  rewardLineIndex: number | null;
  subtotalCents: number;
  nonComboSubtotalCents: number;
  deliveryFeeCents: number;
  competitive: EvaluatedDiscount | null;
  rewardDiscountCents: number;          // 0 si no hay premio
  couponRejectionReason: CouponRejectionReason | null;
}

async quoteOrder(userId: string, input: QuoteOrderInput): Promise<OrderQuoteDto>;
private async resolvePricing(
  userId: string,
  input: QuoteOrderInput,
  when: Date,
  manager?: EntityManager,
): Promise<PricingResolution>;
```

- `resolvePricing` hace, en este orden: resolver la dirección y el envío con la regla existente (`Math.min(quotedDeliveryFeeCents, zoneFeeCents)`); expandir combos; armar la línea del premio si vino `loyaltyRewardId` (producto/tamaño/masa de la fila, `quantity: 1`, una sola mitad) — en esta task solo lee la fila y la agrega a los ítems, el canje es Task 6; llamar a `pricing.priceOrder` con `[...items del cliente, ...líneas de combo, línea del premio]` y `deliveryFeeCents`; aplicar `applyFixedPrice` por combo sobre su tramo de `priced.items`; recalcular `subtotalCents` y `nonComboSubtotalCents` (el no-combo excluye también la línea del premio); pedirle el descuento al evaluador; devolver todo.
- `quoteOrder` no abre transacción y no escribe. Firma con `competitiveDiscountCents = competitive?.amountCents ?? 0`.
- `POST /orders/quote` va **antes** de `@Get(':id')` en el controller y después de `@Post()`, autenticado como cualquier usuario (sin `@Roles`), `userId` de `request.user.sub`. `parseQuoteOrderInput` reusa el parseo de `items` que ya tiene `parseCreateOrderInput` (extraer el helper compartido).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve el desglose completo del carrito', async () => {
  const res = await request(app).post('/orders/quote').set(auth).send(cart);
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ subtotalCents: expect.any(Number), totalCents: expect.any(Number) });
  expect(res.body.totalCents).toBe(
    res.body.subtotalCents + res.body.deliveryFeeCents - res.body.discountTotalCents,
  );
});

it('cotizar no escribe nada', async () => {
  // contar coupon_redemptions, loyalty_stamp_events y order_discounts antes y después
});

it('el subtotal de un carrito con combo es el precio del combo', async () => {
  expect(res.body.subtotalCents).toBe(12000);
});

it('informa el motivo cuando el cupón fue rechazado y no da descuento', async () => {
  expect(res.body.couponRejectionReason).toBe('expired');
  expect(res.body.discountTotalCents).toBe(0);
});

it('el token verifica y lleva el descuento competitivo del momento', async () => {
  const payload = quoteToken.verify(res.body.quoteToken);
  expect(payload).not.toBeNull();
  expect(payload.competitiveDiscountCents).toBe(res.body.discountTotalCents);
  expect(payload.userId).toBe(userId);
});

it('un token con el payload editado no verifica', async () => {
  const [body] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...payload, competitiveDiscountCents: 999999 }))
    .toString('base64url');
  expect(quoteToken.verify(`${forged}.${token.split('.')[1]}`)).toBeNull();
});

it('un token vencido no verifica', async () => {
  // firmar con exp en el pasado vía jest.useFakeTimers o inyectando el reloj
  expect(quoteToken.verify(oldToken)).toBeNull();
});

it('dos carritos distintos no comparten huella', async () => {
  expect(quoteToken.fingerprint(cartA)).not.toBe(quoteToken.fingerprint(cartB));
});

it('el mismo carrito con las listas en otro orden tiene la misma huella', async () => {
  expect(quoteToken.fingerprint(cart)).toBe(quoteToken.fingerprint(cartShuffled));
});

it('exige autenticación', async () => {
  expect((await request(app).post('/orders/quote').send(cart)).status).toBe(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/orders-quote.e2e-spec.ts`
Expected: FAIL — la ruta no existe.

- [ ] **Step 3: Agregar `QUOTE_TOKEN_SECRET` a `env.ts` e implementar `QuoteTokenService`**

- [ ] **Step 4: Implementar `resolvePricing` y `quoteOrder`, y la ruta**

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npx jest test/orders-quote.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/config/env.ts src/modules/promotions/quote-token.service.ts src/modules/promotions/promotions.module.ts src/modules/orders test/orders-quote.e2e-spec.ts
git commit -m "feat(marketing): cotizacion firmada con HMAC y desglose previo al pago"
```

---

### Task 5: Crear el pedido con descuentos

Combos, cupón, `order_discounts`, el candado de `coupons` y el honrado de la cotización.

**Files:**
- Create: `src/modules/promotions/order-discounts.service.ts`
- Modify: `src/modules/orders/orders.service.ts`, `orders.controller.ts`
- Modify: `src/modules/promotions/promotions.module.ts`
- Test: `backend/test/orders-discounts.e2e-spec.ts`

**Interfaces:**
- Consumes: Tasks 1-4 (`PricingResolution`, `QuoteTokenService`, `DiscountOrigin`, `order_discounts`).
- Produces:

```ts
/**
 * La forma de ESCRITURA de un descuento, con el id de origen. Distinta a
 * propósito de `AppliedDiscountDto` (Task 4), que es la forma de RESPUESTA y
 * no expone `sourceId`: el cliente no necesita el id de la promo ni del
 * cupón, solo el nombre con el que se le aplicó. No son un duplicado.
 */
export interface AppliedDiscount {
  origin: DiscountOrigin;
  sourceId: string | null;
  labelSnapshot: string;
  amountCents: number;
}

@Injectable()
export class OrderDiscountsService {
  async insertForOrder(
    manager: EntityManager,
    orderId: string,
    discounts: AppliedDiscount[],
  ): Promise<void>;
}
```

- `CreateOrderInput` gana cuatro campos opcionales: `comboIds?: string[]`, `couponCode?: string`, `loyaltyRewardId?: string`, `quoteToken?: string`. `CreateOrderRequestBody` del controller gana los cuatro como `unknown` y su parseo.
- `OrderDto` gana `discounts: AppliedDiscountDto[]` (aditivo), cargado por `loadOrderDto` desde `order_discounts`.
- `insertItems` cambia de firma a `insertItems(manager, orderId, items: PricedItem[], comboNames: Array<string | null>)` y escribe `combo_name_snapshot`.
- Orden dentro de la transacción de `createOrder`, antes de insertar el pedido: **(1)** si vino `couponCode`, `select id from coupons where lower(code) = lower($1) for update` (si no existe, seguir: el evaluador devolverá `not_found`); **(2)** el lock de `users` lo agrega Task 6. Después `resolvePricing(..., manager)`.
- Honrado de la cotización: verificar `quoteToken` (firma, vigencia, `userId` y huella del carrito recibido). Si es válido y `quoted.competitiveDiscountCents > fresh.competitive?.amountCents ?? 0`, el descuento competitivo pasa a ser `{ origin: QUOTE_HONOR, sourceId: null, labelSnapshot: 'Cotización respetada', amountCents: Math.min(quoted.competitiveDiscountCents, nonComboSubtotalCents + deliveryFeeCents) }` y **no se consume el cupón ni se registra la promo**. En cualquier otro caso (sin token, inválido, vencido, de otra huella, o fresco mayor o igual) se aplica el fresco.
- Consumo del cupón: solo cuando el descuento aplicado tiene `origin = 'coupon'`. `insert into coupon_redemptions (coupon_id, user_id, order_id) values (...)`.
- `discount_total_cents` del pedido = suma de los `amountCents` de los descuentos aplicados (competitivo + premio). Se le pasa a `priceOrder` como `discountTotalCents` en una segunda pasada, o se recalcula el total en el orquestador; a criterio de quien implemente, siempre que `orders.total_cents` quede igual a `subtotal + envío - descuento` y que `PricingService` siga siendo quien valida que no sea negativo.
- El mínimo de compra del local (`store_settings.min_order_amount_cents`) se sigue midiendo contra `priced.subtotalCents` como hoy, no contra el total con descuento.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('aplica la promo vigente y la registra con su nombre congelado', async () => {
  const rows = await dataSource.query(
    `select origin, source_id, label_snapshot, amount_cents from order_discounts where order_id = $1`,
    [orderId],
  );
  expect(rows).toEqual([
    { origin: 'promotion', source_id: promoId, label_snapshot: 'TEST-DISC Martes', amount_cents: 500 },
  ]);
});

it('la suma de los descuentos del pedido es su discount_total_cents', async () => {
  expect(sumOfRows).toBe(order.discount_total_cents);
});

it('consume el cupón solo cuando el cupón ganó', async () => {
  // promo 900 vs cupón 500 => gana la promo, 0 redemptions
  expect(redemptions).toHaveLength(0);
});

it('escribe una redemption viva cuando el cupón ganó', async () => {
  expect(redemption.released_at).toBeNull();
});

it('guarda el envío real y un descuento por ese monto en un free_delivery', async () => {
  expect(order.delivery_fee_cents).toBe(1200);
  expect(order.discount_total_cents).toBe(1200);
  expect(order.total_cents).toBe(order.subtotal_cents);
});

it('marca las líneas del combo con el nombre del combo y deja el resto en null', async () => {
  const items = await dataSource.query(
    `select combo_name_snapshot from order_items where order_id = $1 order by combo_name_snapshot nulls last`,
    [orderId],
  );
  expect(items.map((i) => i.combo_name_snapshot)).toEqual(['TEST-COMBO Familiar', 'TEST-COMBO Familiar', null]);
});

it('no aplica el descuento sobre el subtotal del combo', async () => {
  // carrito: combo 12000 + una pizza suelta 5000, promo percent 10
  expect(order.discount_total_cents).toBe(500);
});

it('congela el consumo de insumos de las líneas del combo', async () => {
  // order_ingredient_consumptions tiene filas para los productos del combo
});

it('honra la cotización cuando el descuento empeoró, con origen quote_honor', async () => {
  // cotizar con promo vigente, desactivar la promo, crear el pedido con el token
  expect(rows).toEqual([
    { origin: 'quote_honor', source_id: null, label_snapshot: 'Cotización respetada', amount_cents: 500 },
  ]);
});

it('honrar una cotización no consume el uso del cupón', async () => {
  // cotizar con el último uso disponible, gastarlo con otro usuario, crear el pedido con el token
  expect(redemptionsForCoupon).toHaveLength(1); // solo la del otro usuario
  expect(discountRow.origin).toBe('quote_honor');
});

it('cobra el descuento fresco cuando es mejor que el cotizado', async () => {
  expect(discountRow.origin).toBe('promotion');
});

it('ignora un token de otro carrito y cobra el fresco', async () => {
  // token firmado para el carrito A, pedido del carrito B
  expect(order.discount_total_cents).toBe(freshAmount);
});

it('ignora un token con la firma rota y cobra el fresco', async () => {
  expect(res.status).toBe(201);
  expect(order.discount_total_cents).toBe(freshAmount);
});

it('nunca deja el total negativo', async () => {
  // cupón fixed enorme sobre un subtotal chico
  expect(order.total_cents).toBeGreaterThanOrEqual(0);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/orders-discounts.e2e-spec.ts`
Expected: FAIL — `createOrder` todavía no acepta los campos nuevos.

- [ ] **Step 3: Implementar `OrderDiscountsService` y la integración en `createOrder`**

- [ ] **Step 4: Parsear los cuatro campos nuevos en el controller y sumar `discounts` a `OrderDto`**

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npx jest test/orders-discounts.e2e-spec.ts test/orders-create.e2e-spec.ts`
Expected: PASS (los specs de creación existentes no cambian de comportamiento: sin campos nuevos, `discountTotalCents` sigue en 0)

- [ ] **Step 6: Commit**

```bash
git add src/modules/promotions/order-discounts.service.ts src/modules/promotions/promotions.module.ts src/modules/orders test/orders-discounts.e2e-spec.ts
git commit -m "feat(marketing): descuentos al crear el pedido, con honrado de la cotizacion"
```

---

### Task 6: Los sellos

Saldo, canje del premio dentro del pedido, otorgamiento al entregar, y el candado de `users`.

**Files:**
- Create: `src/modules/promotions/loyalty.service.ts`
- Modify: `src/modules/promotions/promotions.controller.ts` (crear con `GET /loyalty/me`)
- Modify: `src/modules/orders/orders.service.ts` (canje en `createOrder`, otorgamiento en `writeTransition`)
- Modify: `src/modules/promotions/promotions.module.ts`
- Test: `backend/test/loyalty.e2e-spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 5.
- Produces:

```ts
export interface LoyaltyBalanceDto {
  stamps: number;
  rewards: Array<{
    id: string;
    name: string;
    description: string;
    stampsRequired: number;
    affordable: boolean;
  }>;
}

export interface RewardLineRow {
  id: string;
  name: string;
  stampsRequired: number;
  productId: string;
  sizeId: string;
  crustId: string;
}

@Injectable()
export class LoyaltyService {
  /** Suma de los delta del ledger. Sin lock. */
  async balanceFor(userId: string, manager?: EntityManager): Promise<number>;
  async balanceDto(userId: string): Promise<LoyaltyBalanceDto>;
  /** Premio activo y completamente determinado. NotFound si no existe, está inactivo o le falta producto/tamaño/masa. */
  async findRedeemableReward(rewardId: string, manager?: EntityManager): Promise<RewardLineRow>;
  /** Toma el lock de la fila de users. Llamar SIEMPRE después del lock de coupons. */
  async lockUserForStamps(manager: EntityManager, userId: string): Promise<void>;
  /** Evento negativo + fila de loyalty_redemptions. Tira ConflictException si el saldo no alcanza. */
  async redeem(manager: EntityManager, userId: string, orderId: string, reward: RewardLineRow): Promise<void>;
  /** +1 sello por pedido entregado. */
  async grantForDelivered(manager: EntityManager, orderId: string, userId: string): Promise<void>;
}
```

- `lockUserForStamps`: `select id from users where id = $1 for update`. El orden fijo es **`coupons` primero, `users` después**, en los dos caminos que los toman.
- El canje va dentro de la transacción de `createOrder`, después de insertar el pedido (necesita `order_id`): `insert into loyalty_stamp_events (user_id, delta, order_id) values ($1, -$2, $3)` y `insert into loyalty_redemptions (user_id, reward_id, order_id) values (...)`.
- El descuento del premio es exactamente el `lineTotalCents` de la línea del premio en `priced.items` (índice `rewardLineIndex`), y se registra con `{ origin: LOYALTY_REWARD, sourceId: rewardId, labelSnapshot: reward.name, amountCents }`. Se suma al competitivo; no compite con él.
- `grantForDelivered` se llama desde `writeTransition` cuando `to === OrderStatus.DELIVERED`. `writeTransition` ya corre dentro de la transacción del caller con el row lock de `orders` tomado, y `delivered` no tiene transiciones de salida, así que el sello no puede duplicarse. `writeTransition` necesita el `user_id` del pedido: leerlo con `select user_id from orders where id = $1` dentro del mismo manager.
- `GET /loyalty/me` autenticado como cualquier usuario, sin `@Roles`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('el saldo es la suma del ledger y no hay columna de saldo', async () => {
  // +1 +1 -2 +1 => 1
  expect((await request(app).get('/loyalty/me').set(auth)).body.stamps).toBe(1);
});

it('marca los premios que el saldo alcanza', async () => {
  expect(body.rewards).toEqual(expect.arrayContaining([
    expect.objectContaining({ stampsRequired: 1, affordable: true }),
    expect.objectContaining({ stampsRequired: 99, affordable: false }),
  ]));
});

it('otorga un sello al entregar el pedido, una sola vez', async () => {
  // crear, aceptar, en camino, entregado
  expect(events.filter((e) => e.delta === 1)).toHaveLength(1);
});

it('otorga el sello igual en un pedido que terminó gratis con un premio', async () => {
  expect(stampsAfter).toBe(stampsBefore - reward.stamps_required + 1);
});

it('canjea el premio como una línea del pedido a descuento completo', async () => {
  const rows = await dataSource.query(
    `select origin, source_id, amount_cents from order_discounts where order_id = $1 and origin = 'loyalty_reward'`,
    [orderId],
  );
  expect(rows[0].amount_cents).toBe(rewardLineTotal);
  expect(rows[0].source_id).toBe(rewardId);
});

it('el premio se suma al descuento competitivo, no compite con él', async () => {
  // promo 500 + premio 8000 => discount_total_cents 8500, dos filas en order_discounts
  expect(order.discount_total_cents).toBe(8500);
  expect(rows).toHaveLength(2);
});

it('descuenta los insumos de la pizza regalada', async () => {
  // order_ingredient_consumptions tiene filas del producto del premio
});

it('rechaza el canje cuando el saldo no alcanza', async () => {
  expect(res.status).toBe(409);
});

it('dos pedidos simultáneos del mismo cliente no gastan el mismo saldo', async () => {
  // saldo justo para UN canje; dos POST /orders en paralelo con Promise.allSettled
  const ok = results.filter((r) => r.status === 'fulfilled' && r.value.status === 201);
  expect(ok).toHaveLength(1);
  expect(await loyalty.balanceFor(userId)).toBe(0);
});

it('rechaza un premio sin producto, tamaño o masa', async () => {
  expect(res.status).toBe(404);
});

it('exige autenticación en /loyalty/me', async () => {
  expect((await request(app).get('/loyalty/me')).status).toBe(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/loyalty.e2e-spec.ts`
Expected: FAIL — `LoyaltyService` no existe.

- [ ] **Step 3: Implementar `LoyaltyService` y `GET /loyalty/me`**

- [ ] **Step 4: Enganchar el canje en `createOrder` y el otorgamiento en `writeTransition`**

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `npx jest test/loyalty.e2e-spec.ts test/orders-transitions.e2e-spec.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/modules/promotions src/modules/orders test/loyalty.e2e-spec.ts
git commit -m "feat(marketing): sellos de fidelidad con canje atomico dentro del pedido"
```

---

### Task 7: Devolver lo que no se usó

El gancho de liberación en `writeTransition`, para los tres estados terminales que no son `delivered`.

**Files:**
- Modify: `src/modules/promotions/loyalty.service.ts`, `order-discounts.service.ts`
- Modify: `src/modules/orders/orders.service.ts`
- Test: `backend/test/loyalty-release.e2e-spec.ts`

**Interfaces:**
- Consumes: Tasks 5 y 6.
- Produces: `LoyaltyService.releaseForOrder(manager, orderId): Promise<void>` — marca `loyalty_redemptions.released_at = now()` de las vivas del pedido y escribe un evento compensatorio positivo por la suma de los `delta` negativos del pedido (`insert into loyalty_stamp_events (user_id, delta, order_id)` con `delta = -Σ negativos`). No hace nada si no había canje, y no hace nada si ya hay una liberación (idempotente por `released_at is null`).
- Produces: `OrderDiscountsService.releaseCouponForOrder(manager, orderId): Promise<void>` — `update coupon_redemptions set released_at = now() where order_id = $1 and released_at is null`.
- `writeTransition` llama a los dos cuando `to` está en `[CANCELLED, REJECTED, EXPIRED]`, antes de escribir el estado, dentro del mismo manager. Las filas de `order_discounts` **no** se tocan: el pedido muerto no es una venta y el reporte financiero solo suma pedidos con estado de venta.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('devuelve el cupón cuando el pedido se cancela', async () => {
  expect(redemption.released_at).not.toBeNull();
});

it('el uso devuelto vuelve a estar disponible para el evaluador', async () => {
  // cupón usage_limit_total 1, usado y cancelado => el siguiente pedido lo puede usar
  expect(nextOrder.discount_total_cents).toBeGreaterThan(0);
});

it('devuelve los sellos con un evento compensatorio sobre el mismo pedido', async () => {
  const events = await dataSource.query(
    `select delta from loyalty_stamp_events where order_id = $1 order by created_at`,
    [orderId],
  );
  expect(events.map((e) => e.delta)).toEqual([-10, 10]);
  expect(await loyalty.balanceFor(userId)).toBe(balanceBefore);
});

it('devuelve cupón y sellos en un pedido pago de Mercado Pago cancelado con reembolso', async () => {
  // camino PaymentsService.refundOrder -> lockForTransition/writeTransition, sin pasar por transition()
  expect(redemption.released_at).not.toBeNull();
  expect(await loyalty.balanceFor(userId)).toBe(balanceBefore);
});

it('devuelve todo en rejected y en expired igual que en cancelled', async () => {
  // dos pedidos, dos caminos
});

it('no devuelve nada en delivered', async () => {
  expect(redemption.released_at).toBeNull();
});

it('no otorga el sello del pedido cuando el pedido muere', async () => {
  const positives = events.filter((e) => e.delta > 0 && !isCompensation(e));
  expect(positives).toHaveLength(0);
});

it('liberar dos veces no duplica la devolución', async () => {
  // llamar releaseForOrder dos veces en la misma transacción
  expect(events).toHaveLength(2);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/loyalty-release.e2e-spec.ts`
Expected: FAIL — nada libera nada.

- [ ] **Step 3: Implementar las dos liberaciones y engancharlas en `writeTransition`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npx jest test/loyalty-release.e2e-spec.ts test/payments-refund.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/promotions src/modules/orders test/loyalty-release.e2e-spec.ts
git commit -m "feat(marketing): devolver cupon y sellos en todo estado terminal que no sea entregado"
```

---

### Task 8: ABM admin y endpoints públicos

Promociones, cupones y premios, más `GET /promotions/active`.

**Files:**
- Create: `src/modules/promotions/promotions-admin.controller.ts`
- Modify: `src/modules/promotions/promotions.controller.ts`
- Modify: `src/modules/promotions/promotions.module.ts`
- Test: `backend/test/promotions-admin.e2e-spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 6.
- Produces, todas bajo `@Controller('promotions-admin')` con `@Roles(UserRole.ADMIN)` a nivel de clase:
  - `POST|GET|PATCH /promotions-admin/promotions[/:id]`
  - `POST|GET|PATCH /promotions-admin/coupons[/:id]`
  - `POST|GET|PATCH /promotions-admin/rewards[/:id]`
  - Ningún `DELETE`.
- Produces en `promotions.controller.ts`: `GET /promotions/active` → `ActivePromotionDto[]`, autenticado sin `@Roles`.
- Validación a mano, estilo `FinanceAdminController` (`parseAmountCents`, `parseCategory`, …):
  - `discountType` tiene que ser uno de los tres valores del enum; `percent` exige `discountPercent` entre 1 y 100 y prohíbe `discountAmountCents`; `fixed` exige `discountAmountCents > 0` y prohíbe `discountPercent`; `free_delivery` prohíbe los dos.
  - `daysOfWeek` tiene que ser un array no vacío de enteros entre 0 y 6, sin repetidos.
  - `startTime`/`endTime` tienen que matchear `/^\d{2}:\d{2}(:\d{2})?$/` y ser horas válidas. `startTime === endTime` se rechaza (una franja de 24h se expresa con `00:00`–`00:00`, que es ambiguo; rechazar y documentar).
  - `code` del cupón: 3-32 caracteres, se guarda tal cual y se compara case-insensitive. Código duplicado → 409.
  - `validFrom`/`validTo`: ISO; `validTo` posterior a `validFrom`.
  - Premio: `stampsRequired >= 1`, y `productId`/`sizeId`/`crustId` obligatorios. Valida que exista fila en `crust_prices` para (masa, tamaño), que el producto esté activo y no borrado, y que **no tenga grupos de modificadores obligatorios** — si los tuviera, `PricingService` rechazaría la línea y el premio sería incanjeable.
  - `PATCH` acepta `active` y solo los campos presentes; un `PATCH` vacío → 400.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
it('crea, lista y desactiva una promoción', async () => {
  // POST 201, GET la lista, PATCH { active: false }, GET ya no vigente
});

it('rechaza las combinaciones inválidas de tipo y valor', async () => {
  // percent sin discountPercent, fixed con discountPercent, free_delivery con monto => 400 cada una
});

it('rechaza days_of_week vacío, fuera de rango o con repetidos', async () => {});

it('rechaza horas mal formadas y start_time igual a end_time', async () => {});

it('acepta una franja que cruza medianoche', async () => {
  // 22:00 a 02:00 => 201
});

it('rechaza un código de cupón duplicado', async () => {
  expect(second.status).toBe(409);
});

it('rechaza un premio cuyo producto tiene modificadores obligatorios', async () => {
  expect(res.status).toBe(400);
});

it('rechaza un premio sin precio para ese par masa/tamaño', async () => {
  expect(res.status).toBe(400);
});

it('no expone DELETE en ninguno de los tres ABM', async () => {
  // tres DELETE => 404 cada uno
});

it('rechaza a staff y a cliente en todo el ABM', async () => {
  expect(staffRes.status).toBe(403);
  expect(clientRes.status).toBe(403);
});

it('GET /promotions/active devuelve las vigentes a cualquier usuario autenticado', async () => {
  expect(res.status).toBe(200);
  expect((await request(app).get('/promotions/active')).status).toBe(401);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/promotions-admin.e2e-spec.ts`
Expected: FAIL — las rutas no existen.

- [ ] **Step 3: Implementar el controller admin y el público**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npx jest test/promotions-admin.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/modules/promotions test/promotions-admin.e2e-spec.ts
git commit -m "feat(marketing): ABM admin de promociones, cupones y premios sin borrado fisico"
```

---

### Task 9: El desglose de descuentos por causa en el reporte financiero

Decisión 8: aditivo sobre lo que el reporte ya devuelve.

**Files:**
- Modify: `src/modules/finance/finance.service.ts`
- Test: `backend/test/finance-report.e2e-spec.ts`

**Wiring:** ninguno. `FinanceModule` no cambia: la query va en `FinanceService` con `dataSource.query` como las otras ocho líneas del reporte, y de `promotions` solo se importa el **tipo** `DiscountOrigin`, que no necesita provider.

**Interfaces:**
- Consumes: Tasks 1 y 5.
- Produces:

```ts
export interface DiscountByCause {
  origin: DiscountOrigin;
  labelSnapshot: string;
  amountCents: number;
}
```

`FinanceReportLines` gana `descuentosPorCausa: DiscountByCause[]`, exactamente el mismo patrón aditivo que `gastosPorCategoria: ExpenseByCategory[]`. Nuevo método privado `descuentosPorCausaLine(start, end)`, agregado al `Promise.all` de `report()` (`finance.service.ts:170-180`).

- La query agrupa `order_discounts` por `(origin, label_snapshot)`, uniendo a `orders` y filtrando por **el mismo criterio que `ventasLine`**: `orders.created_at >= $1 and orders.created_at < $2 and orders.status in ${SALE_STATUSES_SQL}`. Orden: `amount_cents desc, label_snapshot asc`.
- `margenCents` **no cambia**: el descuento ya está dentro de `orders.total_cents`, que es lo que entra al margen. El desglose es informativo.
- Invariante: `Σ descuentosPorCausa.amountCents === ventas.discountTotalCents` del mismo período.

- [ ] **Step 1: Escribir los tests que fallan**

Agregados a `backend/test/finance-report.e2e-spec.ts`, usando las constantes de fecha futura que el spec ya define (`FUTURE_DAY`) para que las aserciones exactas no se contaminen con lo que hagan los otros workers.

```ts
it('agrupa los descuentos del período por causa', async () => {
  // dos pedidos-venta en FUTURE_DAY: uno con promo 'TEST-FIN Martes' 500,
  // otro con cupón 'TESTFIN10' 300 y premio 'TEST-FIN Pizza' 8000
  expect(report.descuentosPorCausa).toEqual([
    { origin: 'loyalty_reward', labelSnapshot: 'TEST-FIN Pizza', amountCents: 8000 },
    { origin: 'promotion', labelSnapshot: 'TEST-FIN Martes', amountCents: 500 },
    { origin: 'coupon', labelSnapshot: 'TESTFIN10', amountCents: 300 },
  ]);
});

it('el desglose suma exactamente el discount_total_cents del período', async () => {
  const sum = report.descuentosPorCausa.reduce((a, d) => a + d.amountCents, 0);
  expect(sum).toBe(report.ventas.discountTotalCents);
});

it('no cuenta los descuentos de pedidos que no son venta', async () => {
  // un pedido cancelado con un descuento registrado => no aparece
  expect(report.descuentosPorCausa).toHaveLength(0);
});

it('separa quote_honor de la causa real', async () => {
  expect(report.descuentosPorCausa).toEqual([
    { origin: 'quote_honor', labelSnapshot: 'Cotización respetada', amountCents: 500 },
  ]);
});

it('devuelve el desglose vacío en un período sin descuentos', async () => {
  expect(report.descuentosPorCausa).toEqual([]);
});

it('no cambia el margen', async () => {
  // margen con y sin descuentos registrados sobre el mismo total_cents
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx jest test/finance-report.e2e-spec.ts`
Expected: FAIL — `descuentosPorCausa` es `undefined`.

- [ ] **Step 3: Implementar `descuentosPorCausaLine` y sumarlo al reporte**

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `npx jest test/finance-report.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Correr la suite completa y el lint**

Run: `npx jest --maxWorkers=2` y `npm run lint`
Expected: 0 failures, 0 errores de lint

- [ ] **Step 6: Commit**

```bash
git add src/modules/finance test/finance-report.e2e-spec.ts
git commit -m "feat(marketing): desglose de descuentos por causa en el reporte financiero"
```
