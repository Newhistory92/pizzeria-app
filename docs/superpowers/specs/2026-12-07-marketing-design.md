# Marketing: promociones, cupones, combos y sellos de fidelidad

**Estado:** esperando aprobación
**Spec padre:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md` (último ítem de Fase 2)
**Alcance:** backend (NestJS/Fastify/TypeORM/PostgreSQL)

## Intención

La pizzería necesita palancas para vender: ofertas por día y horario, cupones
para traer gente nueva, combos a precio fijo para levantar el ticket, y sellos
para que el que pidió una vez vuelva. Las tablas se crearon el día uno
justamente para no migrar después; lo que falta es todo lo que las consume.

Esto es lo último que queda de la Fase 2 del spec original: el rol repartidor,
el stock por receta y los reportes financieros ya están mergeados.

## Objetivos

1. El dueño prende y apaga promociones por día de semana y franja horaria sin
   deploy, incluyendo franjas que cruzan medianoche.
2. El dueño carga cupones por código con tope de descuento, mínimo de compra y
   límites de uso por usuario y total.
3. El dueño vende combos a precio fijo.
4. El cliente junta un sello por pedido entregado y canjea premios.
5. El cliente ve, **antes de pagar**, exactamente el descuento que se le va a
   aplicar, y nunca se le cobra peor que eso.
6. El reporte financiero dice *qué* resignó la plata, no solo cuánta.

## No objetivos

- Promociones dirigidas a un producto puntual ("martes de napolitana a $X").
  Las tablas del día uno son de alcance pedido: porcentaje o monto sobre el
  subtotal. Ver "Limitaciones conocidas".
- Acumular descuentos de subtotal. Decisión del dueño: gana uno solo.
- Ajuste manual de sellos por parte del staff, aunque las tablas lo soporten
  (`loyalty_stamp_events.order_id` es nullable justamente para eso).
- Pantallas. Esto es backend; la app y el dashboard consumen.
- Métricas de marketing más allá del desglose de descuentos por causa: nada de
  conversión por cupón, ventas por combo ni cohortes de fidelidad.

## Anti-objetivos

Cosas que harían fracasar esto aunque funcione:

1. **Que el cliente vea un número y se le cobre otro.** Si la app calcula el
   descuento por su cuenta para mostrarlo, va a desincronizarse del servidor el
   día que cambie una regla. El servidor es la única fuente del precio.
2. **Que dos ofertas se apilen sin que el dueño lo haya decidido.** Un combo de
   margen fino más la promo del martes más un cupón puede dejar un pedido
   regalado. Cada peso resignado tiene que ser una decisión explícita.
3. **Que el motor de precios se vuelva el módulo que nadie quiere tocar.** El
   spec marca `pricing` como una de las tres áreas de test no negociables
   (junto con webhooks de pago y reembolsos). Meterle seis tablas de marketing
   adentro lo convierte en el lugar donde un bug cuesta plata y nadie se anima
   a entrar.
4. **Que un pedido muerto se quede con el cupón del cliente.** Si el pedido se
   cancela, expira o se rechaza, el cupón y los sellos tienen que volver. Un
   cliente que perdió su único uso por un pedido que nunca llegó es un cliente
   que no vuelve.
5. **Que el reporte financiero muestre un descuento sin causa.** Un número que
   nadie puede explicar es un número que nadie usa.
6. **Que el cliente se pueda fabricar un descuento.** La regla "nunca peor que
   lo cotizado" (decisión 7) hace que al servidor le conviene creerle al
   cliente. Si ese dato viaja sin firma, pedir una pizza gratis es editar un
   JSON.

## Restricciones del proyecto

- **Plata en centavos enteros.** Nunca float. Las columnas de dinero terminan
  en `_cents`.
- **SQL parametrizado crudo** vía `manager.query` / `dataSource.query`, nunca
  repositorios, para toda la lógica de negocio. Es el patrón de
  `InventoryService`, `ExpensesService` y `FinanceService`.
- **La hora local se resuelve con luxon y `store_settings.timezone`**, como ya
  hace `StoreHoursService` (`DateTime.fromJSDate(when, { zone: timezone })`).
  Las promociones comparten esa definición de "ahora" con los horarios del
  local: si el local dice que son las 22:05 del martes, la promo del martes
  tiene que verlo igual.
- **`days_of_week` usa 0 = domingo … 6 = sábado**, la misma convención que
  `BusinessHours`, que convierte con `local.weekday % 7`.
- **Todo en el pedido es snapshot.** `order_items` y `order_item_halves`
  guardan nombres y precios congelados, nunca ids de catálogo vivos. Un
  producto renombrado o borrado no puede cambiar un pedido pasado.
- **El modelo de pedido de hoy exige tamaño y masa en cada línea.**
  `PricingService` rechaza un ítem sin fila en `crust_prices` para ese par
  (masa, tamaño) — `pricing.service.ts:261` — y exige los grupos de
  modificadores obligatorios del producto.
- **`PricingService` nunca acepta un precio del cliente.** Lee
  `product_sizes.base_price_cents` fresco y suma el recargo de masa. Cualquier
  línea que tenga que costar algo distinto se resuelve con un descuento, no con
  un precio inventado.
- **ABM de dinero es admin-only.** `catalog-admin`, `store-admin` y
  `finance-admin` son `@Roles(UserRole.ADMIN)`; solo `orders-admin` incluye
  staff. Marketing va con admin.
- **Secretos por `config/env.ts`**, validados con zod y obligatorios al
  arrancar. Es donde vive `JWT_SECRET`.
- **Todo estado terminal de pedido se escribe por `OrdersService.writeTransition`**.
  No por `transition()`: `PaymentsService.refundOrder` llama a
  `lockForTransition` y `writeTransition` directo, dentro de su propia
  transacción, y nunca pasa por `transition()`. Ese es justamente el camino de
  un pedido pago de Mercado Pago que se cancela, que es el caso que más le
  importa al anti-objetivo 4.

## Approaches

Se consideraron tres formas de ubicar el motor de descuentos:

**A. Módulo `promotions` con su propio evaluador; `pricing` queda puro.**
(elegido) El evaluador resuelve promos, cupones y premios y devuelve el
descuento ganador; `pricing` lo recibe ya calculado, igual que hoy recibe
`discountTotalCents`. Los combos viven en `catalog` y se expanden al cotizar y
al crear. Mantiene intacto el motor de precios, le da a la app un único
endpoint que devuelve exactamente lo que se va a cobrar, y el evaluador queda
con su propia superficie de tests, que es donde viven los casos feos: cupón
vencido, límite por usuario agotado, franja que cruza medianoche, descuento que
supera el subtotal.

**B. Todo adentro de `pricing.service`.** Menos piezas y una sola consulta de
datos. Descartado: acopla el módulo que el spec marca como no negociable en
tests a seis tablas más, y lo infla justo donde un bug se traduce en plata.

**C. Resolver los descuentos en `orders.service` al crear el pedido.** Lo más
chico de construir hoy. Descartado: el checkout no podría mostrar el descuento
sin duplicar la lógica del lado del cliente, que es el anti-objetivo 1.

## Decisiones del dueño

Tomadas en conversación, en este orden:

1. **Se implementan las cuatro features** (promos, cupones, combos, sellos).
2. **Gana un solo descuento, el mejor para el cliente.** Promo y cupón se
   calculan los dos y se aplica el mayor. El perdedor no deja rastro: si el
   cupón no ganó, no se consume ni cuenta contra sus límites, porque el cliente
   no lo gastó. El premio de sellos no compite — va aparte, como ítem gratis.
3. **Los combos son paquetes cerrados.** "Napolitana familiar + muzzarella
   familiar + Coca 1.5L", exactamente eso: sin elegir qué pizzas ni
   personalizarlas. El dueño carga un combo por cada combinación que quiera
   vender.
4. **Los combos pueden incluir bebidas y postres**, usando el tamaño "Única"
   que ya existe más una masa "Sin masa" a precio 0 que el dueño carga como
   dato desde el ABM de catálogo. Esto evita tocar el modelo de pedido en este
   proyecto. Costo aceptado: el ticket de cocina dice "masa: Sin masa" en una
   Coca-Cola.
5. **Las promos y cupones no se aplican sobre los combos.** El combo ya es la
   oferta: el descuento se calcula solo sobre las líneas que el cliente armó
   por su cuenta.
6. **El premio de sellos es un producto concreto del catálogo, automático.** El
   cliente lo canjea en el checkout, el ítem entra al pedido a $0, se descuentan
   los sellos, y la cocina lo ve como una línea normal.
7. **Nunca peor que lo cotizado.** Si entre cotizar y confirmar el descuento
   empeoró — la promo se venció, otro cliente se llevó el último uso del cupón —
   se cobra el descuento cotizado y el local absorbe la diferencia. Es la misma
   regla que el proyecto ya aplica al envío (`Math.min(quotedDeliveryFeeCents,
   zoneFeeCents)`, "si subió lo absorbe el local").
8. **El desglose por causa entra en este proyecto.** El reporte financiero pasa
   a decir "los martes costaron $X, el cupón BIENVENIDO $Y, los premios $Z", de
   forma aditiva sobre lo que ya devuelve.

## El diseño

### El combo no es un descuento, es un producto con precio

Esta es la decisión que ordena todo lo demás. Un combo entra al pedido como lo
que es: sus pizzas y bebidas reales, para que la cocina vea qué cocinar y el
stock descuente los ingredientes como en cualquier pedido. El precio fijo del
combo se reparte entre esas líneas, así que el subtotal **ya es** el precio del
combo.

Si el combo fuera un descuento, consumiría el único cupo que acordamos y un
combo con la promo del martes se anularían entre sí.

**Cada línea del combo lleva su masa fija.** `combo_items` hoy es
`(combo, producto, tamaño, cantidad)` y no alcanza: sin masa, `PricingService`
rechaza la línea. Un paquete cerrado tiene que estar completamente determinado,
igual que el premio de sellos — así el dueño puede vender un combo con masa
rellena si quiere, y el precio de cada línea no depende de nada que el cliente
elija. Eso agrega `crust_id` a `combo_items` y mueve su índice único a
`(combo, producto, tamaño, masa)`, para que un combo pueda llevar la misma
pizza en dos masas.

**Reparto del precio:** proporcional al precio de lista de cada línea, donde
"precio de lista" es lo que esa línea costaría suelta — base del tamaño más el
recargo de la masa. El reparto es **por unidad, no por línea**, porque
`order_items` guarda un `unit_price_snapshot_cents` entero que se multiplica por
la cantidad: el resto del redondeo va al precio unitario de la línea más cara.
Es la misma disciplina de "redondear una sola vez" que ya usa el consumo de
stock.

Las líneas del combo quedan marcadas con el nombre del combo, para que el motor
de descuentos las excluya (decisión 5) y para que el ticket y el recibo puedan
decir "Combo Familiar".

### El evaluador de descuentos

Vive en `promotions`. Recibe el subtotal total, el subtotal **no-combo**, el
envío ya resuelto, el usuario, el momento (un `Date`), y opcionalmente un código
de cupón. Devuelve, como máximo, un descuento ganador: su tipo, su origen y su
monto en centavos.

Qué evalúa:

- **Promociones activas**: `active = true`, el día local está en
  `days_of_week`, y la hora local cae dentro de `[start_time, end_time)`. Una
  franja que cruza medianoche (`22:00`–`02:00`) es la que tiene
  `end_time <= start_time`: ahí la pertenencia es `hora >= start OR hora < end`,
  y el día que importa es el del *inicio* de la franja. A las 00:30 del
  miércoles, la promo "martes 22:00–02:00" sigue vigente.
- **El cupón del código**, si vino: existe, `active`, dentro de
  `[valid_from, valid_to]`, y ninguno de los dos límites de uso está agotado.
  Los usos se cuentan sobre `coupon_redemptions` vivas (ver "Devolver lo que no
  se usó").
- **Tope**: un cupón `percent` con `max_discount_amount_cents` nunca da más que
  ese tope.

Reglas de plata, en orden:

1. **El mínimo de compra del cupón se mide contra el subtotal completo**, combos
   incluidos: es lo que el cliente efectivamente gasta, y rechazarle un cupón a
   quien pidió $22.000 porque $20.000 vinieron en combo no se puede explicar.
   El **descuento**, en cambio, se calcula solo sobre el subtotal no-combo
   (decisión 5). Son dos números distintos a propósito.
2. Un `percent` es `floor(subtotal_no_combo * percent / 100)`. Redondeo hacia
   abajo, una sola vez: el cliente nunca recibe un centavo que el dueño no
   decidió.
3. `free_delivery` no toca el subtotal: vale el envío ya resuelto de ese pedido.
4. Gana el que más plata le da al cliente, comparando montos en centavos. Un
   `free_delivery` en un pedido con envío $0 vale $0: no puede ganar y no se
   registra. Un descuento de $0 nunca se registra.
5. **Topes por tipo:** un descuento de subtotal nunca supera el subtotal
   no-combo; un `free_delivery` nunca supera el envío. El total de un pedido
   nunca es negativo — `PricingService` ya tira error si lo fuera
   (`pricing.service.ts:170`), y acá el tope lo hace imposible.
6. Empate: gana la promoción. Es automática y el cliente no la pidió; el cupón
   queda sin gastar y sirve para otro pedido.

### Dónde se enchufa

`PricingService` no cambia de forma: ya recibe `discountTotalCents` y ya calcula
`total = subtotal + envío - descuento`. Lo que cambia es que ahora alguien se lo
pasa de verdad.

El orquestador (`OrdersService`, y el endpoint de cotización) hace: expandir
combos → pedir precios a `pricing` → pedirle el descuento al evaluador →
re-armar el total. El evaluador nunca consulta precios; `pricing` nunca consulta
promociones.

### El endpoint de cotización, y el precio que se cobra

`POST /orders/quote`, autenticado como cliente. Entra el carrito (los ítems que
el cliente armó, los combos por id, la dirección para el envío, el código de
cupón si lo tipeó, el premio si lo quiere canjear) y sale el desglose completo:
subtotal, qué descuento ganó y por cuánto, envío, total, y el motivo si el cupón
fue rechazado.

Cotizar no reserva, no consume y no escribe nada: dos clientes pueden cotizar el
último uso de un cupón y solo el primero en crear el pedido se lo lleva.

**La cotización vuelve firmada.** El desglose incluye un token opaco: un HMAC
sobre el usuario, una huella del carrito, el descuento calculado y un
vencimiento corto, con un secreto propio en `config/env.ts` (no `JWT_SECRET`:
otro propósito, otro secreto). Crear el pedido manda ese token de vuelta.

Sin firma, la decisión 7 es un agujero: al servidor le conviene creerle al
cliente sobre cuánto le cotizaron, y "pedí una pizza gratis" se vuelve editar un
JSON (anti-objetivo 6). Con firma, el servidor puede confiar en un número que él
mismo calculó hace cinco minutos, sin guardar nada.

**Al crear el pedido**, el servidor re-evalúa todo de cero y aplica el mayor
entre el descuento fresco y el cotizado (verificado por firma, vigente, y para
ese mismo carrito y usuario):

- Si el fresco gana o empata, es un pedido normal: se registra su origen real y,
  si fue un cupón, se consume su uso.
- Si el cotizado era mejor, se aplica el cotizado y se registra con origen
  `quote_honor`. **No se consume el cupón ni se acredita la promo**, porque la
  promo no estaba vigente y el cupón ya no tenía usos: los límites que puso el
  dueño siguen siendo reales. Lo que el local absorbió queda con nombre propio y
  el reporte lo puede sumar aparte: "respetar precios cotizados nos costó $X".
- Sin token (o vencido, o de otro carrito), se cobra el fresco. No es un error:
  es el precio del momento.

### Los sellos

Se otorga **un sello por pedido entregado**, no por monto (supuesto 2 del spec
padre), escrito junto a la transición a `delivered` dentro de la misma
transacción. Como el state machine garantiza que `delivered` se alcanza una sola
vez y no tiene transiciones de salida, el sello no puede duplicarse. Un pedido
que terminó gratis con un premio igual suma su sello: es un pedido entregado.

El saldo del cliente es la suma de los `delta` de sus `loyalty_stamp_events`. No
hay columna de saldo: el ledger es la verdad.

**Canjear un premio** es parte de crear el pedido, no un paso aparte. El cliente
manda el id del premio, y si el saldo alcanza: el ítem entra al pedido, se
escribe un evento negativo por los sellos que costó, y se registra el canje.
Todo dentro de la transacción del pedido.

El premio queda totalmente determinado por su fila: producto, tamaño y masa. Sin
elección y sin extras. Eso hace que su precio sea inequívoco y que nadie se
lleve gratis una masa rellena de $1.800. Es la misma lógica del combo cerrado
que el dueño ya eligió. El ABM valida al guardar el premio que ese producto no
tenga grupos de modificadores obligatorios: si los tuviera, `PricingService`
rechazaría la línea y el premio sería incanjeable.

**Cómo entra el ítem gratis, en plata.** Como una línea normal más: el premio va
dentro de los ítems que se le pasan a `PricingService`, que lo precia a precio
de lista como a cualquier otro. Después, el orquestador registra un descuento de
exactamente ese monto con origen `loyalty_reward`.

Esto tiene tres consecuencias buscadas: `pricing` no se enteró de que existe la
fidelidad (la razón de ser del approach A); el stock descuenta los ingredientes
de la pizza regalada, porque `InventoryService.freezeConsumption` trabaja sobre
`priced.items` y la línea está ahí; y el reporte financiero muestra el costo de
lo regalado contra un ingreso neto cero para esa línea, con la causa al lado.

El premio no compite por el cupo único de descuento (decisión 2): ese cupo es
entre promo y cupón. El premio se suma, y el `discount_total_cents` del pedido
es la suma de los dos.

### `free_delivery` en los libros

El pedido guarda **el envío real** en `delivery_fee_cents` y un descuento por
ese mismo monto. No se guarda el envío en cero: el reporte financiero suma
`delivery_fee_cents` y `discount_total_cents` directo de `orders`, y un envío
escrito en cero haría desaparecer la plata resignada de las dos columnas —
ingreso más bajo, sin causa en ningún lado (anti-objetivo 5).

El envío se resuelve primero con la regla que ya existe
(`Math.min(quotedDeliveryFeeCents, zoneFeeCents)`) y el descuento se calcula
sobre ese resultado.

**Invariante:** la suma de los descuentos de un pedido es igual a su
`discount_total_cents`. Vale para los tres orígenes y es lo que hace que el
desglose del reporte cierre con el total.

### Candados

El default de Postgres es READ COMMITTED, así que "está todo en una transacción"
no alcanza: dos pedidos simultáneos del mismo cliente pueden leer 10 sellos los
dos, gastar 10 cada uno y dejar el saldo en -10. Lo mismo con los límites de uso
de un cupón. Y el diseño saca a propósito la fila que uno lockearía naturalmente
("no hay columna de saldo").

Dentro de la transacción de crear el pedido, y **siempre en este orden** para no
armar un deadlock cruzado — la misma disciplina del `order by ingredient_id` que
arregló el deadlock del plan de stock:

1. `select ... for update` sobre la fila de `coupons`, antes de contar sus
   canjes vivos.
2. `select ... for update` sobre la fila de `users` del cliente, antes de sumar
   su saldo de sellos.

### El desglose en el reporte financiero

Decisión 8. El reporte gana una línea nueva, aditiva: los descuentos del período
agrupados por causa, cada uno con su origen (`promotion`, `coupon`,
`loyalty_reward`, `quote_honor`), el nombre o código con el que se aplicó, y el
monto. La respuesta que hoy consume el dashboard no cambia de forma; se le suma
un campo.

Como el reporte ya trae `discountTotalCents` del período, el desglose tiene que
sumar exactamente eso. Es la misma invariante de arriba, mirada desde el período
en vez del pedido.

### Devolver lo que no se usó

Un pedido que muere tiene que devolver lo que consumió. Los estados terminales
son cuatro: `delivered`, `cancelled`, `rejected`, `expired`. En los tres que no
son `delivered`:

- **El cupón vuelve.** La fila de `coupon_redemptions` se marca liberada (no se
  borra: el proyecto ya usa borrado lógico en `products.deleted_at`, y así el
  dueño puede ver que el cupón se usó y se devolvió). Los límites de uso cuentan
  solo las vivas.
- **Los sellos vuelven**, con un evento compensatorio positivo sobre el mismo
  pedido. El ledger es append-only y se explica solo: ganó 10, gastó 10, le
  devolvieron 10. El canje del premio se marca liberado igual que el cupón.
- **El sello del pedido no se otorga**, porque solo se otorga al entregar.

El gancho va en **`writeTransition`**, que es la escritura de estado que
comparten `transition()` y `PaymentsService.refundOrder`, y que corre dentro de
la transacción de quien la llama. Colgarlo de `transition()` dejaría sin
devolución exactamente a los pedidos pagos que se cancelan con reembolso, que
son los que más duelen.

### Cambios de esquema

Seis, todos aditivos y sin backfill:

1. **`free_delivery` como valor nuevo** en los dos enums de Postgres
   (`promotion_discount_type` y `coupon_discount_type`). Son enums separados a
   propósito y los dos lo necesitan. No hay constraints `CHECK` atando el tipo a
   sus columnas de valor, así que el agregado es limpio.
2. **Tabla `order_discounts`**: qué descuento se aplicó a un pedido y por
   cuánto — origen (`promotion` | `coupon` | `loyalty_reward` | `quote_honor`),
   el id de la fila de origen (nulo en `quote_honor`), **el nombre o código con
   el que se aplicó, congelado**, y el monto en centavos. El snapshot va porque
   una promo renombrada relabelaría todos los pedidos pasados agrupados por su
   id — el mismo motivo por el que el proyecto guarda nombres y no ids en los
   ítems del pedido. Va como tabla y no como columnas en `orders` para que
   `orders` no engorde y para que un futuro "ahora sí acumulamos" no necesite
   otra migración.
3. **`loyalty_rewards` gana `product_id`, `size_id` y `crust_id`**: el premio
   concreto (decisión 6). `description` sigue siendo el texto que ve el cliente.
4. **`coupon_redemptions` gana `released_at` nullable**, y `loyalty_redemptions`
   también: la liberación lógica.
5. **`order_items` gana `combo_name_snapshot` nullable**: de qué combo salió esa
   línea, respetando la regla de que el pedido guarda nombres y no ids de
   catálogo.
6. **`combo_items` gana `crust_id`**, y su índice único pasa a incluirlo.

Las tres tablas de marketing con ABM (`promotions`, `coupons`,
`loyalty_rewards`) **nunca se borran físicamente**: `active = false` y borrado
lógico, con las FK en `RESTRICT` como ya hace `coupon_redemptions.coupon_id`. Un
pedido pasado no puede quedar apuntando al vacío.

### Endpoints

Públicos (cliente autenticado):

- `POST /orders/quote` — el desglose firmado de arriba.
- `GET /promotions/active` — las promos vigentes ahora, para que la app pueda
  mostrar "hoy 20%".
- `GET /loyalty/me` — saldo de sellos y premios a los que llega.
- Los combos activos se suman al catálogo público que ya existe.

Admin (`@Roles(UserRole.ADMIN)`, sin staff):

- ABM de promociones, de cupones y de premios, sin DELETE físico.
- ABM de combos, junto al resto del catálogo.

Crear pedido acepta cuatro cosas nuevas: los combos por id, el código de cupón,
el id del premio a canjear, y el token de la cotización.

## Limitaciones conocidas

- **No hay promos por producto.** "Martes de napolitana" no se puede expresar:
  las promos son porcentaje o monto sobre el subtotal. El dueño puede
  aproximarlo con un combo de un solo ítem, pero los combos no tienen ventana
  horaria, así que estaría activo toda la semana. Resolverlo es un cambio de
  modelo (a qué se aplica un descuento) que merece su propio proyecto.
- **Una bebida en un combo arrastra la masa ficticia.** Decisión 4. El arreglo
  de fondo — que el pedido acepte líneas que no son pizza — es un proyecto de
  catálogo/pedidos, no de marketing, y además destrabaría vender bebidas
  sueltas, que hoy tampoco se puede.
- **No hay reporte de ventas por combo.** `order_items` guarda el nombre del
  combo, no su id, siguiendo la regla de snapshots del proyecto. Agrupar por
  combo renombrado mentiría. Si el dueño lo pide, se agrega el id.
- **Honrar una cotización puede exceder en plata el límite de un cupón.** Un
  cupón de 100 usos puede terminar costando algo más que 100 descuentos si hubo
  checkouts simultáneos en el borde. El exceso está acotado a la ventana de
  cotización, queda registrado como `quote_honor` y no consume usos. Es el
  precio de la decisión 7.

## Qué queda a criterio de quien construya

- Cómo se parten los archivos del módulo `promotions` y si los tres ABM de
  admin comparten un controller o van separados.
- Los mensajes exactos de error de validación.
- Si el evaluador cachea `store_settings` o lo consulta por cotización.
- La vida del token de cotización (unos minutos) y la forma exacta de la huella
  del carrito, siempre que dos carritos distintos no compartan huella.
- La organización de los archivos de test, respetando que el proyecto corre
  solo `*.e2e-spec.ts`.
- Si la expansión de combos vive en `catalog` o en el orquestador del pedido.
