# Marketing en el dashboard: cómo van las promos y cómo se cargan — design doc

> Contraparte de dashboard del módulo de marketing del backend, que ya está
> construido y mergeado en `main`
> (ver `docs/superpowers/specs/2026-12-07-marketing-design.md`, cuyo alcance
> excluía explícitamente las pantallas: «Esto es backend; la app y el
> dashboard consumen»).

**Estado:** pendiente de aprobación del dueño.

**Nota de ubicación:** este documento se escribió desde el worktree de
Finanzas, que está en pausa. **No está commiteado ahí a propósito**, para no
mezclar marketing en esa rama. Tiene que commitearse a `main` desde el
worktree propio de marketing cuando arranque la ejecución.

---

## Intención y por qué

El backend de marketing está entero: promociones por día y franja horaria,
cupones con código y límites, combos a precio fijo, y sellos de fidelidad con
premios canjeables. Nada de eso tiene pantalla. Hoy el único modo de cargar
una promo es pegarle a la API a mano, y el único modo de saber si una promo
sirve es mirar el desglose de descuentos por causa en Finanzas, que te dice
cuánto resignaste en total por promociones pero no cuánto resignó *cada una*.

El dueño quiere las dos mitades: un lugar donde ver cómo van, y un lugar
donde cargarlas. La principal es la de "cómo van" — es lo que mira un lunes
a la mañana para decidir si cambia algo.

El shell ya reservó el lugar: `dashboard/components/shell/nav-items.ts`
declara el ítem `/marketing` en la sección "Negocio" con `roles: ['admin']`,
y `nav-icon.tsx` ya tiene su ícono. Pero `dashboard/app/(shell)/marketing/`
no existe, así que hoy ese link del sidebar da 404 a cualquier admin que lo
toque. Esto arregla eso.

## Objetivos

1. Una pantalla `/marketing`, solo admin, con dos pestañas.
2. **Pestaña principal, "Cómo van":** por cada promoción, cupón y premio de
   fidelidad, cuánta plata se resignó en el período y cuántos pedidos lo
   usaron. Por cada combo, cuántos se vendieron y cuánta facturación
   trajeron. Para cupones, además, el gastado contra el límite de toda la
   vida del cupón.
3. **Segunda pestaña, "Carga":** alta y edición de los cuatro conceptos
   (promociones, cupones, combos, premios), con activar/desactivar en lugar
   de borrar.
4. **En el backend, lo que falta:** un endpoint de resumen que alimente la
   pestaña principal, un `GET` de masas que hoy no existe y que los editores
   de premio y de combo necesitan para sus selectores, y **registrar los
   combos vendidos a nivel pedido**, que hoy no se guarda (decisión del
   dueño; ver "Los combos vendidos no se guardan").
5. El total de plata resignada de la pantalla cierra contra el desglose por
   causa que ya muestra Finanzas. Nunca dos números distintos para lo mismo.

## No objetivos

- **Atribución causal.** La pantalla dice cuánto costó cada promo y cuántos
  pedidos la usaron. No dice si la promo *trajo* esos pedidos: alguien que
  iba a pedir igual y encima se llevó el descuento se ve idéntico a alguien
  que vino por la promo. Los datos no distinguen eso y la pantalla no va a
  fingir que sí. Ver "Limitaciones conocidas".
- **Gráfico de tendencia.** La tendencia en el tiempo ya está en Finanzas.
  Acá es una tabla para comparar promos entre sí dentro de un período.
- **Plata resignada por combos.** No es recuperable (ver "Limitaciones
  conocidas"). Los combos se miden con cantidad vendida y facturación.
- **Recontar el historial de combos.** El contador exacto se guarda de acá en
  adelante; los pedidos viejos no se pueden recontar y la pantalla no va a
  inventar un número para ellos.
- **Promos de todo el día.** El dueño confirmó que sus promociones siempre
  van con franja horaria. El backend no cambia por esto.
- **Ajuste manual de sellos.** Sigue siendo no-objetivo, igual que en el
  design doc del backend.
- **Ver el saldo de sellos de un cliente puntual.** `GET /loyalty/me`
  devuelve el saldo del usuario del token, no sirve para que el admin mire
  el de otro, y no se va a construir ese endpoint acá.
- **Borrado físico.** No existe y no se agrega.

## Anti-objetivos

Cosas que harían fracasar esto aunque funcione:

- **Que Marketing y Finanzas muestren dos totales distintos de la misma
  plata.** Es la falla más grave posible acá: destruye la confianza en los
  dos números a la vez. El enfoque elegido lo vuelve imposible por
  construcción.
- **Que una promo que no se usó nunca sea invisible.** Si la pantalla solo
  listara lo que disparó, el caso que el dueño entra a buscar —algo que anda
  mal— sería justamente el que no aparece.
- **Que renombrar una promo parta su historia en dos filas.**
- **Que la pantalla prometa borrar algo.** El backend no borra: desactiva.
  Una pantalla que diga "Eliminar" miente sobre lo que pasa y sobre lo que
  les pasa a los pedidos que ya la usaron.
- **Tocar la rama de Finanzas**, que está en pausa a mitad de revisión.

## Restricciones

Del proyecto, heredadas y no negociables:

- **Plata siempre en centavos enteros.** Toda columna y todo campo de dinero
  termina en `_cents`. `discountPercent` no es dinero (0-100) y vive en una
  columna excluyente con `discountAmountCents`.
- **Un dato faltante nunca se muestra como cero.** Igual que en Finanzas.
- **Día comercial, no día calendario.** El período se resuelve con el mismo
  criterio que Finanzas, respetando `store_settings.timezone` y
  `store_settings.report_day_cutoff_hour` (ese es el nombre real de la
  columna). Ojo: `resolveBusinessDayWindowUtc` **no** es un helper puro de
  `business-day.ts` — es un método público de `FinanceService`, porque
  necesita leer `store_settings`. Reusarlo significa inyectar
  `FinanceService`, no importar una función (ver "Lo decidido").
- **Sin dependencias nuevas**, ni en el backend ni en el dashboard.
- **Contraste 4.5:1**, también sobre vidrio. Ojo: la verificación de
  contraste de Finanzas encontró que `--color-text-muted` no llega a 4.5:1
  en varias zonas reales. Esta pantalla no debería apoyarse en ese token
  para texto que importe hasta que esa decisión se resuelva.
- **Solo admin.** Toda la superficie *admin* de marketing exige
  `@Roles(UserRole.ADMIN)` sin excepción, combos incluidos. El enum es
  `UserRole { CUSTOMER, ADMIN, STAFF, RIDER }`. (`GET /promotions/active` y
  `GET /loyalty/me` son del mismo módulo pero están abiertos a cualquier rol
  autenticado; esta pantalla no los usa.)
- **No tocar el interior de Pedidos, Productos, Stock ni Finanzas.**

## Enfoques considerados

### Dónde vive el cálculo de "cómo van"

Las tres opciones dan la misma pantalla; cambia dónde se calcula el total.

1. **Un endpoint de resumen** (`GET /admin/marketing/summary?from&to`) que
   devuelve exactamente las filas de la pestaña principal, combos incluidos.
   Un solo pedido desde el browser, y el total que tiene que cerrar contra
   Finanzas se calcula en un solo lugar del backend, testeable directamente
   contra el desglose por causa que ya existe. Contra: es un endpoint con
   forma de pantalla; otro consumidor que quisiera solo el uso de cupones se
   lleva todo el bloque.
2. **Endpoints chicos que la pantalla junta**: uno de uso de promos, otro de
   ventas de combos, otro de límite por cupón. Más prolijo como API
   reutilizable, pero el total de la pantalla se arma en el browser, que es
   exactamente donde el "cierra con Finanzas" se puede romper sin que nadie
   se entere.
3. **Estirar el endpoint de Finanzas**, que ya calcula el desglose por
   causa. Cero duplicación y el invariante sería estructural, pero le mete
   datos de marketing a una respuesta que Finanzas no muestra, los combos no
   tienen nada que ver con el cálculo del margen, y obliga a tocar la rama de
   Finanzas que quedó parada a mitad de revisión.

**Elegido: el 1.** El riesgo real es que las dos pantallas muestren totales
distintos, y esta forma lo vuelve imposible por construcción. La objeción
—endpoint con forma de pantalla— es menor: hoy el único consumidor es esta
pantalla, y partirlo después es barato.

### Dónde vive el código nuevo del backend

En el módulo de promociones (`backend/src/modules/promotions/`), que es donde
ya viven las entidades, reusando el cálculo de ventana de día comercial de
finanzas en lugar de duplicarlo. No se crea un módulo `marketing` nuevo: no
hay nada que justifique otro módulo cuando el dominio ya tiene el suyo.

### Combos en la pestaña principal

Se consideró dejarlos afuera, porque miden algo distinto que el resto y
mezclarlos en una tabla invita a leer mal las columnas. El dueño los quiere
adentro. Se resuelve poniéndolos en su propia sección, con sus propios
encabezados, no como filas más de la misma tabla.

## Lo decidido

### La pantalla

Ruta `dashboard/app/(shell)/marketing/page.tsx`, envuelta en un segundo
`SessionGate` anidado con `requiredRoles={['admin']}`, siguiendo el patrón de
`/stock`. El link del sidebar ya existe y ya está restringido a admin; el
gate es la defensa real, no el link.

Barra común a las dos pestañas: el selector de pestaña (`role="tablist"` /
`role="tab"` / `aria-selected`, estado local, sin routing por pestaña) y, en
la pestaña principal, el selector de período. El botón de alta vive en la
pestaña de carga, no en la barra común, porque en la principal no tendría
qué crear.

Tema: igual que Finanzas, sin `theme-ops-light`. Marketing es una pantalla de
Negocio, no de Operación.

### Pestaña "Cómo van"

Selector de período idéntico al de Finanzas: ayer / semana / mes, sobre el
día comercial. El día comercial en curso lo decide el servidor, nunca el
reloj del browser.

Arriba, el total de plata resignada en el período. Ese número tiene que ser
el mismo que el desglose por causa de Finanzas para el mismo período: es el
invariante central de la pantalla.

Después, dos secciones:

**Promociones, cupones y premios.** Una fila por cada uno, con:
- nombre (de la promo o el premio) o código (del cupón), más una marca de
  cuál de los tres es;
- plata resignada en el período;
- cantidad de pedidos que lo usaron en el período;
- para cupones únicamente, el gastado contra el límite total
  (`usageLimitTotal`), que es de **toda la vida del cupón**, no del período.
  Un cupón sin límite muestra el consumido sin denominador, no un cero ni un
  guión ambiguo.

Qué filas aparecen:
- **Todas las promos, cupones y premios activos**, incluso los que no se
  usaron ni una vez en el período, con cero. Un cero es la señal que el dueño
  entra a buscar; esconderlo vacía la pantalla de su propósito. La regla vale
  igual para los tres: un premio activo que nadie canjeó aparece en cero.
- Los **inactivos solo si tuvieron movimiento** dentro del período. Una promo
  apagada hace meses no ensucia la lista, pero una que se apagó el martes
  pasado sigue explicando la plata de ese martes.
- Una fila para la **plata honrada por cotización vieja** (origen
  `quote_honor`), que no es una promo que nadie armó pero es plata resignada.
  Sin ella el total no cierra. Se etiqueta por lo que es, no como si fuera
  una promoción.

**Combos.** Sección aparte, con sus propios encabezados: cantidad vendida y
facturación del período. **No** lleva columna de plata resignada: el combo no
es un descuento y esa diferencia no se puede reconstruir (ver "Limitaciones
conocidas"). La sección lleva una línea que lo explique, para que la ausencia
de la columna se lea como una decisión y no como un bug.

Como el contador exacto se empieza a guardar recién ahora, un período
anterior a ese momento **no tiene dato, y no se muestra como cero** — sería
mentir diciendo que no se vendió ningún combo. La pantalla lo distingue sin
necesidad de una fecha hardcodeada: si en la ventana hay líneas de pedido con
`combo_name_snapshot` pero no hay registros del contador nuevo, el dato
falta. En ese caso la sección dice que no hay dato para ese período y por
qué.

Agrupación **por id, no por nombre**, en las cuatro familias: así renombrar
una promo o un combo no parte su historia en dos filas. `order_discounts`
guarda `source_id` (sin FK) justamente para esto, además del
`label_snapshot`; para combos, el id lo aporta el registro nuevo (ver abajo).
El nombre que se muestra es el actual, el de la entidad, no el snapshot.

Tocar una fila abre el editor de esa entidad: el mismo modal que la pestaña
de carga, no una pantalla aparte.

### Pestaña "Carga"

ABM de los cuatro conceptos. Dado que son cuatro editores bastante distintos
entre sí, la pestaña se organiza en secciones (promociones, cupones, combos,
premios), cada una con su lista y su botón de alta. La forma exacta de esa
organización —secciones apiladas, sub-pestañas, acordeón— la resuelve el
builder (ver "Lo que decide el builder").

**Nada se borra.** El control es activar/desactivar, vía `PATCH` con
`{ active: false }`. La confirmación de dos pasos del patrón del proyecto se
usa igual, pero el texto dice lo que realmente pasa: que deja de aplicarse de
acá en adelante y que los pedidos que ya la usaron no se tocan. Nunca
"eliminar", nunca "no se puede deshacer" (desactivar sí se deshace).

Las validaciones del backend se reproducen en el formulario, porque son
varias y porque depender del 400 para descubrirlas es mala experiencia. Las
que importan:

- **Combinación de tipo y valor** (`assertDiscountCombo`): `percent` exige
  `discountPercent` entero 1-100 y **prohíbe** mandar `discountAmountCents`;
  `fixed` exige `discountAmountCents` entero > 0 y prohíbe `discountPercent`;
  `free_delivery` prohíbe los dos. Mandar la columna que no corresponde es
  400, no se ignora.
- **Días de la semana**: array no vacío, enteros 0-6 (0 = domingo), sin
  repetidos.
- **Franja horaria**: `startTime` y `endTime` no pueden ser iguales. El
  formulario lo impide en vez de dejar que el backend lo rechace.
- **Código de cupón**: 3 a 32 caracteres, único sin distinguir
  mayúsculas. El duplicado devuelve **409**, no 400: el formulario tiene que
  manejar ese caso aparte y mostrarlo sobre el campo del código.
- **Vigencia del cupón**: `validTo` posterior a `validFrom`.
- **Premio canjeable** (`assertRewardPriceable`): el producto tiene que
  existir, estar activo y no borrado lógicamente; tiene que haber precio para
  el par (masa, tamaño); y el producto **no puede tener ningún grupo de
  modificadores obligatorio**, porque entonces el premio sería incanjeable.
  Son tres errores distintos y el formulario los muestra tal cual vienen.
- **`PATCH` parcial**: para promociones, cupones y premios, un body sin
  ningún campo reconocido es 400. **Para combos no**:
  `CatalogAdminController.updateCombo` no tiene esa guarda — un body vacío
  cae a los valores actuales, corre el `UPDATE` y devuelve 200. El
  formulario de combos no puede apoyarse en ese 400 y tiene que impedir el
  guardado vacío por su cuenta.
- Y un detalle que el builder tiene que saber: si se cambia `discountType`,
  el backend pone en `null` el valor del tipo viejo, así que alcanza con
  mandar el tipo nuevo y su valor.
- **Combos**: `items` no puede ser vacío, cada ítem es (producto, tamaño,
  masa, cantidad > 0), la masa es obligatoria, y en `PATCH` mandar `items`
  **reemplaza la lista entera**, no hace un diff. El índice único es
  (combo, producto, tamaño, masa), así que el mismo producto puede ir dos
  veces en masas distintas y el formulario tiene que permitirlo.

Sobre el selector de masa: bebidas y postres se cargan con el tamaño "Única"
y una masa "Sin masa" a precio 0. Es intencional, viene del diseño del
backend; el selector va a mostrar esa opción ficticia y está bien.

### Los combos vendidos no se guardan: hay que guardarlos

Hoy un combo no queda registrado como tal. Al crear el pedido,
`CombosService.expandCombos` lo expande en **una línea de `order_items` por
cada producto que lo compone**, todas con el mismo `combo_name_snapshot` y
con el precio fijo ya repartido entre ellas. De ahí no se puede recuperar
cuántos combos compró alguien: sumar cantidades cuenta componentes, contar
líneas depende de cuántos ítems tenía el combo en ese momento, y como
`comboIds` es un array, dos combos iguales en un mismo pedido producen dos
juegos de líneas idénticos e indistinguibles de uno solo.

El dueño eligió el contador exacto antes que una aproximación. Se agrega una
tabla **`order_combos`**: una fila por combo comprado en un pedido, con
`order_id`, `combo_id` (FK a `combos`, en `RESTRICT` como el resto),
`combo_name_snapshot`, el precio fijo del combo en centavos al momento de la
compra, y `quantity` (cuántas veces el mismo combo entró en ese pedido). Se
escribe en la misma transacción que crea el pedido, junto a las líneas
expandidas, que siguen existiendo igual porque son las que ve la cocina.

Esto resuelve tres cosas de una: el conteo exacto, la facturación a nivel
combo sin el ruido del redondeo del reparto, y la agrupación por id en vez de
por nombre.

Lo que no resuelve: **el historial**. Los pedidos anteriores no tienen filas
en `order_combos` y no se pueden reconstruir. Por eso la pantalla distingue
"no hay dato" de "cero" (ver la pestaña principal).

### Endpoint nuevo: resumen de marketing

`GET /admin/marketing/summary`, admin-only. Toma **`period` y `date`**, igual
que `GET /admin/finance/report`: `period` obligatorio y de catálogo cerrado
(`daily` | `weekly` | `monthly`), `date` opcional — ausente significa el día
comercial en curso, pero un `YYYY-MM-DD` mal formado es 400, nunca cae al
default en silencio. No toma `from`/`to`.

La ventana se resuelve en el servidor en dos pasos, los mismos que usa
`FinanceService.report`: `resolveWindow(period, businessDate)` (función pura
de `business-day.ts`) da el rango de días comerciales, y
`FinanceService.resolveBusinessDayWindowUtc(from, to)` lo convierte a los
límites UTC de la consulta. El día comercial de base, cuando no vino `date`,
sale de `currentBusinessDate` con la configuración real de `store_settings`.

El motivo es importante: el inicio de semana y los bordes de mes del día
comercial los calcula `resolveWindow` en el backend. Si el endpoint tomara
`from`/`to`, la pantalla tendría que reimplementar ese cálculo en el browser
— que es exactamente la duplicación que el enfoque elegido buscaba evitar, y
la forma precisa en que el criterio de aceptación 4 se rompería en silencio
para "semana" y "mes".

La respuesta incluye además **`currentBusinessDate`**, el día comercial en
curso según el servidor. Hace falta porque hoy el único endpoint que lo
expone es `GET /admin/finance/series`, **que no está en `main`**: vive solo en
la rama de Finanzas, que está en pausa. Devolverlo acá deja a Marketing
independiente de esa rama, que es lo que corresponde cuando no se sabe cuándo
va a mergear.

Devuelve, para la ventana resuelta:
- las filas de promociones, cupones y premios, con plata resignada y cantidad
  de pedidos, agrupadas por `source_id`, más el nombre actual de la entidad y
  su estado `active`;
- para cada cupón, el consumido de toda la vida y su `usageLimitTotal`,
  contando únicamente las redenciones vivas (las liberadas por cancelación
  tienen `released_at` y no cuentan, igual que para el límite real);
- la fila de `quote_honor`;
- las filas de combos desde `order_combos`, con cantidad y facturación,
  agrupadas por `combo_id`, más una marca de si el dato falta para esa
  ventana;
- el total de plata resignada, que tiene que ser igual a la suma de las filas
  de descuento y al desglose por causa de Finanzas para la misma ventana.

Se construye sobre `order_discounts` (orígenes `promotion`, `coupon`,
`loyalty_reward`, `quote_honor`) y sobre `order_combos`, con el mismo
criterio de estados de pedido que usa `FinanceService.report`.

**Ese criterio hay que compartirlo, no copiarlo.** Hoy `SALE_STATUSES_SQL` es
una constante privada de `finance.service.ts`. Copiar la lista de estados en
promociones crearía exactamente la segunda fuente de verdad que el
anti-objetivo prohíbe: el día que Finanzas agregue un estado, las dos
pantallas empiezan a mostrar totales distintos y nadie se entera. Así que se
extrae a un lugar compartido y las dos la leen. Es un cambio dentro de
Finanzas, y es una excepción deliberada a la restricción de no tocarla: no
cambia ningún comportamiento, y la suite e2e de Finanzas lo prueba.

El módulo de promociones pasa a importar `FinanceModule` para poder inyectar
`FinanceService`. Ya hay precedente: `OrdersModule` hace lo mismo.

**Prefijo de rutas.** Lo nuevo va bajo `admin/*`, como todo el resto del
proyecto. El ABM que ya existe se queda donde está, en `/promotions-admin`,
aunque quede fuera de esa convención: renombrarlo es barato pero nadie lo
pidió, y no es trabajo de esta pantalla. La capa de API del dashboard habla
contra los dos prefijos; cuesta una línea.

### Endpoint nuevo: masas

Hoy `catalog-admin` tiene POST, PATCH y DELETE de masas y el ABM de sus
precios, pero **ningún GET**. La única fuente de masas es
`GET /catalog/products/:id`, que las devuelve por producto. Los editores de
premio y de combo necesitan la lista completa para su selector.

Se agrega un `GET /admin/crusts` admin-only que devuelve las masas **con sus
precios por tamaño**. La forma **no** es la de `GET /admin/sizes`, que
devuelve `{ id, name, sortOrder }` sin precios; tampoco la del `AdminCrustDto`
de hoy, que es `{ id, name }`. Los precios hacen falta para que los
formularios de premio y de combo puedan pre-validar el par (masa, tamaño) que
`assertRewardPriceable` y `assertItemsPriceable` exigen, en vez de descubrir
el problema recién al guardar.

## Lo que decide el builder

- **Cómo se organiza la pestaña de carga** con sus cuatro secciones:
  apiladas, sub-pestañas o acordeón. Criterio: que entrar a cargar un cupón
  no obligue a pasar por los otros tres.
- **El orden de las filas** en la pestaña principal. Sugerencia: por plata
  resignada descendente, que pone arriba lo que más pesa; los ceros caen
  solos al fondo.
- **Cómo se marca visualmente qué es cada fila** (promo, cupón, premio): una
  columna, una etiqueta, un ícono.
- **Si las secciones de la principal son dos tablas separadas o una con dos
  encabezados de grupo.** Lo que no es negociable es que las columnas de
  combos no se lean como las mismas que las de descuentos.
- **El tope de días** del endpoint de resumen, y si se expresa igual que el
  de la serie de finanzas.
- **Si el editor de combos arma los ítems con una tabla editable o con un
  sub-formulario de alta por ítem.**
- Nombres exactos de los tipos, hooks y archivos, siguiendo el patrón
  establecido del dashboard (`lib/<dominio>/types.ts`, `api.ts`,
  `use-<dominio>.ts`, con la query key exportada, y los componentes en
  `components/<dominio>/`).

## Limitaciones conocidas

- **Plata resignada por combos: no existe y no se puede reconstruir.** La
  línea del pedido guarda `combo_name_snapshot` y
  `unit_price_snapshot_cents`, pero ese precio **ya es el precio del combo
  repartido**, no el de lista. La diferencia contra lo que habrían costado
  las partes sueltas nunca se guardó, y calcularla ahora dependería de
  precios de lista que pudieron cambiar desde entonces. Por eso los combos se
  miden con unidades y facturación. Guardar esa diferencia al crear el pedido
  sería un cambio de backend que no está en este alcance.
- **El historial de combos arranca en cero.** El contador exacto se guarda
  desde que se despliegue `order_combos`; los pedidos anteriores no tienen
  esas filas y no se pueden reconstruir por las razones de arriba. Para
  períodos anteriores la pantalla dice que no hay dato, nunca cero.
- **No hay atribución causal** (ver "No objetivos"). La pantalla responde
  "cuánto costó" y "cuántos lo usaron", no "cuánto trajo".
- **La plata honrada por cotización se lleva el descuento entero.** Cuando se
  honra una cotización vieja, el descuento competitivo **completo** se
  reemplaza por una fila con origen `quote_honor`, `source_id = null` y label
  `'Cotización respetada'`, y el cupón no recibe ni plata ni redención. No es
  "el exceso sobre el descuento fresco": es todo el monto. Por eso la plata
  resignada de un cupón y sus usos pueden no cuadrar entre sí, y por eso la
  pantalla los muestra como filas separadas.
- **Los usos liberados no se descuentan de la plata.** Cuando un pedido
  muere, la redención del cupón se libera (`released_at`) y los sellos
  vuelven, pero la fila de `order_discounts` **no se toca**, a propósito,
  como constancia histórica. El criterio de estados de pedido compartido con
  Finanzas es lo que mantiene esto consistente entre las dos pantallas.
- **El premio de fidelidad no compite con promos y cupones**: se suma aparte.
  Por eso aparece como su propia fila y no desplaza a nadie.
- **No hay vista de canjes ni de sellos por cliente.** Fuera de alcance.

## Criterio de aceptación

1. El link `/marketing` del sidebar deja de dar 404 y abre la pantalla.
2. Un usuario que no es admin no puede ver la pantalla ni disparar sus
   requests.
3. La pestaña principal abre primero, con el período en "ayer".
4. El total de plata resignada de la pantalla es **igual** al desglose por
   causa de Finanzas para el mismo período. Esto se verifica, no se asume.
5. Una promo, cupón o premio activo que no se usó en el período aparece con
   cero, no se esconde.
6. Una promo inactiva sin movimiento en el período no aparece.
7. Un cupón muestra su consumido contra el límite de toda la vida, distinto
   de sus usos del período, y uno sin límite no muestra un cero engañoso.
8. Los combos aparecen con su cantidad vendida y su facturación, en su propia
   sección, sin columna de plata resignada y con la explicación de por qué.
9. Dos combos iguales en un mismo pedido cuentan como dos, y un combo de
   varios productos cuenta como uno. Se verifica con un pedido de prueba.
10. Un período anterior al despliegue del contador dice que no hay dato, y
    **no** muestra cero combos vendidos.
11. Renombrar una promoción o un combo no parte su fila en dos.
12. Se puede dar de alta y editar los cuatro conceptos, y el formulario
    rechaza las combinaciones inválidas antes de mandarlas; el código de
    cupón duplicado se muestra sobre su campo; el formulario de combos
    impide guardar vacío por su cuenta.
13. Ningún control dice "eliminar": dicen desactivar, y explican que los
    pedidos ya hechos no se tocan.
14. Plata siempre en centavos enteros; ningún dato faltante se muestra como
    cero.
15. Pedidos, Productos, Stock y Finanzas siguen funcionando igual, y la suite
    e2e de Finanzas pasa limpia después de extraer el criterio de estados.

## Resultados de la verificación (Task 16, 2026-12-24)

### Pasos 1-3: PENDIENTE

Los criterios 1, 2, 3, 5 (Paso 1), 4 (Paso 2) y 9 (Paso 3) **no se
verificaron** en esta sesión. Bloqueo: requieren una sesión admin real
contra el dev server, y la única autenticación del proyecto es Google
OAuth — no existe atajo de desarrollo en este entorno (agente sin
navegador interactivo ni cuenta de Google habilitada). Esto lo tiene que
correr el dueño del proyecto, o alguien con una cuenta en
`staff_allowed_emails`, levantando `backend` y `dashboard` y entrando a
`/marketing` como admin.

### Paso 4: Contraste sobre el color compuesto real

**Qué hay detrás de un panel de Marketing, en el render real.** Marketing
no usa `theme-ops-light` (confirmado en `page.tsx`: comentario explícito
"SIN `theme-ops-light`"), así que corre con el tema oscuro único de
`:root` en `tokens.css`. El `<body>` pinta `--gradient-ambient` +
`--glow-ambient` (`globals.css`), pero el wrapper de la propia página
(`dashboard/app/(shell)/marketing/page.tsx`, línea 305:
`<div className="flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">`)
es **opaco y plano** (`--color-bg: #0f1009`, sin alpha) y tapa ese
degradado por completo dentro del área de contenido — mismo patrón que
usan `stock/page.tsx` y `productos/page.tsx` (con `theme-ops-light`
encima, que Marketing no suma). Por el método del brief: como el fondo
inmediato es un color plano (no degradado, no textura), el
`backdrop-blur` no aporta nada a la cuenta de color — la composición es
un alpha blend directo por canal:
`resultado = alpha·fg + (1-alpha)·bg`.

**Capas compuestas, en orden:**

1. `SURFACE_RAISED` (`#242819e6`, alpha `0xe6=230/255=0.901961`) sobre el
   fondo plano de la página (`#0f1009` → rgb(15,16,9)):
   - R: `0.901961×36 + 0.098039×15 = 32.471 + 1.471 = 33.94 ≈ 34`
   - G: `0.901961×40 + 0.098039×16 = 36.078 + 1.569 = 37.65 ≈ 38`
   - B: `0.901961×25 + 0.098039×9 = 22.549 + 0.882 = 23.43 ≈ 23`
   - **B = rgb(34, 38, 23)** — el fondo real de toda tarjeta `SURFACE_RAISED`
     en esta pantalla (`CatalogSection` en `catalog-tab.tsx`).
2. `--surface-scrim` (`#0a0c06b3`, alpha `0xb3=179/255=0.701961`) sobre el
   mismo fondo plano, para los overlays de `EditorLoadingOverlay`/
   `EditorErrorOverlay` (`page.tsx`):
   - R: `0.701961×10 + 0.298039×15 = 7.02 + 4.47 = 11.49 ≈ 11`
   - G: `0.701961×12 + 0.298039×16 = 8.42 + 4.77 = 13.19 ≈ 13`
   - B: `0.701961×6 + 0.298039×9 = 4.21 + 2.68 = 6.89 ≈ 7`
   - Scrim compuesto = rgb(11, 13, 7). Encima de eso, el panel
     `SURFACE_RAISED` del overlay compone casi igual que el paso 1
     (la diferencia del scrim contra el fondo plano es mínima, el scrim ya
     es casi negro sobre un fondo casi negro): **H ≈ rgb(34, 37, 23)**,
     indistinguible de B para esta medición.
3. Los colores "-soft" (badges, caja de confirmación) se componen, a su
   vez, sobre B (no sobre el fondo plano directo — están dentro de la
   tarjeta `SURFACE_RAISED`):
   - `--color-danger-soft` (`#f48a8024`, alpha `36/255=0.141176`) sobre B(34,38,23):
     R `0.141176×244+0.858824×34=34.45+29.2=63.65≈64`;
     G `0.141176×138+0.858824×38=19.48+32.64=52.12≈52`;
     B `0.141176×128+0.858824×23=18.07+19.75=37.82≈38` →
     **C = rgb(64, 52, 38)**
   - `--color-success-soft` (`#6fd09a24`) sobre B:
     R `0.141176×111+0.858824×34=15.67+29.2=44.87≈45`;
     G `0.141176×208+0.858824×38=29.36+32.64=62.0≈62`;
     B `0.141176×154+0.858824×23=21.74+19.75=41.49≈41` →
     **D = rgb(45, 62, 41)**
   - `--color-info-soft` (`#8cbdf024`) sobre B:
     R `0.141176×140+0.858824×34=19.76+29.2=48.97≈49`;
     G `0.141176×189+0.858824×38=26.68+32.64=59.32≈59`;
     B `0.141176×240+0.858824×23=33.88+19.75=53.64≈54` →
     **E = rgb(49, 59, 54)**
   - `--color-card-overlay-soft` (`#ffffff0f`, alpha `15/255=0.058824`) sobre B:
     R `0.058824×255+0.941176×34=15.0+32.0=47.0`;
     G `0.058824×255+0.941176×38=15.0+35.76=50.76≈51`;
     B `0.058824×255+0.941176×23=15.0+21.65=36.65≈37` →
     **F = rgb(47, 51, 37)**
   - `--color-accent-soft` (`#54692a33`, alpha `51/255=0.2`) sobre B:
     R `0.2×84+0.8×34=16.8+27.2=44.0`;
     G `0.2×105+0.8×38=21.0+30.4=51.4≈51`;
     B `0.2×42+0.8×23=8.4+18.4=26.8≈27` →
     **G = rgb(44, 51, 27)**
   - `--color-accent` (`#54692a`, **sin alpha, opaco**) no se compone: es
     el fondo sólido de `OPTION_ACTIVE` en `performance-tab.tsx` tal cual,
     rgb(84, 105, 42).

**Luminancia relativa (WCAG 2.1):** por canal,
`s=c/255`; si `s≤0.03928` → `lin=s/12.92`, si no →
`lin=((s+0.055)/1.055)^2.4`; `L=0.2126·R+0.7152·G+0.0722·B`. Valores de
`lin` usados (c → lin): 34→0.0160, 38→0.0194, 23→0.00857, 64→0.0513,
52→0.0344, 45→0.0263, 62→0.0482, 41→0.0222, 49→0.0307, 59→0.0437,
54→0.0369, 47→0.0284, 51→0.0331, 37→0.0185, 44→0.0252, 27→0.0110,
84→0.0887, 105→0.1413, 42→0.0232, 140→0.2623, 189→0.5089, 240→0.8714,
111→0.1590, 208→0.6308, 154→0.3231, 187→0.4969, 169→0.3968, 174→0.4233,
244→0.9047, 138→0.2544, 128→0.2160, 221→0.7231, 212→0.6587, 181→0.4631,
214→0.6725.

Luminancias resultantes: L(B)=0.01788, L(C)=0.03687, L(D)=0.04163,
L(E)=0.04048, L(F)=0.03105, L(G)=0.02982, L(accent opaco)=0.12157;
L(texto info `#8cbdf0`)=0.48263, L(texto success `#6fd09a`)=0.50822,
L(texto muted `#bba9ae`)=0.41998, L(texto danger `#f48a80`)=0.38991,
L(texto secondary `#ddd0d4`)=0.65242, L(texto accent-text
`#b5d68a`)=0.59786.

`CR = (L_claro+0.05)/(L_oscuro+0.05)`.

| Par (ubicación) | Texto (fg) | Fondo (bg) → compuesto | Ratio | Resultado |
|---|---|---|---|---|
| Badge "Promo" — `KIND_CONFIG.promotion` (`discount-table.tsx`) — **nuevo** | `--color-info` `#8cbdf0` | `--color-info-soft` sobre `SURFACE_RAISED`/página → E rgb(49,59,54) | (0.48263+0.05)/(0.04048+0.05)=0.53263/0.09048=**5.89:1** | PASS |
| Badge "Premio" (`KIND_CONFIG.loyalty_reward`) y `ACTIVE_BADGE`/`activo` (`discount-table.tsx`, `catalog-tab.tsx`) — **nuevo** | `--color-success` `#6fd09a` | `--color-success-soft` sobre `SURFACE_RAISED` → D rgb(45,62,41) | (0.50822+0.05)/(0.04163+0.05)=0.55822/0.09163=**6.09:1** | PASS |
| Badge "Cotización respetada" (`quote_honor`, `discount-table.tsx`) — **nuevo** | `--color-text-muted` `#bba9ae` | `--color-card-overlay-soft` sobre `SURFACE_RAISED` → F rgb(47,51,37) | (0.41998+0.05)/(0.03105+0.05)=0.46998/0.08105=**5.80:1** | PASS |
| `INACTIVE_BADGE` / `BUTTON_DANGER` / caja de confirmar desactivar (`catalog-tab.tsx`); badge "inactivo" de `discount-table.tsx` — **nuevo** | `--color-danger` `#f48a80` | `--color-danger-soft` sobre `SURFACE_RAISED` → C rgb(64,52,38) | (0.38991+0.05)/(0.03687+0.05)=0.43991/0.08687=**5.06:1** | PASS |
| Texto de error en fila (`rowError.message`), "No se pudo cargar la lista" (`catalog-tab.tsx`), `EditorErrorOverlay` (`page.tsx`) — texto danger plano, sin chip — **nuevo** | `--color-danger` `#f48a80` | `SURFACE_RAISED`/página, sin "-soft" → B rgb(34,38,23) (overlay: H≈B) | (0.38991+0.05)/(0.01788+0.05)=0.43991/0.06788=**6.48:1** | PASS |
| `EditorLoadingOverlay` ("Cargando…", `page.tsx`) — **nuevo** | `--color-text-secondary` `#ddd0d4` | panel `SURFACE_RAISED` sobre scrim → H≈B rgb(34,37,23) | (0.65242+0.05)/(0.01788+0.05)=0.70242/0.06788=**10.35:1** | PASS |
| Badge "Cupón" (`KIND_CONFIG.coupon`, `discount-table.tsx`) — **token reusado**, no nuevo: mismo par `--color-accent-soft`/`--color-accent-text` que ya usan `sidebar.tsx` (ítem activo) y `topbar.tsx` (avatar) dentro del `ShellChrome` oscuro — se registra igual por estar visible en esta pantalla | `--color-accent-text` `#b5d68a` | `--color-accent-soft` sobre `SURFACE_RAISED` → G rgb(44,51,27) | (0.59786+0.05)/(0.02982+0.05)=0.64786/0.07982=**8.12:1** | PASS |
| `PeriodSelector`, botón activo (`performance-tab.tsx`, `OPTION_ACTIVE`) — **token reusado**, no nuevo: mismo par `--color-accent`/`--color-accent-text` que `BUTTON_PRIMARY` en `order-actions.tsx`/`product-editor.tsx`/`movement-form.tsx`; la revisión final del branch ya lo había marcado en ~3.77:1 — confirmado acá de forma independiente (color opaco, sin composición posible) | `--color-accent-text` `#b5d68a` | `--color-accent` opaco, sin componer → rgb(84,105,42) | (0.59786+0.05)/(0.12157+0.05)=0.64786/0.17157=**3.78:1** | **FAIL** (problema preexistente, heredado, no introducido por Marketing) |

**Chequeo de convención:** no se encontró ningún color Tailwind crudo
(`bg-red-500`, `text-blue-600`, etc.) en `dashboard/components/marketing/`
ni en `dashboard/app/(shell)/marketing/` — los ocho pares de arriba son
los únicos que aparecen en el código fuente de la feature, y todos
resuelven a variables CSS del proyecto (`tokens.css`), sin excepción.

**Resumen:** 8 pares medidos. 6 nuevos a esta feature, los 6 pasan
(≥4.5:1, entre 5.06:1 y 10.35:1). 2 son pares de tokens ya existentes en
otras partes del dashboard oscuro (`ShellChrome`), reusados tal cual acá:
uno pasa (8.12:1, badge "Cupón") y el otro es el problema de contraste ya
conocido del botón activo del selector de período (~3.78:1, por debajo de
4.5:1) — preexistente y heredado, no introducido por esta feature.

### Paso 5: Suites completas

```
cd backend && npx jest --maxWorkers=2
```
Primera corrida: 60/61 suites verdes, 636/637 tests verdes — un solo
fallo en `test/loyalty-release.e2e-spec.ts` ("devuelve el cupón cuando el
pedido se cancela"). Ese test, corrido solo, pasa limpio (8/8). Una
segunda corrida de la suite completa con `--maxWorkers=2` pasó **61/61
suites, 637/637 tests**, sin ningún fallo — confirma que el primer fallo
fue un flake de contención entre workers paralelos contra la misma base,
no una regresión de Marketing.

```
cd dashboard && npx vitest run
```
**58/58 archivos de test verdes, 518/518 tests verdes.**

### Paso 6: Commit

Resultados escritos en esta sección y commiteados en el worktree
`dashboard-marketing` (rama `worktree-dashboard-marketing`).
