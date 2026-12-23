# Stock en el dashboard — documento de diseño

**Fecha:** 2026-12-22
**Spec padre:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`
**Spec del dashboard:** `docs/superpowers/specs/2026-12-14-dashboard-design.md`
**Estado del proyecto:** `docs/ESTADO-DEL-PROYECTO.md`

## Intención y por qué

El módulo `inventory` del backend está completo y mergeado desde el plan de
stock por receta, y **no tiene una sola pantalla**. Hoy el stock solo se mueve
solo: cuando se acepta un pedido, el sistema descuenta los insumos según la
receta. Todo lo demás —cargar lo que llegó del proveedor, registrar lo que se
tiró, corregir un conteo— solo se puede hacer entrando a la base de datos.

Hay un agujero más grande todavía, y es el que empuja el alcance de esta
pantalla: **no existe ninguna interfaz para dar de alta un insumo**. El editor
de productos elige ingredientes de una lista, pero nadie puede crear uno nuevo,
ni fijarle la unidad, ni el mínimo, ni el costo. Un producto nuevo solo puede
tener una receta armada con insumos que ya existían.

Y hay una consecuencia silenciosa en la plata: cada insumo tiene un **costo de
referencia** (`ingredients.cost_per_unit_cents`). Cuando se vende una pizza, el
sistema congela ese costo en el movimiento de consumo, y de ahí sale el renglón
"costo de ingredientes" del reporte financiero. Una compra guarda aparte lo que
se pagó esa vez y **a propósito no toca el costo de referencia**. Como hasta hoy
no había forma de editarlo desde la interfaz, el costo de referencia es el valor
con el que se cargó el insumo el día uno. Si el queso aumentó, el reporte sigue
costeando con el precio viejo y la ganancia que muestra es mentira.

Esta pantalla cierra las tres cosas: operar el stock, mantener el insumo, y
mantener honesto el costo que valúa cada venta.

## Objetivos

1. Ver las existencias de todos los insumos en una tabla, con lo que está bajo
   el mínimo y lo que está en negativo saltando a la vista.
2. Cargar compra, merma o ajuste de **varios insumos seguidos** sin pelear con
   la interfaz: el caso real es el día que llega el pedido del proveedor.
3. Alta, edición y archivado del insumo: nombre, unidad, mínimo y costo de
   referencia.
4. Que el costo de referencia no se pudra: cuando lo que se pagó en una compra
   difiere del de referencia, la pantalla lo ofrece actualizar en el momento.
5. Poder auditar: historial por insumo —incluyendo los consumos automáticos de
   los pedidos, con su número— y un historial global de todos los movimientos.

## No-objetivos

- **Proveedores y órdenes de compra.** No hay tablas y no se pidieron. Una
  compra es un movimiento con cantidad y precio pagado, nada más.
- **Valuación contable real** (promedio ponderado, FIFO, lotes). El costo de
  referencia es un solo número que el dueño decide. Se evaluó el promedio
  ponderado y se descartó: es más fiel, pero el número que sale no es el que el
  dueño tiene en la cabeza.
- **Que cocina cargue merma.** El backend ya lo permitiría (`inventory` acepta
  `staff`), pero la pantalla es solo de `admin`, igual que el sidebar y el spec
  del dashboard. Decisión del dueño, revisable más adelante.
- **Bloquear la venta por falta de stock.** El backend deja que la existencia
  vaya a negativo a propósito —un pedido nunca se frena por un número de
  inventario— y eso no cambia acá.
- **Alertas nuevas de stock bajo.** El aviso a cocina por socket (`stock:low`)
  ya existe y se queda como está.
- **Carga masiva tipo remito** (una grilla con varias filas que se cargan
  juntas). Se evaluó como opción C del layout y se descartó por ahora.
- **Unidades compuestas o conversiones** (comprar en cajas y descontar en
  gramos). Un insumo tiene una sola unidad.

## Anti-objetivos

Lo que haría fracasar esto aunque funcione:

- **Que la existencia mienta y nadie se entere.** Por eso el negativo se muestra
  en rojo y con nombre propio, en vez de recortarse a cero: una existencia
  negativa significa que se vendió más de lo que había cargado, o sea que el
  dato está viejo. Esconderlo es peor que mostrarlo feo.
- **Que una corrección de stock pase sin dejar rastro.** La pantalla **nunca**
  escribe `stock_quantity` directo, aunque el endpoint de catálogo lo permita:
  toda corrección es un movimiento de tipo `adjustment` con motivo obligatorio.
- **Que archivar un insumo rompa un precio, una receta o un reporte viejo.**

## Restricciones

- Dashboard: Next.js 16 / React 19 / TypeScript / Tailwind v4 (solo valores
  arbitrarios de tokens CSS, nunca hex crudo) / TanStack Query v5 / Vitest + RTL
  + MSW. Tema oscuro único, tokens de `dashboard/styles/tokens.css`.
- Formato es-AR: coma decimal, punto de miles (`dashboard/lib/products/price.ts`
  y `quantity.ts` ya resuelven esto y se reusan).
- Plata en centavos enteros. Cantidades con **3 decimales como máximo**: el
  backend rechaza más (`quantity admite hasta 3 decimales`).
- El backend es la única autoridad de permisos; la interfaz oculta, no protege.
- Reglas del movimiento, ya implementadas y que la pantalla debe respetar:
  `purchase` / `waste` / `adjustment` son los únicos tipos cargables a mano
  (`consumption` lo escribe solo el sistema); `quantity` va firmada (positiva
  suma, negativa descuenta) y no puede ser cero; **motivo obligatorio en merma y
  ajuste**, opcional en compra; el precio pagado (`unitCostCents`) es un entero
  `>= 0` y, si no viene, el backend congela el costo de referencia del insumo.

## Enfoques considerados

El backend ya está, así que lo que se eligió es la **forma de la pantalla**. Se
dibujaron las tres en el navegador con los colores reales del dashboard.

**A — Tabla + modal.** Igual que Productos hoy: la fila abre una ventana con
todo del insumo. Lo más coherente con lo que ya existe, pero el caso real
—cargar seis compras cuando llega el proveedor— son seis aperturas y cierres.

**B — Tabla + panel al costado (elegido).** La tabla ocupa la izquierda y nunca
se tapa; al elegir un insumo, el panel derecho muestra su detalle, el formulario
de movimiento y su historial. Se carga y se salta al siguiente sin cerrar nada.
A cambio, el panel se come ancho y en una notebook chica la tabla queda
apretada.

**C — Tabla + formulario tipo remito.** Una grilla donde se agregan filas
(insumo, tipo, cantidad, precio) y se cargan todas juntas, imitando el remito
del proveedor. Lo más rápido el día de la entrega, pero bastante más para
construir y el historial por insumo queda en otro lado.

**Elegido: B.** Es el que mejor aguanta el trabajo real —varios insumos
seguidos— sin inventar un formulario nuevo, y deja el historial del insumo a la
vista justo mientras se carga.

## Lo decidido

### La tabla de insumos

Una fila por insumo, ordenada alfabéticamente, con: nombre, unidad, existencia,
mínimo y costo por unidad. Tres estados visuales:

- **Normal.**
- **Bajo el mínimo** — fondo y borde en `--color-warning`.
- **Existencia negativa** — fondo y borde en `--color-danger`, con la lectura
  explícita de que el dato está desactualizado.

Arriba: buscador por nombre, filtros de "bajo mínimo" y "archivados" (los
archivados **no** aparecen por defecto), y el botón de alta.

### El panel del insumo

Al elegir una fila, el panel derecho muestra:

- Encabezado: nombre, unidad, existencia y mínimo.
- **Cargar movimiento**: tipo (compra / merma / ajuste), cantidad, motivo
  —obligatorio en merma y ajuste—, y el precio pagado por unidad, que **solo
  aparece en compra**. Tras cargar, el panel se queda en el mismo insumo con el
  formulario limpio y los números actualizados.
- **Historial del insumo**: lo último primero, incluyendo los consumos
  automáticos con su número de pedido, para que se vea a dónde se fue el stock
  y no solo lo que se cargó a mano.
- Acciones: editar y archivar.

### El aviso de costo

Cuando se carga una **compra** cuyo precio por unidad difiere del costo de
referencia del insumo, la pantalla lo dice con los dos números y ofrece
actualizar el de referencia de un toque, o dejarlo como está. No se actualiza
solo nunca: el costo de referencia valúa todo lo que se venda después, y
reescribirlo en silencio es exactamente el tipo de cosa que hace que el reporte
financiero mienta sin que nadie sepa por qué.

Además, la tabla marca el insumo cuya última compra no coincide con su costo de
referencia, para que la diferencia no se pudra si en el momento se eligió
"dejar como está". La marca sale del **precio de la última compra**, que viaja
en el listado de insumos: no puede depender del historial que muestra el panel,
que está cortado en las últimas 50 filas y para un insumo de movimiento lento
puede no contener ninguna compra *(decisión mía, a partir de la revisión)*. Como
es un dato derivado, la marca se apaga sola en cuanto se actualiza el costo de
referencia. Una compra cargada **sin** precio no cuenta como diferencia: el
backend le congela el costo de referencia, así que por definición coincide.

### Alta y edición del insumo

Ventana modal con nombre, unidad, mínimo y costo de referencia. En el alta se
puede fijar una existencia inicial; una vez creado, **la existencia ya no se
edita desde acá** —se corrige con un ajuste, que deja motivo y rastro—, aunque
el endpoint de catálogo lo permita.

La existencia inicial del alta tampoco se escribe directo: se carga como un
movimiento de **ajuste** con motivo "stock inicial" *(decisión mía, a partir de
la revisión)*. Así el primer número de un insumo tiene la misma trazabilidad que
todos los que vienen después, y el historial nunca empieza con una cantidad que
apareció de la nada. Si se deja en cero, no se registra ningún movimiento.

**La unidad se puede cambiar solo mientras el insumo no tenga movimientos ni
esté en ninguna receta** *(decisión mía, a partir de la revisión)*. Después queda
fija, en la interfaz y en el backend: las recetas se guardan en milésimas de la
unidad del insumo y las existencias y los movimientos son números en esa unidad,
así que pasar de kg a g reinterpretaría en silencio todo lo ya guardado —una
receta de 0,2 kg pasaría a significar 0,2 g— sin tocar un solo dato. Alcanza para
arreglar un error de tipeo recién creado el insumo, que es el caso real.

La **unidad sale de una lista corta** (kg, g, l, ml, unidad) en vez de texto
libre *(decisión mía)*: hoy la columna es texto y nada impide que terminen
conviviendo "Kg", "kilo" y "kgs" para lo mismo, lo que vuelve ilegible la tabla
y confunde al cargar una receta, que se expresa en milésimas de esa unidad. Es
una lista en la interfaz, no un enum en la base: no hace falta migrar nada y
deja lugar a un insumo raro si algún día aparece.

### Archivar

"Dar de baja" es **archivar**, no borrar: el insumo desaparece de la tabla y del
selector de recetas, y el historial de movimientos y el costo de los pedidos
viejos quedan intactos. Es la convención del repo (productos, tamaños y masas ya
usan `deleted_at`) y es lo que el dueño quiere decir nueve de cada diez veces.

El borrado físico del backend se queda como está, para el insumo cargado por
error que nunca se usó: apenas tiene un movimiento o una receta, Postgres lo
frena con una violación de clave foránea y el backend devuelve 409.

**Archivar se rechaza si el insumo está en la receta de un producto activo**, y
la pantalla dice en cuáles. "Producto activo" acá significa exactamente
`active = true and deleted_at is null` *(precisión mía, a partir de la
revisión)*: un producto borrado no cuenta, y uno desactivado tampoco —ese es
justo el caso que sí deja archivar—. No se toma ningún lock ni se envuelve el
chequeo en una transacción contra la carrera de archivar un insumo mientras se
reactiva un producto: es un local con un solo dueño operando el dashboard, y el
costo de defenderse no se justifica. Si no, la pizza seguiría descontando un insumo que
el dueño cree dado de baja, y el tablero estaría mintiendo. Si solo está en
recetas de productos ya desactivados, se archiva sin problema.

Los archivados se ven con su filtro y se pueden reactivar.

### Pestaña de movimientos

Aparte de la tabla de insumos, una pestaña con **todos los movimientos**, lo
último primero *(decisión mía)*: sirve para auditar el día —qué se compró, qué
se tiró, qué ajustó quién— sin ir insumo por insumo. El backend ya lo devuelve
(`GET /admin/inventory/movements` sin filtro), así que es casi gratis.

### Permisos

La pantalla es **solo `admin`**, como ya figura en el sidebar y en el spec del
dashboard. El backend de inventario acepta `staff`, y eso no se toca; lo que no
se construye es una vista recortada para cocina. Queda anotado como la primera
extensión natural si el dueño se cansa de que le avisen las mermas por mensaje.

## Cambios de backend que esto obliga

La pantalla no es solo interfaz. Lo que falta del lado del servidor:

1. **`deleted_at` en `ingredients`** (migración) y filtro en los **listados y
   selectores**: la tabla de stock y el selector de insumos del editor de
   productos. **No** se filtra en los joins que resuelven una receta ya
   existente (`pricing`, congelado de consumo, detalle de producto): un insumo
   archivado que todavía figura en la receta de un producto inactivo tiene que
   seguir resolviendo, o se rompen precios e historial.
2. **Un listado admin-only con el insumo completo** —existencia, mínimo,
   **costo**, precio de la última compra y estado de archivado—. Hace falta
   porque ningún endpoint actual devuelve el costo en una lista:
   `GET /admin/inventory/stock` lo excluye a propósito (lo alcanza `staff`) y
   `GET /admin/ingredients` devuelve solo id/nombre/unidad para el selector de
   recetas. El costo **no puede** viajar por un endpoint que alcance `staff`.
3. **Archivar y reactivar**, con el 409 que explica en qué productos activos
   está el insumo cuando no se puede archivar.
4. **Reactivar un producto cuya receta tiene insumos archivados**: mismo freno y
   mismo mensaje. Es el agujero por el que, si no, un insumo archivado volvería
   a consumirse sin que nadie lo haya decidido.
5. **Los movimientos que muestra la pantalla necesitan cuatro datos que el DTO
   de hoy no tiene**: el nombre del insumo (para el historial global), el
   **número de pedido** en los consumos —`orders.order_number`, el entero
   legible que ya existe, nunca el uuid—, el nombre de quien cargó el
   movimiento (hoy viaja solo el id del usuario) y el precio pagado. Como el
   precio es dato de admin y `GET /admin/inventory/movements` alcanza a `staff`,
   **el historial de esta pantalla sale de una variante admin-only**; el
   endpoint compartido se queda exactamente como está *(decisión mía, a partir
   de la revisión)*.

**Lo que NO se toca:** `PATCH /admin/ingredients/:id` sigue aceptando
`stockQuantity`, aunque sea la puerta de atrás que saltea la auditoría. Sacarlo
es cambiarle el contrato a un endpoint que ya existe y tiene tests, por un
riesgo que no se materializa mientras el único cliente sea este dashboard: la
pantalla simplemente nunca manda ese campo *(decisión mía, a partir de la
revisión)*. Queda anotado como deuda conocida.

Los endpoints de alta, edición y borrado de insumos **ya son admin-only**
(`CatalogAdminController` tiene `@Roles(ADMIN)` a nivel de clase), así que todo
esto puede vivir ahí y no hace falta un controlador nuevo.

## Qué queda a criterio de quien construya

- Ruta y forma exacta del listado admin-only del punto 2 (endpoint nuevo o
  variante del existente), siempre que el costo no quede alcanzable por `staff`.
- Componentización de la pantalla y dónde viven los hooks de datos, siguiendo lo
  que ya hacen `lib/products/` y `components/products/`.
- Comportamiento del panel en pantallas angostas (si colapsa, si se vuelve
  modal, si la tabla pierde columnas).
- Si la confirmación de actualizar el costo de referencia es un bloque dentro
  del panel o un paso después de cargar.
- Estrategia de invalidación de TanStack Query tras cargar un movimiento.
- Si el aviso de "última compra ≠ costo de referencia" se calcula en el cliente
  con el historial que ya trae o pide un dato más al servidor.
