# Vidrio y arrastre en el dashboard — diseño

**Fecha:** 2026-12-16
**Estado:** propuesta
**Spec previa:** `docs/superpowers/specs/2026-12-14-dashboard-design.md`

## Intención

Dos cosas que el dueño pidió mirando el dashboard ya construido contra la
referencia que él mismo había elegido:

1. **Que el panel se vea como la referencia de verdad.** Hoy comparte el rosa
   y poco más. Falta la profundidad: superficies translúcidas, paneles que
   flotan, sombras.
2. **Que las tarjetas del tablero se arrastren entre columnas**, como un
   tablero de Trello, en vez de depender solo de los botones.

### Por qué ahora

La spec del 14/12 ya había elegido replicar el lenguaje visual de **Lumelle**
(`demo.codeandchill.store/lumelle`) y de ahí extrajo su tabla de tokens. Pero
esa tabla capturó **solo color, radios y tipografía**: nunca incluyó vidrio,
elevación ni sombra. Verificado sobre el código actual: no existe un solo
`backdrop-filter`, `blur` ni `shadow` en todo el dashboard.

Es decir, lo construido es fiel a la tabla; la tabla se quedó corta. Esto no
cambia la dirección visual elegida — la termina.

El arrastre, en cambio, es alcance nuevo.

## Objetivos

- Que alguien que conoce la referencia reconozca el panel como "esa estética",
  no solo como "algo rosa".
- Que cocina pueda mover un pedido de columna con el dedo en la tablet, sin
  buscar un botón chico.
- Que el arrastre nunca invente estado: el backend sigue siendo la autoridad.
- Que todo lo que se puede hacer arrastrando se siga pudiendo hacer sin
  arrastrar.

## No-objetivos

- **Tocar el backend.** Cero endpoints nuevos, cero cambios en la máquina de
  estados. Todo lo que el arrastre necesita ya existe.
- **Reordenar tarjetas dentro de una columna.** El orden lo decide el servidor
  (`created_at asc`); arrastrar dentro de la misma columna no hace nada.
- **Construir pantallas nuevas.** Productos, Stock, Finanzas, Marketing y
  Configuración siguen sin existir después de esto.
- **Copiar la composición de la referencia** (su pantalla de resumen con
  métricas y gráficos). Eso exigiría construir contenido que todavía no existe.

## Anti-objetivos

Esto sale mal, aunque funcione, si:

- **El tablero se vuelve lento en la tablet.** Es la pantalla que se mira todo
  el turno; un arrastre que tironea es peor que no tener arrastre.
- **Una tarjeta "se mueve" y en realidad no pasó nada en el backend.** Un
  pedido que cocina cree aceptado y el sistema no, es un pedido perdido.
- **El vidrio se come la legibilidad.** Un número de pedido que cuesta leer de
  lejos rompe la pantalla de cocina.
- **Queda una acción sin forma de ejecutarse** porque se la reemplazó por un
  gesto.

## Restricciones

- **Contraste 4.5:1** en todo par texto/fondo, heredado de la spec del 14/12.
  Las superficies translúcidas cambian el fondo efectivo del texto, así que
  esto condiciona cuánta transparencia se puede usar.
- **El estado nunca se comunica solo por color** (misma spec).
- **Tablet como dispositivo principal de `/cocina`.** Táctil, no mouse.
- **Sin estado optimista** (restricción heredada del plan de cocina/pedidos):
  la caché se toca recién cuando el backend respondió.
- Stack fijo: Next.js 16.5, React 19.3, Tailwind v4, React Query v5.

## Enfoques considerados

**A. Vidrio solo en las tarjetas.** Tokens nuevos aplicados a las tarjetas de
pedido y los diálogos; sidebar y barra superior sin tocar. Lo más barato, pero
el resultado sigue sin parecerse a la referencia: lo que más la define es el
sidebar que flota y la profundidad general, no las tarjetas.

**B. Sistema de superficies en todo el panel.** ← **elegido**
Tokens nuevos (vidrio, elevación, resplandor) más una pieza de superficie
reusable, aplicada al sidebar —que pasa a flotar con margen y esquinas
redondeadas—, la barra superior, las tarjetas, los diálogos y el login. Toca
todas las pantallas de una vez.

**C. Rehacer la composición entera de la referencia.** Descartado: su pantalla
de resumen muestra secciones que este proyecto todavía no tiene, así que
habría que construir el contenido para poder mostrar el diseño.

**Por qué B:** con A el dueño va a pedir B en cuanto lo vea, y hacerlo en dos
tandas cuesta más que hacerlo una vez.

## Dirección visual: el sistema de superficies

### Decisión de fondo: blur solo donde hay algo que desenfocar

`backdrop-filter` es caro, y un tablero de cocina puede tener decenas de
tarjetas a la vez en una tablet. Pero además es **innecesario** en la mayoría
de ellas: detrás de las tarjetas solo está el degradado ambiente, que ya es
liso — desenfocar un degradado liso da el mismo degradado liso.

Entonces:

- **Con blur:** solo las superficies que se superponen a contenido que scrollea
  o se mueve — sidebar, barra superior, diálogos y sus fondos oscurecedores.
  Son pocas y no se multiplican.
- **Sin blur, solo translúcidas:** las tarjetas de pedido y los paneles de
  columna. Visualmente equivalentes sobre el degradado, a costo cero.

Esta es una decisión mía, no del dueño. Si en la tablet real el resultado se
ve plano, subir una tarjeta a blur es un cambio de una línea.

### Decisión de alfa: superficies opacas al 85% o más

Las superficies se quedan entre 85% y 90% de opacidad, no al 40–60% de un
glassmorphism de manual. Dos razones: mantiene el contraste del texto dentro
del 4.5:1 ya verificado para los tokens de la spec anterior (el fondo efectivo
sigue siendo casi el mismo gris oscuro), y es lo que hace que el blur sea
prescindible en las tarjetas.

### Tokens nuevos

Se agregan a `dashboard/styles/tokens.css`. Ninguno de los tokens existentes
cambia de valor.

| Token | Valor | Uso |
|---|---|---|
| `--surface-chrome` | `#1d1418d9` | Sidebar, barra superior, diálogos (las que llevan blur) |
| `--surface-raised` | `#241a1fe6` | Tarjetas de pedido, paneles de contenido |
| `--surface-sunken` | `#ffffff08` | Fondo de columna del tablero |
| `--surface-scrim` | `#0c0709b3` | Fondo oscurecedor detrás de un diálogo |
| `--blur-chrome` | `18px` | Único valor de desenfoque del sistema |
| `--border-glass` | `#fae8ee1f` | Borde de superficie translúcida |
| `--border-glass-strong` | `#fae8ee33` | Borde de superficie enfocada o arrastrada |
| `--shadow-raised` | `0 8px 24px -12px #00000099` | Tarjetas |
| `--shadow-floating` | `0 24px 56px -20px #000000b3` | Sidebar, diálogos, tarjeta en vuelo |
| `--glow-ambient` | `radial-gradient(60% 40% at 50% 0%, #ff7ba11f, transparent 70%)` | Resplandor rosa detrás del encabezado |
| `--layout-shell-inset` | `14px` | Margen del sidebar flotante contra el borde |

### Cómo se aplica

- **Sidebar:** deja de estar pegado al borde. Flota con `--layout-shell-inset`
  de margen en los cuatro lados, radio `xl` (26px), `--surface-chrome` con
  `--blur-chrome` y `--shadow-floating`. Es el cambio que más se nota.
- **Barra superior:** `--surface-chrome` con blur, borde inferior
  `--border-glass`.
- **Resplandor:** una sola capa `--glow-ambient` anclada arriba y al centro del
  área de contenido, detrás de todo. Es lo segundo que más lee como "la
  referencia".
- **Tarjetas de pedido:** `--surface-raised`, borde `--border-glass`,
  `--shadow-raised`. El borde de color por demora (hoy `--color-warning` /
  `--color-danger`) se mantiene y pisa a `--border-glass` cuando aplica.
- **Columnas del tablero:** `--surface-sunken` con radio `lg`, para que se lean
  como carriles y no como fondo vacío.
- **Diálogos:** `--surface-chrome` con blur y `--shadow-floating`; su fondo
  oscurecedor pasa a `--surface-scrim` con blur. El detalle de pedido y el
  diálogo de repartidor pueden quedar apilados: en ese caso **solo el fondo
  oscurecedor de más arriba lleva blur**. Apilar dos desenfoques es
  exactamente el costo que este sistema evita a propósito.
- **Login:** la tarjeta de login toma `--surface-chrome`. Es una superficie
  sola, sale gratis.

### Pieza reusable

Un componente de superficie (`<Surface>` o equivalente) que recibe la variante
(`chrome` / `raised` / `sunken`) y aplica superficie, borde, radio y sombra
juntos. Los lugares de arriba lo usan en vez de repetir clases. Que sea
componente, utilidad de CSS o ambas cosas queda a criterio de quien planifique;
lo que importa es que el valor de cada variante viva en un solo lugar.

## Arrastre de tarjetas

### Librería

`@dnd-kit/core` 6.3.1. Verificado contra el registro de npm: su rango de pares
(`react >=16.8.0`) cubre React 19.3.1, y trae sensores de puntero, táctiles y
de teclado de fábrica, así que funciona en la tablet sin trabajo extra.

### Cómo se agarra una tarjeta

Las columnas scrollean y la tarjeta entera ya es clickeable (abre el detalle),
así que el gesto tiene que distinguirse de los otros dos. Igual que Trello en
el celular: **se mantiene apretada la tarjeta un momento y recién ahí empieza a
arrastrarse**, con una tolerancia de movimiento para que un dedo que tiembla no
cancele el gesto. Un toque corto sigue abriendo el detalle; deslizar sin
mantener sigue scrolleando la columna. Con mouse alcanza con un umbral de
distancia, sin espera.

Decisión mía: apretar y mantener, no un asa de arrastre dedicada. El asa es un
blanco chico para un dedo apurado, justo lo contrario de lo que esta pantalla
necesita.

### Dónde aplica

Solo en el tablero (`order-columns.tsx`), que es lo que muestran tanto
`/cocina` como la pestaña Tablero de `/pedidos`. **El historial de `/pedidos`
no cambia:** es una tabla de pedidos ya cerrados, no tiene columnas de estado
a las que arrastrar.

### Qué se puede arrastrar y adónde

Solo hacia adelante, siguiendo la máquina de estados del backend
(`backend/src/modules/orders/order-state-machine.ts`), que no permite volver
atrás:

| Desde | Hasta | Acción que dispara |
|---|---|---|
| NUEVOS | EN COCINA | `acceptOrder` |
| EN COCINA | LISTOS | `markReady` |
| LISTOS | EN CAMINO | `assignRider` + `markOnTheWay` (ver abajo) |

Soltar en EN CAMINO una tarjeta que viene de NUEVOS, o soltar cualquier tarjeta
en una columna anterior, **no se bloquea durante el gesto**: se deja soltar y
la tarjeta vuelve sola a su columna con un aviso corto. Se decidió así para no
tener que explicarle a nadie por qué una zona "no la acepta".

### El caso del repartidor

Al soltar en EN CAMINO, mirando solo los repartidores **disponibles**
(`available: true`, el mismo criterio con el que el diálogo de hoy deshabilita
a los demás):

- **Uno disponible:** se asigna solo, sin preguntar. La tarjeta se queda.
- **Dos o más:** se abre el diálogo de repartidor ya existente. Si el dueño
  elige, la tarjeta se queda; si cancela, vuelve a LISTOS.
- **Ninguno:** la tarjeta vuelve a LISTOS con el aviso de que no hay
  repartidores disponibles.

Para que esa decisión sea inmediata al soltar, el tablero precarga la consulta
de repartidores al montarse, en vez de esperar a que el diálogo la pida.

**Si la lista precargada está vieja o no está.** La precarga sirve para decidir
rápido, no para tener razón: quien tiene razón es el backend.

- **La lista dice "uno disponible" pero ya no lo está** (el backend responde
  409 u otro error): la tarjeta vuelve a LISTOS con el mensaje del backend,
  igual que cualquier otro soltado rechazado, y la lista de repartidores se
  refresca para que el próximo intento parta de datos frescos. No se abre el
  diálogo como premio consuelo: mostraría la misma lista vieja.
- **La lista todavía no cargó, o falló al cargar:** se abre el diálogo, que ya
  tiene sus propios estados de carga y de error. No se trata como "ninguno".

**Si `assignRider` sale bien y `markOnTheWay` falla.** El repartidor queda
asignado y el pedido en LISTOS. Se acepta tal cual: es exactamente lo que ya
pasa hoy con el diálogo, y `assignRider` es idempotente del lado del backend,
así que reintentar con el mismo repartidor es inofensivo. La tarjeta vuelve a
LISTOS con el mensaje del backend.

### El backend manda

Soltar dispara exactamente la misma acción que el botón equivalente, por el
mismo camino (`useOrderAction`), con las mismas reglas de caché, error y 409
que ya existen.

**Qué pasa mientras la acción está en vuelo.** La tarjeta se muestra en la
columna de destino, visiblemente en estado pendiente. Esto **no** contradice la
restricción de "sin estado optimista": esa restricción es sobre la caché, que
acá no se toca hasta que el backend responde. Lo que se agrega es una marca
local y temporal de "esta tarjeta está viajando", que vive solo mientras dura
la llamada y que la pantalla usa para ubicarla. El pedido sigue teniendo su
estado real del servidor todo el tiempo.

Reglas de esa marca:

- Si el backend confirma, la marca se borra y la tarjeta queda donde ya la puso
  la actualización normal de la caché.
- Si el backend rechaza, la marca se borra, la tarjeta vuelve sola a su columna
  de origen y se muestra el mensaje del backend sobre esa tarjeta, igual que
  cuando falla un botón.
- Si llega un evento de socket o un refetch para ESE pedido mientras viaja, la
  marca manda hasta que la acción termine. Así una tarjeta nunca salta de
  columna dos veces en un segundo.

Esta es una decisión mía. La alternativa era dejar la tarjeta en la columna de
origen con un spinner hasta la respuesta: más simple, pero pierde justamente la
sensación de tablero que motivó el pedido.

**De quién es ese estado.** Hoy cada botonera crea su propia instancia de
`useOrderAction`. El soltado se resuelve a nivel de pantalla, así que hace falta
un dueño único por tablero. Decisión mía: ese dueño es compartido con las
botoneras de las tarjetas, de modo que una tarjeta con una acción en vuelo —sea
por botón o por arrastre— no se puede arrastrar, y el error de un soltado se
muestra en el mismo lugar que el error de un botón. Sin eso se podría arrastrar
una tarjeta mientras su propio botón está disparando otra cosa.

### Los botones se quedan

Rechazar, Cancelar y "Cobré el efectivo" no tienen columna a la que arrastrar
—rechazado y cancelado no se muestran en el tablero—, así que el arrastre cubre
los tres pasos de avance y los botones siguen cubriendo todo. Además son el
camino accesible por teclado y el que ya está probado.

### Accesibilidad

El arrastre se suma, no reemplaza: toda acción sigue disponible por botón. Se
usan los sensores de teclado y los anuncios para lector de pantalla que trae la
librería, con textos en español.

## Qué queda a criterio de quien construye

- Si la pieza de superficie es un componente de React, un conjunto de utilidades
  de Tailwind, o las dos cosas.
- La forma exacta de la tarjeta en vuelo (opacidad, rotación, escala) y del
  hueco que deja en la columna de origen.
- Cómo se muestra el aviso de "volvió sola" — reusando el banner de error que
  ya tienen las tarjetas o uno propio.
- El orden de las tareas y cómo se reparten entre el sistema de superficies y
  el arrastre.

## Alcance de archivos (orientativo)

- `dashboard/styles/tokens.css` — tokens nuevos
- `dashboard/app/globals.css` — capa de resplandor
- Pieza de superficie nueva, más su uso en: sidebar, barra superior, tarjeta de
  pedido, columnas, detalle de pedido, diálogo de repartidor, login
- `dashboard/components/orders/order-columns.tsx` — zonas de soltado
- `dashboard/components/orders/order-card.tsx` — tarjeta arrastrable
- `dashboard/app/cocina/page.tsx` y `dashboard/app/(shell)/pedidos/page.tsx` —
  contexto de arrastre, precarga de repartidores, resolución del soltado
- `dashboard/package.json` — `@dnd-kit/core`

Backend: sin cambios.
