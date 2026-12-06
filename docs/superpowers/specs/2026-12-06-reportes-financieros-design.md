# Reportes financieros — design doc

**Spec padre:** [`2026-11-27-app-pedidos-pizzeria-design.md`](./2026-11-27-app-pedidos-pizzeria-design.md)
(Fase 2: "Reportes financieros completos: ventas, comisión de pasarela,
costo de ingredientes, gastos, reportes diario/semanal/mensual")

**Fecha:** 2026-12-06
**Estado:** esperando aprobación del dueño del proyecto

---

## Intención y por qué

El dueño de la pizzería hoy no tiene forma de saber si gana plata. El
backend ya sabe cuánto facturó cada pedido, cuánta mozzarella consumió y
cuánto le cobró Mercado Pago de comisión — pero cada una de esas cosas vive
en su propia tabla y ninguna se cruza con las otras. La pregunta "¿cómo me
fue ayer?" no tiene hoy ningún endpoint que la responda.

Este subsistema la responde: un reporte por período (día, semana, mes) que
pone en una sola respuesta lo que entró, lo que costó y lo que quedó, más
el período anterior para comparar.

El sesgo que gobierna todo el diseño, porque es el que eligió el dueño dos
veces durante el brainstorming: **números reales antes que números
cómodos**. La comisión es la que efectivamente cobró Mercado Pago, no una
estimación por tasa configurada. El costo de los insumos es el que tenían
cuando se consumieron, no el de hoy. Y cuando un dato falta, el reporte
dice que falta en vez de mostrar un cero.

## Objetivos

1. Un reporte financiero por período (diario, semanal, mensual) con las
   líneas de venta, comisión, costo de insumos, merma, gastos y margen.
2. Comparación contra el período inmediatamente anterior, en la misma
   respuesta.
3. La comisión de Mercado Pago que figura en el reporte es la real,
   capturada de la API de Mercado Pago en el momento en que el pago se
   aprueba.
4. El costo de insumos de un período no cambia nunca después del cierre
   del período, ni aunque se actualice el precio de un insumo.
5. ABM de gastos (`expenses`), para que la línea de gastos exista: hoy no
   hay ningún endpoint que escriba esa tabla.
6. Solo admin. Staff y repartidores no ven costos ni márgenes.
7. Un dato faltante nunca se presenta como cero.

## No objetivos

- **Comprobantes fiscales.** El spec padre ya lo dice en sus no-objetivos:
  "El módulo `finance` da reportes internos de ventas, no comprobantes
  fiscales". Nada de AFIP/ARCA, CAE, facturas ni libro IVA.
- **Margen por producto.** Se evaluó y se dejó para un plan propio:
  `order_ingredient_consumptions` está agregada por pedido
  (`UNIQUE (order_id, ingredient_id)`) y `order_items` no guarda
  `product_id`, solo `product_name_snapshot`. Atribuir costo producto por
  producto pide bajar los consumos a nivel de ítem, lo que vuelve a tocar
  el esquema de stock.
- **Pagos a repartidores como subsistema.** Lo que se le paga al
  repartidor entra al margen como gasto de categoría `repartidores`,
  cargado a mano. No se construye liquidación por viaje, por turno ni por
  repartidor.
- **Backfill de comisiones históricas.** Los pagos ya aprobados quedan sin
  comisión conocida. Guardamos `mp_payment_id`, así que un backfill es
  posible más adelante; no se hace ahora porque lo que hay en la base es
  data de prueba.
- **Tablas de snapshot, vistas materializadas o jobs de cierre.** Ver
  Enfoques.
- **Exportación a CSV/Excel/PDF.** El reporte es JSON.
- **Frontend.** Este repo es solo backend; no existe proyecto de dashboard.
- **ABM de insumos.** Sigue fuera de alcance, igual que en el plan de stock.

## Anti-objetivos

Cosas que harían fracasar esto aunque técnicamente funcione:

1. **Un cero que en realidad es un "no sé".** Un pago aprobado sin
   comisión capturada, o un movimiento de stock anterior a este cambio sin
   costo congelado, no puede sumar cero y desaparecer. El reporte tiene que
   decir cuántos hay.
2. **Un reporte pasado que cambia porque el sistema cambió de opinión.** Si
   mirás enero en marzo y el costo de insumos es distinto porque subió el
   precio del queso, o la comisión es distinta porque cambió una tasa
   configurada, el reporte no sirve para nada. Lo que sí puede mover un
   número pasado es un hecho nuevo y real: un pedido de enero cancelado en
   marzo deja de ser venta de enero. Ver "Qué cuenta como venta, y cuándo".
3. **Contar la misma mozzarella dos veces.** Si una compra de insumos
   entra como gasto *y además* el costo de consumo la cuenta, el margen
   queda sistemáticamente mal.
4. **Un margen que se ve mejor de lo que es.** El delivery que se le cobra
   al cliente es ingreso; lo que se le paga al repartidor es un costo que
   hoy no existe en ninguna tabla. Si el reporte no da forma de cargar ese
   costo, miente por omisión.
5. **Costos visibles para quien no corresponde.** `cost_per_unit_cents`
   nunca se expuso en ningún endpoint del proyecto. Un reporte financiero
   accesible a staff rompería eso.

## Restricciones

Heredadas del proyecto, no negociables en este trabajo:

- **Plata en centavos enteros** (`integer`). Cantidades físicas en
  `numeric(10,3)`. Nunca float para dinero.
- **`timestamptz` en todas las columnas de tiempo.** La lógica de negocio
  corre en el timezone del local, que vive en `store_settings.timezone`.
- **El "día" de los reportes corta a las 06:00 locales**, configurable en
  `store_settings.report_day_cutoff_hour` (ya existe, default 6).
- **Matriz de permisos del spec padre:** "Ver finanzas y márgenes | sí |
  no | no" — admin sí, staff no, repartidor no.
- **SQL parametrizado crudo** vía `manager.query`/`dataSource.query`, el
  mismo patrón que `InventoryService`, que no usa repositorios de TypeORM.
- **Validación del body a mano** en el controller (sin `class-validator`),
  mismo estilo que `OrdersController`, `ZonesController` e
  `InventoryAdminController`: un request inválido se rechaza antes de tocar
  la base.
- **Guards:** `@UseGuards(RolesGuard)` + `@Roles(...)` a nivel de clase,
  como `OrdersAdminController` e `InventoryAdminController`.
- **`transition()` sigue siendo el único que escribe `orders.status`.**
  Este subsistema no escribe en `orders` en absoluto.
- **Ningún endpoint de inventario (admin+staff) puede devolver costos.**
  Ver "Una tensión que hay que respetar".

## Enfoques

Tres formas de producir los números. Se eligió la primera.

### Elegido: agregación al vuelo

Un `FinanceService` con SQL parametrizado que suma las líneas por rango de
fechas en cada request. Sin almacenamiento intermedio.

**Por qué:** el trabajo de estabilidad que normalmente justifica
materializar ya lo hacen las dos decisiones de captura (comisión real
guardada en el pago, costo congelado en el movimiento). Con esas dos,
recalcular enero en marzo da exactamente el mismo número que daba en
enero — la propiedad que se compraría con snapshots ya está comprada más
abajo, en el dato. El volumen de una pizzería (cientos de pedidos por día)
está dos órdenes de magnitud por debajo de donde esto empieza a doler, y
cuando duela el camino de salida es un índice o una vista materializada
encima, no un rediseño.

### Descartado: snapshots diarios materializados

Un job nocturno que cierra el día comercial y guarda las líneas en una
tabla; el reporte lee la tabla.

**Por qué no:** agrega un cron, una tabla, un backfill y el problema del
día en curso (que no está cerrado y por lo tanto no está en la tabla),
todo para comprar inmutabilidad que ya tenemos. También introduce una
segunda fuente de verdad que puede divergir de las tablas base sin que
nada lo note.

### Descartado: vistas materializadas de Postgres

`CREATE MATERIALIZED VIEW` con refresh por cron.

**Por qué no:** mismo problema que los snapshots con menos control, y mete
la lógica financiera dentro de la base, donde ni los tests e2e ni el code
review la ven como código. La regla del día comercial y la fórmula del
margen son reglas de negocio; tienen que estar en TypeScript, testeadas.

---

## El diseño

### Lo que se agrega al esquema

Tres columnas nuevas, todas `nullable`, todas sin backfill. Una migración.

| Tabla | Columna | Tipo | Significado |
|---|---|---|---|
| `payments` | `fee_cents` | `integer NULL` | Comisión total que retuvo Mercado Pago. `NULL` = no sabemos. `0` = no hubo comisión (efectivo). |
| `payments` | `net_received_cents` | `integer NULL` | Lo que Mercado Pago efectivamente acreditó. |
| `stock_movements` | `unit_cost_cents` | `integer NULL` | Costo unitario del insumo congelado en el instante del movimiento. `NULL` = movimiento anterior a este cambio. |

`expenses` ya existe y no se toca: `id`, `category` (varchar),
`amount_cents` (integer), `description` (varchar), `date` (date).

Guardar `fee_cents` y `net_received_cents` por separado es deliberado: con
las dos, el reporte se puede cruzar contra lo que liquidó Mercado Pago sin
depender de una resta nuestra.

### Captura de la comisión real

Mercado Pago ya nos da el dato y lo estamos tirando. `MercadoPagoHttpClient.getPayment`
hace `GET /v1/payments/{id}` y esa respuesta trae `fee_details` y
`transaction_details.net_received_amount`; `MercadoPagoPaymentResponse`
solo mapea `id`, `status`, `external_reference` y `transaction_amount`.
**No hace falta ninguna llamada extra a la API.**

- `MercadoPagoPaymentResponse` suma `fee_details?: Array<{ type: string; amount: number }>`
  y `transaction_details?: { net_received_amount?: number }`.
- `MercadoPagoPayment` (el tipo del puerto) suma `feeCents: number | null` y
  `netReceivedCents: number | null`.
- `toMercadoPagoPayment` convierte: la comisión es la **suma de todos** los
  `fee_details[].amount` (no solo `mercadopago_fee` — lo que importa para
  el margen es todo lo que se descontó), `× 100`, redondeado una sola vez
  sobre el total. La conversión pesos→centavos sigue viviendo solo en este
  archivo, como hoy.
- **Ausente *y* vacío son `null`, nunca cero** (decisión mía, sobre el
  hallazgo del revisor). Si `fee_details` no viene, o viene como arreglo
  vacío, `feeCents` es `null`. Lo mismo para `net_received_amount`. El `0`
  lo escribe **únicamente** el camino del efectivo. La razón: Mercado Pago
  puede devolver un pago ya `approved` con la comisión todavía sin cargar, y
  como `reconcile` nunca reescribe un pago aprobado, ese `0` quedaría mal
  para siempre y en silencio (anti-objetivo 1). Un `null` se cuenta y se
  muestra; un `0` miente.

Dónde se escribe: `PaymentsService.reconcile` tiene un único `update payments
set status = $1, mp_payment_id = $2 where id = $3`. Ahí se agregan las dos
columnas. Eso alcanza porque:

- Tanto el webhook (`handleWebhookNotification`) como el sync del cliente
  (`confirmFromProvider`) desembocan en `reconcile`.
- `reconcile` es monotónico: una vez que `payments.status` es `approved`
  nunca lo vuelve a escribir. La comisión queda escrita exactamente una
  vez, en la transición a `approved`, que es justo cuando Mercado Pago la
  conoce.

**Segundo punto de escritura: el efectivo.** `OrdersService.markCashCollected`
no pasa por `reconcile` — pone `payments.status = approved` por su cuenta.
Ahí hay que escribir `fee_cents = 0` y `net_received_cents = amount_cents`.
Un pedido en efectivo tiene comisión cero, no comisión desconocida, y la
diferencia importa: el reporte cuenta los `null` y los muestra.

### Congelamiento del costo unitario

`stock_movements.unit_cost_cents` se llena al escribir el movimiento, con
el `ingredients.cost_per_unit_cents` vigente en ese instante. Dos puntos de
escritura:

**1. `InventoryService.applyConsumption`** (consumo automático al aceptar
un pedido). Hoy el loop por ingrediente hace primero el `insert into
stock_movements` y después el `update ingredients ... returning`. Hay que
**invertir ese orden**: primero el `update`, agregando `cost_per_unit_cents`
al `RETURNING`, y después el `insert` usando ese valor. Así el costo que se
congela es el que estaba bajo el lock de fila, no uno leído antes de
tomarlo.

Esto no afecta el orden global de locks que arregló el deadlock del final
review del plan de stock: el `order by ingredient_id` del `select` de
consumos sigue siendo lo que fija el orden, y las dos sentencias de una
misma iteración tocan la misma fila de `ingredients`.

**2. `InventoryService.registerMovement`** (compra/desperdicio/ajuste a
mano). El body del endpoint acepta un `unitCostCents` **opcional**:

- Si viene, se usa ese. Es el precio realmente pagado en esa compra, que
  es el número que el reporte quiere.
- Si no viene, se usa el `cost_per_unit_cents` del insumo.
- **No actualiza `ingredients.cost_per_unit_cents`.** Cargar una compra no
  puede cambiar en silencio el costo de todo lo que venga después; el costo
  del catálogo se cambia por el ABM de insumos, que sigue fuera de alcance.

Las filas que ya existen quedan en `null` para siempre. No se backfillea con
el costo actual: eso sería inventar un dato histórico que no tenemos.

### Una tensión que hay que respetar

El plan de stock fijó esta restricción: *los endpoints de inventario son
admin+staff y nunca exponen `cost_per_unit_cents`*. Este diseño la mantiene,
con una asimetría explícita:

- `POST /admin/inventory/movements` (admin+staff) **acepta**
  `unitCostCents`. Quien recibe la mercadería tipea lo que dice la factura;
  es escritura, no lectura.
- Ningún `GET` de inventario devuelve `unit_cost_cents`.
  `listStock`/`listMovements` siguen sin seleccionar ninguna columna de
  costo.
- Los costos **salen** únicamente por el reporte financiero, que es
  admin-only.

### El día comercial

El período de un reporte se define sobre el día comercial, que corre de las
06:00 locales de un día a las 06:00 locales del siguiente. Dado
`store_settings.timezone` y `store_settings.report_day_cutoff_hour`, la
fecha comercial de cualquier `timestamptz` es:

```sql
((ts AT TIME ZONE $tz) - make_interval(hours => $cutoff))::date
```

Un pedido de las 05:50 del 6 de diciembre pertenece al día comercial del 5;
uno de las 06:10, al del 6.

- **Diario:** un día comercial.
- **Semanal:** semana ISO (arranca lunes, que es `date_trunc('week', ...)`
  en Postgres) de días comerciales.
- **Mensual:** mes calendario de días comerciales.
- **Período anterior:** el día anterior, la semana ISO anterior, el mes
  calendario anterior.

`expenses.date` es un `date` sin hora: se usa tal cual, el corte de las
06:00 no lo toca.

### Qué cuenta como venta, y cuándo

**Qué:** solo pedidos cuyo estado **actual** es `accepted`, `ready`,
`on_the_way` o `delivered`. Nunca `pending_payment`, `pending_acceptance`,
`rejected`, `expired` ni `cancelled`.

Es la decisión del dueño, tomada sobre la alternativa de contar la venta
desde el momento en que el pedido llegó a `accepted` leyendo
`order_status_history`: **la venta es lo que está vivo hoy.** Un pedido
cancelado no es venta, aunque en su momento se haya aceptado y cobrado.

**El precio de esa decisión, explícito:** las ventas de un día pasado bajan
si un pedido de ese día se cancela después, y el margen de ese día cambia
con ellas. Es un hecho nuevo y real, no el sistema recalculando con precios
de hoy, pero esta línea no es inmutable y quien lea el reporte tiene que
saberlo.

**Cuándo:** el pedido entero cae en **un solo día comercial, el de
`orders.created_at`**. Venta, comisión y costo de insumos del mismo pedido
nunca se separan, así el margen diario es "el margen de los pedidos de ese
día" y no un promedio de cosas que pasaron en días distintos.

Esto resuelve una arruga real: el costo se incurre al aceptar (ahí corre
`applyConsumption`), la plata de Mercado Pago entra al aprobarse el pago
(antes de aceptar), y el efectivo entra cuando el repartidor lo cobra
(horas después). Anclando todo a `created_at`, el corte de las 06:00 no
puede partir un pedido en dos.

**Dos casos que el reporte muestra tal como son, a propósito:**

1. **Pedido cancelado después de aceptado.** La máquina de estados permite
   `accepted → cancelled`, `ready → cancelled` y `on_the_way → cancelled`.
   Ese pedido no cuenta como venta, pero su movimiento de consumo existe y
   su costo **sí** cuenta. Es correcto: la comida se usó y se perdió.
2. **Los reembolsos no restan del margen** (corrección mía sobre la fórmula
   que se había conversado, a partir del hallazgo del revisor).
   `PaymentsService.refundOrder` hace el reembolso **y** la transición a
   `cancelled`/`rejected` en la misma transacción, así que un pedido
   reembolsado siempre queda fuera de las ventas. Restar además el reembolso
   descontaría plata que nunca se sumó: el pedido quedaría contado dos veces
   en contra. La línea de reembolsos queda **informativa, fuera de la
   fórmula**, fechada por el día comercial de `refunds.created_at`.

   Consecuencia conocida de esto: si Mercado Pago retuvo su comisión en un
   pago que después se reembolsó, esa comisión es una pérdida real que el
   reporte no muestra, porque el pedido entero salió de las ventas. Es
   plata chica frente al reembolso mismo y hacerla visible pediría tratar
   los pedidos cancelados como media-venta, que es justo lo que el diseño A
   evita.

### Las líneas del reporte y la fórmula

| Línea | De dónde sale |
|---|---|
| Ventas: subtotal, delivery, descuentos, total, cantidad de pedidos | `orders` (`subtotal_cents`, `delivery_fee_cents`, `discount_total_cents`, `total_cents`), filtrado por estado y día comercial de `created_at` |
| Comisión | `payments.fee_cents` de los pagos de esos pedidos |
| Reembolsos | `refunds.amount_cents` por día comercial de `refunds.created_at` — **informativa, fuera del margen** |
| Costo de insumos consumidos | `stock_movements` `type='consumption'`, por el día comercial **del pedido** (join por `order_id`) |
| Merma | `stock_movements` `type='waste'`, por día comercial de `stock_movements.created_at` |
| Gastos | `expenses.amount_cents` por `date`, más desglose por categoría |
| Compras de insumos | `stock_movements` `type='purchase'`, por día comercial de `stock_movements.created_at` — **informativa, fuera del margen** |

```
margen = ventas.total − comisión − costoInsumos − merma − gastos
```

**Cómo se fecha cada movimiento de stock** (decisión mía; el revisor
encontró que este doc se contradecía). El consumo se fecha por el día
comercial **del pedido**, no del movimiento: la regla "un pedido, un día
comercial" manda, y `applyConsumption` corre al aceptar, que puede caer del
otro lado del corte de las 06:00 respecto de la creación del pedido. Se une
por `order_id`. Merma, compras y ajustes no tienen pedido: se fechan por su
propio `stock_movements.created_at`.

**Las compras quedan fuera del margen a propósito.** El margen resta el
**consumo**, no las compras, para que el costo corresponda a las ventas del
mismo período: comprar 40 kg de queso un lunes no destruye el margen del
lunes. La compra aparece como línea aparte, que es plata que salió de la
caja.

**Las compras de insumos no son `expenses`.** Ya viven en `stock_movements`
con `type='purchase'`. Si además se cargaran como gasto, la mozzarella se
contaría dos veces (anti-objetivo 3). La lista cerrada de categorías es lo
que lo impide: no hay categoría de mercadería.

**Signo de las cantidades** (decisión mía). `stock_movements.quantity` es
firmado y el signo ya viene normalizado por tipo, pero no en el controller:
`InventoryAdminController.parseQuantity` sólo valida (finito, distinto de
cero, hasta 3 decimales) y devuelve el valor tal cual; es
`InventoryService.registerMovement` el que lo fija —`waste` ⇒
`-Math.abs(quantity)`, `purchase` ⇒ `Math.abs(quantity)`, `adjustment` ⇒ el
signo que vino, sin tocar. Aun así el reporte usa `abs()`, a propósito:

- **Consumo:** `-quantity`. Lo escribe siempre `applyConsumption`, siempre
  negativo.
- **Merma y compras:** `abs(quantity)`. Con la normalización del service
  esto es idéntico a usar el signo, pero no depende de ella: un movimiento
  cargado por otra vía, o una regla de signo que cambie más adelante, no
  puede hacer que una merma *aumente* el margen. Para el costo lo único que
  importa es "tanta cantidad a tal precio".
- **`adjustment`: excluido de todas las líneas de costo.** Es el único tipo
  con signo libre, y por eso mismo no se puede interpretar
  económicamente: corregir un conteo no es un hecho económico. Si el ajuste
  tapa una merma real, se carga como merma.

**Redondeo: un solo punto.** `quantity` es `numeric(10,3)` y
`unit_cost_cents` es entero, así que el producto no es entero. Se suman los
productos exactos y se redondea **una vez al final**, sobre el total:
`round(sum(-sm.quantity * sm.unit_cost_cents))::bigint`. Nunca por
movimiento — redondear cada fila pierde centavos y el error crece con el
volumen. Es la misma regla de un único punto de redondeo que usa
`freezeConsumption`.

**Datos faltantes, contados y expuestos.** Las filas con el dato en `null`
no suman cero: se cuentan y el reporte las informa, para que el admin sepa
que el número está incompleto (anti-objetivo 1).

- `comisionSinDato`: cantidad de pagos aprobados del período con
  `fee_cents IS NULL`.
- `costoInsumosSinDato`: cantidad de movimientos del período con
  `unit_cost_cents IS NULL`.
- `pedidosSinConsumo` (contador agregado por mí, sobre un hallazgo del
  revisor): cantidad de pedidos-venta del período que tienen filas en
  `order_ingredient_consumptions` pero ningún movimiento de
  `type='consumption'`. `OrdersService.accept` se come a propósito los
  fallos de `applyConsumption` — "un fallo al descontar nunca rompe el
  cambio de estado" —, así que un pedido aceptado puede quedar sin consumo
  registrado y aparecer con costo cero sin que nada lo note. Ese es
  exactamente el anti-objetivo 1 y necesita su propio contador: las dos
  líneas de arriba cuentan filas con el dato en `null`, no filas que no
  existen.

### Endpoints

Todos bajo `@Roles(UserRole.ADMIN)` — admin solo, sin staff.

**`GET /admin/finance/report?period=daily|weekly|monthly&date=YYYY-MM-DD`**

`date` es la fecha de referencia y `period` elige la ventana que la
contiene. El default es **el día comercial en curso** (decisión mía), no la
fecha de calendario: antes de las 06:00 locales, "hoy" significa el día
anterior, que es el turno que todavía está abierto. Devuelve el período y el
anterior:

```jsonc
{
  "period":   { "kind": "daily", "from": "2026-12-06", "to": "2026-12-06" },
  "ventas":   { "subtotalCents": 0, "deliveryFeeCents": 0,
                "discountTotalCents": 0, "totalCents": 0, "pedidos": 0 },
  "comisionCents": 0,
  "comisionSinDato": 0,
  "reembolsosCents": 0,          // informativo, fuera del margen
  "costoInsumosCents": 0,
  "costoInsumosSinDato": 0,
  "pedidosSinConsumo": 0,
  "mermaCents": 0,
  "gastosCents": 0,
  "gastosPorCategoria": [{ "category": "alquiler", "amountCents": 0 }],
  "comprasCents": 0,             // informativo, fuera del margen
  "margenCents": 0,
  "previous": { /* mismas líneas, sin `previous` */ }
}
```

**ABM de gastos** — sin esto la línea de gastos es cero para siempre,
porque hoy no existe ningún endpoint que escriba `expenses`:

- `POST /admin/finance/expenses` — `{ category, amountCents, description, date }`
- `GET /admin/finance/expenses?from=&to=&category=`
- `PATCH /admin/finance/expenses/:id` — campos parciales
- `DELETE /admin/finance/expenses/:id`

Reglas de validación: `amountCents` entero positivo; `date` una fecha
`YYYY-MM-DD` válida; `description` no vacía; `category` uno de la lista
cerrada.

**Editar y borrar sigue permitido aunque el período ya se haya mirado**
(decisión mía). La inmutabilidad que promete este diseño es que el sistema
no cambie los números por su cuenta — precios nuevos, tasas nuevas. Que el
admin corrija un monto que tipeó mal es otra cosa, y prohibirlo volvería el
ABM inusable.

### Categorías de gasto

Lista cerrada validada **en la app**, no un enum de Postgres: agregar una
categoría después tiene que ser una línea de TypeScript, no una migración.

```
alquiler · sueldos · repartidores · servicios · impuestos ·
mantenimiento · marketing · otros
```

`repartidores` es categoría de primera clase, no un caso de `otros`: es por
donde entra al margen lo que se le paga al repartidor, que hoy no existe en
ninguna tabla (`riders` tiene `vehicle_type` y `available`; `deliveries`
tiene timestamps; pago o comisión, nada). Sin esa línea el margen queda
optimista, porque el delivery que se le cobra al cliente es ingreso sin
ningún costo que lo compense — anti-objetivo 4. Se carga a mano, con el
monto real.

No hay categoría para compra de mercadería, a propósito (ver arriba).

---

## Lo que queda a criterio del implementador

- El reparto de archivos dentro de `src/modules/finance/` (hoy solo tiene
  `entities/expense.entity.ts`, sin módulo, servicio ni controller, y no
  está registrado en `app.module.ts` — hay que registrarlo).
- Si el reporte se arma con una consulta por línea o con menos consultas
  más grandes. Las dos están bien; la legibilidad del SQL manda.
- Los nombres de las interfaces de DTO y su ubicación (junto al service,
  como `MovementDto`/`StockRowDto` en `InventoryService`, o en archivo
  aparte).
- Si hace falta agregar índices sobre las columnas de fecha que filtra el
  reporte (`orders.created_at`, `stock_movements.created_at`,
  `refunds.created_at`, `expenses.date`) y para el join de consumo por
  `stock_movements.order_id`, y cuáles.
- La organización de los archivos de test e2e y el texto exacto de los
  mensajes de error.
- Cómo se resuelve el par `timezone`/`report_day_cutoff_hour` en cada
  request (leerlo de `store_settings` cada vez o cachearlo).
