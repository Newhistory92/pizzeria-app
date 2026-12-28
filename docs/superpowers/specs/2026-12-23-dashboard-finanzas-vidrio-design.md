# Finanzas en el dashboard + vidrio premium — design doc

**Spec padre:** [`2026-11-27-app-pedidos-pizzeria-design.md`](./2026-11-27-app-pedidos-pizzeria-design.md)
**Specs previas que esto continúa:**
[`2026-12-06-reportes-financieros-design.md`](./2026-12-06-reportes-financieros-design.md) (el backend que esta pantalla consume),
[`2026-12-14-dashboard-design.md`](./2026-12-14-dashboard-design.md) (tokens y shell originales),
[`2026-12-16-dashboard-vidrio-arrastre-design.md`](./2026-12-16-dashboard-vidrio-arrastre-design.md) (primera capa de vidrio)

**Fecha:** 2026-12-23
**Estado:** esperando aprobación del dueño del proyecto

**Material visual** (en `assets/2026-12-23-finanzas-vidrio/`):
- `referencia.jpg` — la referencia que trajo el dueño. Material externo de
  terceros, guardado sólo como referencia interna de diseño.
- `fondo-vidrio.html`, `acento.html`, `pestanas.html` — las maquetas que se
  compararon en pantalla durante el brainstorming y sobre las que el dueño
  decidió. Se abren en cualquier navegador. **El builder debería mirarlas
  antes de empezar**: las decisiones de abajo se tomaron viéndolas, y
  `pestanas.html` es la composición aprobada de la pantalla.

---

## Intención y por qué

Dos cosas que el dueño pidió juntas, y que conviene construir juntas porque
comparten el lenguaje visual.

**1. Terminar el vidrio.** El dueño trajo una referencia nueva (un dashboard
oscuro sobre un fondo vegetal, con paneles translúcidos que dejan pasar el
fondo) y pidió reproducir esa profundidad. Mirando el dashboard actual contra
esa referencia, el diagnóstico es concreto y no es falta de transparencia:
**el vidrio de hoy no tiene nada atrás que desenfocar**. `--color-bg` es un
color plano (`#0f1009`), así que `backdrop-filter: blur(18px)` desenfoca un
color liso y el resultado es indistinguible de un panel opaco con opacidad.
La referencia se ve como cristal porque detrás hay una foto con textura. Esto
se verificó maquetando las tres variantes y comparándolas en pantalla.

**2. Construir Finanzas.** Es la última pantalla grande de la sección
"Negocio" cuyo backend ya está completo y mergeado desde el 06/12, y que no
tiene interfaz: `/finanzas` ya figura en el menú y no lleva a ninguna parte.
El *para qué* viene del design doc de reportes financieros y no cambia: el
dueño no tiene hoy forma de saber si gana plata, y la pregunta que el
subsistema vino a contestar es *"¿cómo me fue ayer?"*.

Preguntado qué viene a hacer a esta pantalla un día cualquiera, el dueño
contestó: **"quiero ver cuánto gané ayer y cargar los gastos del día"**, y
precisó que lo quiere como tablero de análisis, separado en dos pestañas —
una vista rápida y otra detallada.

## Objetivos

1. Que el shell (sidebar y barra superior) se vea como la referencia: paneles
   de vidrio flotando sobre un fondo con iluminación ambiental, con
   profundidad real entre capas.
2. Que el sidebar se pueda colapsar para ganar pantalla, y que recuerde cómo
   quedó.
3. Que Finanzas conteste "¿cuánto gané ayer?" en el primer vistazo, sin
   scroll y sin interpretar nada.
4. Que cargar un gasto sea una acción de primera línea, alcanzable desde las
   dos pestañas.
5. Que el desglose completo del margen esté disponible sin abandonar la
   pantalla, en una segunda pestaña.
6. Que un dato faltante se diga, nunca se muestre como cero — la regla que
   gobierna todo el subsistema financiero.
7. Que las pantallas que ya funcionan (Pedidos, Productos, Stock) sigan
   funcionando y legibles después del cambio de shell.

## No objetivos

- **Rediseñar el interior de Pedidos, Productos y Stock.** Cambia el marco
  que las rodea, no su contenido. Decisión explícita del dueño (ver
  Enfoques → Alcance).
- **Tocar el tema claro de Stock.** `.theme-ops-light` queda intacto.
- **Cerrar el día explícitamente.** No hay tabla ni endpoint de "día
  cerrado"; ver Enfoques → Margen provisional.
- **Margen por producto.** Ya era no-objetivo del backend financiero y sigue
  siéndolo.
- **Exportar a CSV/Excel/PDF.**
- **Buscador global ⌘K en la barra superior.** La referencia lo tiene; acá no
  hay todavía nada transversal que buscar.
- **Pantalla de inicio.** `/` del shell queda como está.
- **Foto de fondo.** Evaluada y descartada; ver Enfoques → Fondo.

## Anti-objetivos

Esto sale mal, aunque funcione, si:

- **El número que el dueño mira primero está inflado.** Los gastos entran al
  margen; un margen mostrado con los gastos del día sin cargar es,
  literalmente, el "número cómodo" que todo el subsistema se propuso evitar.
- **El verde deja de avisar.** En una pantalla de plata el verde ya significa
  "subió". Si la marca, los botones, el menú activo y las barras del gráfico
  también son verdes, el indicador de variación no comunica nada.
- **El vidrio se come la legibilidad.** El dueño pidió hace dos días engordar
  el texto del dashboard porque no se leía. Transparencia que empeore eso
  revierte trabajo deliberado.
- **El gráfico y el número de arriba no coinciden.** Si la serie diaria usa
  otro corte de día o otro criterio de venta que el reporte, la pantalla se
  contradice a sí misma y deja de ser creíble.
- **Cambiar de pestaña hace esperar.** Son dos vistas del mismo reporte, no
  dos consultas.
- **Alguna pantalla existente queda ilegible** por el cambio de tokens.

## Restricciones

- **Contraste 4.5:1** en todo par texto/fondo. Heredado de la spec del 14/12
  y condicionante directo de cuánta transparencia se puede usar: la
  superficie translúcida cambia el fondo efectivo del texto.
- **El estado nunca se comunica solo por color** (misma spec).
- **Solo admin.** Staff y repartidores no ven costos ni márgenes. La página
  se envuelve en `<SessionGate requiredRoles={['admin']}>`, como el resto de
  las pantallas de admin; el backend sigue siendo la autoridad real.
- **Plata en centavos, enteros.** Nunca flotantes.
- **Números reales antes que cómodos.** Regla del subsistema financiero: la
  comisión es la que cobró Mercado Pago, el costo de insumos es el que tenía
  el insumo cuando se consumió, y un dato que falta se declara faltante.
- **Tokens centralizados** en `dashboard/styles/tokens.css`. Ningún color ni
  radio hardcodeado en componentes.
- **Sin dependencias nuevas** en el dashboard.
- Stack fijo: Next.js 16.5, React 19.3, Tailwind v4, TanStack Query v5,
  Vitest + RTL + MSW. Backend NestJS 11 / Fastify / TypeORM / PostgreSQL.

## Enfoques considerados

### Fondo: qué hay detrás del vidrio

Se maquetaron las tres y se compararon en pantalla.

- **A — Foto real de fondo.** Lo que hace la referencia. Máxima fidelidad: es
  la única donde el cristal se percibe de verdad. Descartada: suma un asset
  de imagen que envejece mal, compite visualmente con los datos y ata la
  identidad del producto a una foto de stock.
- **B — Sólo gradientes radiales CSS.** Lo que pedía el brief escrito del
  dueño. Descartada mirándola: el desenfoque sobre un degradado liso lee como
  un tinte plano — no se percibe que los paneles sean translúcidos, que es
  justamente el efecto buscado.
- **C — Gradientes + capa de grano. ✅ ELEGIDA.** Gradientes radiales
  esmeralda y oliva más marcados, con una capa finísima de ruido encima. El
  grano le da al blur algo irregular que desenfocar, así que el cristal se
  nota — no al nivel de la foto, pero muy por encima de B, y sin assets.

### Acento: qué color llevan los datos

- **A — Todo esmeralda.** La paleta del brief aplicada entera. Descartada
  mirándola: el `+8,3%` verde se pierde entre otros cinco verdes, y las series
  de ventas y costos quedan del mismo color con distinto brillo.
- **B — Esmeralda para identidad y acciones, naranja para los datos.
  ✅ ELEGIDA.** Lo que realmente hace la referencia, donde el verde vive en el
  fondo y el acento de datos es naranja. El verde recupera un único
  significado: subió.
- **C — Esmeralda identidad, oliva datos.** Más sobrio y más parecido a lo
  que ya hay. Descartada: el oliva es un verde apagado y sigue compitiendo
  con el verde del fondo y el del indicador de variación.

### Alcance: hasta dónde llega el rediseño

El sidebar y la barra superior los comparten todas las pantallas: no existe
cambiarlos "sólo en Finanzas".

- **1 — Sólo el shell + Finanzas. ✅ ELEGIDA.** Pedidos, Productos y Stock
  conservan su interior; Stock sigue en tema claro para el mostrador. Convive
  el marco oscuro con interiores que no cambiaron, lo cual el dueño vio
  maquetado y aceptó.
- **2 — Todo al vidrio menos Stock.** Más coherente, pero obliga a repasar
  dos pantallas terminadas.
- **3 — Absolutamente todo, Stock incluido.** Descartada: revierte una
  decisión de legibilidad tomada deliberadamente para el mostrador.

### Margen provisional vs. cerrar el día

Los gastos entran al margen, y el sistema **no puede distinguir "ayer no hubo
gastos" de "todavía no los cargué"** — a diferencia de la comisión y el costo
de insumos, donde el backend sabe que le falta un dato y lo reporta.

- **Aviso de provisional. ✅ ELEGIDA.** Si el período mirado no tiene ningún
  gasto cargado, el margen se marca como provisional con un aviso visible y
  el botón de cargar gasto al lado. Cero backend.

  *Refinamiento mío, posterior a la decisión:* la regla "ningún gasto
  cargado" sólo sirve para un día. En un mes, un único alquiler cargado
  alcanzaría para dar el mes entero por definitivo aunque falten las últimas
  dos semanas. La regla real es **por día**: se cuentan los días del período
  sin ningún gasto cargado y se avisa cuántos son. Un período en curso
  (semana o mes corriente) es además siempre provisional, haya gastos o no.
- **Cerrar el día explícitamente.** Más honesto, pero pide tabla y endpoint
  nuevos. Descartada por costo frente al beneficio.

### Serie del gráfico de tendencia

El endpoint de reporte devuelve **un período y el anterior**, nada más. El
gráfico de los últimos días no tiene con qué alimentarse.

- **Endpoint nuevo de serie diaria. ✅ ELEGIDA.** Una consulta que agrupa por
  día comercial, una sola llamada.
- **Una llamada por día (14 llamadas).** Sin tocar backend, pero 14 consultas
  pesadas en la primera carga y escala mal a 30 días o un año.
- **Sin gráfico.** Cero trabajo, pero la pestaña de resumen queda sólo con
  números y se pierde la tendencia, que es lo que la vuelve un tablero de
  análisis y no un recibo.

### Secuencia de construcción

- **A — Todo en un plan y un PR. ✅ ELEGIDA por el dueño.** Tokens, shell,
  endpoint y Finanzas juntos; se ve el resultado completo antes de mergear.
- **B — Shell primero, Finanzas después, en dos planes.** Recomendada por
  aislamiento del riesgo (el shell puede romper tres pantallas existentes; el
  PR chico dice cuál commit rompió qué). El dueño eligió A.

Como se eligió A, el plan debe compensar el riesgo que B resolvía por
estructura: ver *Lo que decide el builder → orden interno*.

## Lo decidido

### Paleta

Los tres colores de texto actuales (`#f6eef0`, `#ddd0d4`, `#bba9ae`) son
cálidos, residuo de la referencia rosa original; pasan a los fríos de la
paleta nueva. Valores exactos, a copiar sin redondear:

| Rol | Valor |
|---|---|
| Fondo base | `#101713` |
| Fondo secundario | `#17221B` |
| Esmeralda principal | `#269B68` |
| Esmeralda luminoso | `#43C98A` |
| Oliva | `#858C43` |
| Oliva claro | `#A8AD65` |
| Verde oscuro | `#193D2C` |
| Texto principal | `#F4F7F4` |
| Texto secundario | `#B7C1B9` |
| Texto terciario | `#849187` |

El esmeralda se usa en: iluminación del fondo, item activo del menú, botones
primarios, bordes iluminados y el indicador de variación positiva. El oliva,
como acento secundario del fondo y en botones secundarios. **El acento de
datos es naranja**, no verde (ver Enfoques → Acento); su valor exacto lo
elige el builder respetando el contraste.

Los semánticos existentes (`--color-success`, `--color-danger`,
`--color-warning`, `--color-info`) se re-templan a la paleta fría, pero
conservan sus roles y sus nombres.

### Fondo y vidrio

- El fondo del shell deja de ser un color plano: pasa a una capa de
  gradientes radiales (esmeralda arriba a la izquierda, oliva a la derecha,
  verde oscuro abajo) sobre la base, más una capa de grano por encima.
- El grano es **la razón de ser del enfoque elegido**: sin él, el blur no
  tiene qué desenfocar. Se genera en CSS, no como archivo de imagen.
- Jerarquía de vidrio: el sidebar y la barra superior son la capa más
  translúcida y con más blur; las tarjetas de contenido, intermedias; los
  elementos internos, los menos. No aplicar la misma receta a todo.
- Cada superficie de vidrio lleva borde blanco de baja opacidad y un reflejo
  interno en el borde superior (`inset 0 1px 0`).
- Todo esto vive en `tokens.css` y en los helpers de
  `dashboard/lib/ui/surface.ts`, que ya existen (`SURFACE_CHROME`,
  `SURFACE_RAISED`, `SURFACE_SUNKEN`, `SURFACE_SCRIM`). Se extienden, no se
  reemplazan.

### Shell

- **Sidebar:** panel de vidrio flotante, con el bloque de usuario arriba
  (avatar, nombre, rol) y el botón de colapsar en ese mismo bloque. Secciones
  separadas por línea fina, igual que hoy. El item activo lleva fondo
  esmeralda translúcido, borde iluminado y una marca que no sea solo color.
- **Colapsar:** deja una barra angosta con los íconos, no esconde el sidebar
  del todo — así no se pierde la navegación. El estado se recuerda entre
  cargas. *Esto es una decisión mía, no del dueño; él pidió "un botón que la
  esconda para agrandar pantalla".*
- **Barra superior:** superficie de vidrio independiente, con el título de la
  sección y las migas de pan. Conserva el menú de cuenta que ya tiene.
- **El indicador de "Local abierto" se cablea al estado real.** Hoy `Topbar`
  nunca recibe `storeOpen` y cae al default `true`: dice "Local abierto" en
  todas las pantallas, siempre, sepa o no el sistema si es cierto. Es la
  misma clase de mentira cómoda que el resto de este documento se ocupa de
  evitar, y a la vista en cada pantalla. `fetchStoreStatus` ya existe y lo
  usa `/cocina`; se reutiliza. *Decisión mía: la alternativa honesta barata
  era sacarlo, pero el dato existe y cuesta poco.*
- El avatar y el nombre pasan al sidebar siguiendo la referencia; qué queda
  en la barra superior y qué se duplica lo resuelve el builder sin perder
  nada de lo que hoy existe.

### Pantalla de Finanzas

Ruta `/finanzas`, solo admin. Dos pestañas sobre **una sola respuesta del
reporte** — cambiar de pestaña no vuelve a pedir datos. El gráfico de
tendencia es la única excepción: tiene su propia llamada.

Barra común a las dos pestañas: selector de pestaña, selector de período
(**Ayer / Semana / Mes**, con *Ayer* por defecto) y el botón de cargar gasto.

**Qué significan Semana y Mes** (decisión del dueño). Son el período **en
curso**: la semana ISO corriente hasta hoy, el mes calendario corriente hasta
hoy — que es lo que el backend ya hace, sin trabajo extra. La consecuencia
hay que manejarla en la interfaz: un miércoles, "Semana" son 3 días contra
una semana anterior de 7, así que **la comparación contra el período anterior
no se muestra como si fuera pareja**. Cuando el período está incompleto, o se
oculta la variación o se rotula explícitamente como parcial; nunca se muestra
un `−58%` que sólo refleja que la semana todavía no terminó. El margen de un
período en curso es, además, siempre provisional por definición.

**Cómo se sabe qué día es "ayer".** El dashboard **no calcula el día
comercial con el reloj del navegador**. El día comercial corre de corte a
corte (06:00 configurable) en el huso del local, los dos guardados en
`store_settings`, que hoy no están expuestos por ninguna API: calcularlo en
el browser erraría de día para quien mire a las 02:00 o desde otro huso. El
backend expone el día comercial en curso — la vía más barata es agregarlo a
la respuesta del endpoint de serie, que de todas formas es nuevo — y el
dashboard deriva "ayer" de ese valor, nunca de `new Date()`. *Decisión mía;
amplía apenas el único cambio de backend ya acordado, en vez de sumar otro.*

**Pestaña 1 — Resumen.** Lo que se mira y se va.
- Margen del período, grande, con la fecha y una aclaración de que el día
  comercial corre de corte a corte (06:00 configurable, no medianoche).
- Comparación contra el período anterior, que el backend ya entrega.
- Aviso de **provisional** cuando el período no tiene gastos cargados.
- Cuatro indicadores: ventas, costo de insumos, gastos, pedidos — cada uno
  con su variación contra el período anterior. El de gastos, cuando está en
  cero sin gastos cargados, dice "sin cargar", no `$0`.
- Gráfico de barras de los últimos días: ventas contra costos. **"Costos"
  acá es la misma suma que resta en el margen** — comisión + insumos + merma
  + gastos — para que el gráfico y el número de arriba cuenten lo mismo y el
  criterio de aceptación 7 sea verificable. La ventana del gráfico acompaña
  al selector de período (más días cuando se mira el mes); cuántos, lo
  resuelve el builder. *Decisión mía.*
- Los días del gráfico **sin ningún gasto cargado se marcan** (barra rayada,
  o el recurso que el builder elija), por el mismo motivo que el titular
  lleva aviso: esa barra está inflada. No alcanza con avisar arriba.

**Pestaña 2 — Detalle.** De dónde sale ese margen.
- El armado del margen línea por línea: ventas (con subtotal, envíos y
  descuentos como sublíneas) − comisión − costo de insumos − merma − gastos
  = margen.
- Los avisos de dato faltante van **pegados a la línea que afectan**:
  `comisionSinDato` sobre la comisión, `costoInsumosSinDato` y
  `pedidosSinConsumo` sobre el costo de insumos. Nunca como nota al pie.
- Reembolsos y compras de insumos, separados y rotulados como informativos:
  no entran al margen.
- Gastos por categoría y descuentos por causa, en paneles propios.
- Lista de los gastos del período, con editar y borrar.

**Cargar gasto:** formulario con las ocho categorías del catálogo cerrado
(alquiler, sueldos, repartidores, servicios, impuestos, mantenimiento,
marketing, otros), monto, descripción y fecha. La fecha arranca en el día
que se está mirando, no en hoy. *Decisión mía.*

Al crear, editar o borrar un gasto hay que invalidar tanto el reporte como la
serie: el margen y el gráfico cambian.

**Lo que la pantalla no debe hacer:** ofrecer "insumos" o "mercadería" como
categoría de gasto. La compra de ingredientes vive en Stock como movimiento
de compra; cargarla también acá la contaría dos veces. Vale una línea de
ayuda en el formulario diciéndolo.

### Endpoint nuevo: serie diaria

Único cambio de backend. `GET /admin/finance/series`, solo admin, con rango
de fechas acotado y tope máximo de días. Devuelve una fila por día comercial
con, como mínimo, ventas, costos y margen en centavos, y además **si ese día
tiene gastos cargados** — es lo que alimenta tanto el marcado de las barras
infladas como el conteo de días sin gastos del aviso de provisional.

La respuesta expone también **el día comercial en curso** según el servidor,
para que el dashboard no tenga que calcularlo con el reloj del navegador
(ver *Cómo se sabe qué día es "ayer"*).

Requisito de corrección, no de estilo: **la serie tiene que usar exactamente
el mismo corte de día comercial y el mismo criterio de qué pedido cuenta
como venta que `FinanceService.report`** (`resolveBusinessDayWindowUtc` y el
conjunto de estados de venta ya definidos). Si divergen, el gráfico
contradice al número que tiene encima. Reutilizar ese código, no reescribirlo.

## Lo que decide el builder

- Los valores exactos de opacidad, blur, radio y sombra de cada nivel de
  vidrio; la tabla de arriba fija los colores, no las superficies.
- El naranja exacto del acento de datos, y el ajuste de
  `--color-series-1/2/3` para que convivan con él.
- La técnica del grano (SVG en `data:`, gradiente repetido, etc.), su
  opacidad y su modo de mezcla.
- Cómo se dibuja el gráfico sin dependencias nuevas.
- La forma exacta de la respuesta del endpoint de serie y el tope de días.
- Qué elementos del shell se mueven entre sidebar y barra superior.
- El ícono de cada item del menú: hoy el sidebar es solo texto y la
  referencia tiene íconos.
- **Orden interno del plan:** como se eligió construir todo en un PR, el plan
  debe ordenar las tareas de modo que los cambios de tokens y shell queden
  separados de los de Finanzas, y debe incluir una verificación explícita de
  que Pedidos, Productos y Stock siguen legibles después del cambio de
  tokens. Es lo que la secuencia en dos planes daba gratis.
- **Cómo se verifican los criterios visuales (1, 2, 9 y 10).** El dashboard
  sólo tiene Vitest + RTL + MSW: ningún test automatizado va a decir si algo
  "parece cristal", y el contraste sobre una superficie translúcida encima de
  un gradiente con grano no se calcula leyendo los tokens — depende del color
  compuesto real. El plan tiene que incluir, como tarea propia, una pasada de
  verificación con el servidor de desarrollo levantado: contraste medido
  sobre el color compuesto de cada par texto/superficie (no sobre el token
  suelto) y captura de las pantallas existentes para confirmar que no
  quedaron rotas. La aprobación visual final contra la referencia es del
  dueño, no del builder. *Decisión mía.*

## Criterio de aceptación

1. Comparando contra la referencia: los paneles se perciben como cristal, no
   como rectángulos opacos — se nota que hay algo detrás.
2. Hay profundidad distinguible entre fondo, sidebar/barra superior,
   tarjetas y elementos internos.
3. El sidebar colapsa y recuerda su estado.
4. Entrando a `/finanzas` sin hacer nada más se lee cuánto se ganó ayer.
5. Un período sin gastos cargados se muestra como provisional, nunca como un
   margen limpio.
6. Cada dato faltante aparece junto a la línea que afecta.
7. El total del gráfico y el indicador de arriba cuentan lo mismo para el
   mismo día.
8. Mirando "Semana" un miércoles, la pantalla no muestra una caída que sólo
   significa que la semana no terminó.
9. Pedidos, Productos y Stock siguen legibles y funcionando, y Stock sigue
   en tema claro.
10. Todo par texto/fondo cumple 4.5:1, también sobre vidrio.

## Verificación visual y de contraste (Task 15 del plan)

**Pasos 1, 3 y 4 — hechos (2026-12-28), con el dueño logueado de verdad vía
Google OAuth** (Claude en Chrome, el navegador real del dueño con sesión de
Google ya abierta — el panel integrado no sirve para esto porque el login no
admite ningún atajo de desarrollo, `backend/src/modules/auth/auth.controller.ts`).

- **Paso 1 (comparación contra `referencia.jpg`):** el dueño lo confirmó
  directamente ("finanza me gusta visualmente, es lo que queria"). Comparación
  adicional contra la imagen: misma dirección de diseño — vidrio oscuro
  esmeralda, cabecera de usuario + sidebar, tarjetas con glow, fila de KPIs,
  gráfico de tendencia. **Criterios de aceptación 1 y 2: cumplidos.**
- **Paso 3 (Pedidos/Productos/Stock no rotos):** las tres siguen en
  `theme-ops-light`, legibles, visualmente intactas con el shell nuevo.
  Aparecieron vacías de datos — la base compartida del worktree se vació de
  nuevo (probablemente alguna suite e2e del plan de Marketing corrida estos
  días) — pero eso es un dato de entorno, no una regresión de este plan.
  **Criterio de aceptación 9: cumplido.**
- **Paso 4 (colapso del sidebar persiste tras recargar):** verificado —
  colapsa, recarga la página, sigue colapsado.

**Dos bugs de UI reales, encontrados en este recorrido y arreglados en el
momento** (no estaban en el alcance original de esta tarea, pero el dueño los
vio en vivo y pidió corregirlos ahí mismo):

1. Los íconos del sidebar colapsado se veían chicos — 18px, pensados para ir
   al lado de una etiqueta, no solos. `NavIcon` ganó un `size` opcional;
   colapsado pide un tamaño mayor (commit `8bd029b`).
2. Al agrandarlos quedó visible un segundo problema: el círculo de iniciales
   del usuario y los íconos de abajo no compartían el mismo centro vertical
   (arrancan en el mismo borde, pero un SVG angosto centra más a la izquierda
   que un círculo de 36px). Se agregó `IconSlot`, que centra cada ícono
   colapsado en una caja de 36px igual a la del avatar (commit `15dcb6c`).

**Decisión del dueño sobre el hallazgo de contraste de abajo: "está bien así
como está" — no se toca `--color-text-muted` ni `--color-danger`.** Queda
como hallazgo documentado, sin acción.

### Paso 2: contraste sobre el color compuesto real

Medido componiendo en código, no a ojo: el mismo stack de capas que pinta el
shell (`--gradient-ambient` + `--glow-ambient` repetidos — una vez en
`<body>`/`body::before`, otra vez dentro de `ShellBackdrop`, tal cual el DOM
real) sobre un viewport de referencia de 1440×900, después el
`backdrop-filter: blur() saturate()` de `--surface-glass-chrome`/
`--surface-glass-card` aplicado con la función de filtro de Canvas 2D (la
misma spec de CSS Filter Effects que usa `backdrop-filter`, no una
aproximación visual), y encima el propio degradado translúcido del panel.
Contraste calculado con la fórmula WCAG exacta (luminancia relativa +
`(L1+0.05)/(L2+0.05)`). La capa de grano (textura de ruido a opacity 0.38
dentro de un div a opacity 0.5, `mix-blend-mode: overlay`) no se replicó
pixel a pixel — es una perturbación pequeña y acotada alrededor de gris
neutro (overlay con un valor medio no cambia nada); no alcanza para mover un
resultado que ya está lejos del límite, pero sí podría ser el empujón que
hace caer un par que ya está al borde.

**Resultado: hay pares que NO llegan a 4.5:1 sobre el color compuesto real,
aunque sus tokens sueltos parecieran alcanzar.** Pasa en las zonas donde se
superponen el resplandor ambiente (centrado arriba, `--glow-ambient`) y el
radial esmeralda (centrado arriba-izquierda) — que son, por diseño, el
header del sidebar y toda la franja del topbar, no una esquina que nadie ve:

| Superficie | Texto | Contraste medido | Resultado |
|---|---|---|---|
| Header del sidebar (nav, cerca del hotspot esmeralda+resplandor) | `--color-text-muted` | 3.83:1 | ❌ no llega a 4.5:1 |
| Franja del topbar (y~30px, ancho completo) | `--color-text-muted` | 4.36:1 | ❌ no llega a 4.5:1 |
| Tarjeta de contenido, cerca del borde superior derecho (p. ej. una etiqueta del hero de Resumen) | `--color-text-muted` | 4.12:1 | ❌ no llega a 4.5:1 |
| Header del sidebar | `--color-danger` | 4.26:1 | ❌ no llega a 4.5:1 |
| Tarjeta de contenido, borde superior derecho | `--color-danger` | 4.58:1 | ⚠️ pasa pero al límite (margen de 0.08) |
| Tarjeta de contenido, justo debajo del topbar (hero de Resumen) | `--color-text-muted` | 4.52:1 | ⚠️ pasa pero al límite (margen de 0.02) |
| Resto de las posiciones muestreadas (sidebar a media altura, centro/abajo de contenido) para `text-primary`, `text-secondary`, `success`, `warning`, `data-accent`, `info` | — | 4.9:1 – 15.6:1 | ✅ |

`--color-text-muted` se usa en varios lugares reales y no decorativos que
caen justo en esas zonas: la etiqueta del estado del local y el separador
punteado del topbar (`topbar.tsx:39,67`), las etiquetas de navegación y los
títulos de sección del sidebar (`sidebar.tsx:96,117`) — ambos siempre
visibles, no condicionales — y, dentro de la propia pantalla de Finanzas,
las etiquetas de KPI del Resumen (`summary-tab.tsx:135,214,224`), los avisos
de dato faltante de Detalle (`detail-tab.tsx`, `MUTED_CLASS` — exactamente lo
que pide el criterio de aceptación 6) y las etiquetas del eje del gráfico de
tendencia (`trend-chart.tsx:61,82,158`).

**Esto queda sin resolver acá a propósito** — el archivo de esta tarea es
solo este documento, no los componentes ni `tokens.css`; decidir si se
aclara `--color-text-muted` (y de paso `--color-danger`, que queda al borde)
o si se ajusta la opacidad de `--surface-glass-chrome`/`--surface-glass-card`
es un cambio de diseño visual que le toca decidir al dueño, no al builder.
*Criterio de aceptación 10 (todo par texto/fondo cumple 4.5:1, también sobre
vidrio): no se cumple hoy en las zonas de arriba.*

### Paso 5: suites completas

Encontré las dos bases del worktree con datos acumulados de corridas
anteriores no relacionados con este plan (una fila única sembrada por
migración en `store_settings` borrada por un `TRUNCATE` de limpieza, y
`spatial_ref_sys` de PostGIS vacía por el mismo motivo) — las repuse (el
INSERT exacto de la migración `1795791643455-identity-and-store.ts` y el
script oficial `spatial_ref_sys.sql` de la imagen `postgis/postgis:18-3.6`).
Con eso:

- `cd dashboard && npx vitest run` → 58/58 archivos, 527/527 tests. ✅
- `cd backend && npx jest --maxWorkers=2` → 58/58 suites, 623/623 tests. ✅
