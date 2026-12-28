# App móvil del cliente — Rebanada 3: seguimiento, código de entrega, calificación e historial — Diseño

**Alcance:** tercera y última rebanada vertical de la app móvil del cliente
(Expo + React Native). Cubre los pasos 12 y 13 del flujo del cliente del spec
padre —ver el pedido avanzar en vivo, con tiempo estimado, y calificarlo— más
dos cosas que no estaban en el spec padre y salieron de la conversación de
diseño: el **código de confirmación de entrega** y el **historial de pedidos
anteriores**.

**Spec padre:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`
**Rebanada 1:** `docs/superpowers/specs/2026-12-26-mobile-app-vitrina-design.md`
**Rebanada 2:** `docs/superpowers/specs/2026-12-26-mobile-app-checkout-design.md`
— esta rebanada crece sobre la pantalla de "pedido recibido" que dejó la
rebanada 2 (`app/(customer)/order/[id].tsx`, §7.13 de ese diseño) y sobre su
cliente de API, su sesión y su sistema visual. No los reabre.

---

## 1. Intención y por qué

Hoy un cliente paga y queda a ciegas. La pantalla de "pedido recibido" le dice
el número, el total y un rango de minutos fijo, y ahí se termina: si el local
acepta el pedido, si ya salió, si está por llegar, nada de eso aparece solo —
tiene que cerrar la app y volver a abrirla, y aun así va a leer el mismo texto.
Esa ceguera es la que hace que la gente llame por teléfono para preguntar "¿ya
salió?", que es exactamente el laburo que esta app existe para sacarle de
encima al local.

El backend ya emite cada cambio de estado a un canal en vivo, con una sala por
pedido, desde la rebanada del dashboard de cocina. **Hoy no lo escucha nadie.**
Esta rebanada engancha la app a ese canal, y de paso cierra las dos puntas que
quedaron abiertas: calificar lo que llegó, y volver a ver lo que se pidió antes.

El código de entrega entra acá por una razón distinta: el repartidor va a tener
su propia app más adelante, con GPS y chat, y nada de eso se construye en esta
rebanada. Pero el código tiene que **existir desde el momento de la compra** y
viajar en el pedido, porque es lo que el cliente le va a decir al repartidor en
la puerta. Si se deja para después, los pedidos viejos no lo tienen y hay que
inventarles uno. Así que acá se deja construido de punta a punta —generado,
visible para el cliente, y validado por el endpoint que el repartidor va a
llamar— y lo único que falta es la pantalla donde él lo escriba.

---

## 2. Objetivos

1. **El pedido se mueve solo mientras el cliente mira.** Cada cambio de estado
   aparece en la pantalla sin que toque nada y sin recargar, por el canal en
   vivo que el backend ya emite.
2. **Tres pasos, no nueve.** El cliente ve *confirmado*, *en camino* y
   *entregado*, con la hora de cada uno. Los estados internos del local
   (preparando, listo) no se le muestran.
3. **Un tiempo estimado honesto.** Dos horas concretas, no un contador de
   minutos, y recién desde que el local confirma — nunca antes.
4. **El código de entrega, a la vista.** Cuatro caracteres, grandes, desde que
   el pedido queda confirmado hasta que se entrega.
5. **Calificar el pedido entregado** con estrellas y un comentario opcional,
   en la misma pantalla.
6. **Volver a ver los pedidos anteriores**, y calificar uno viejo que haya
   quedado sin calificar.
7. **No perder el pedido en curso.** Si el cliente cierra la app y vuelve, el
   inicio lo devuelve a su pedido de un toque.
8. **El endpoint de entrega del repartidor exige el código**, listo para que su
   app futura lo llame sin tocar el backend de nuevo.

---

## 3. No-objetivos (no se construyen acá)

- **La app del repartidor**, en cualquier forma: ni pantalla en el dashboard,
  ni sección en la app del cliente. Va a ser un proyecto propio, con GPS y
  chat con el cliente, y es demasiado grande para meterlo acá. Mientras tanto,
  marcar "entregado" sigue saliendo del dashboard como hoy.
- **GPS, de cualquier lado.** Se evaluó usar la ubicación del celular del
  repartidor para habilitar el campo del código recién al llegar; se descartó
  (ver §6).
- **Chat entre cliente y repartidor.**
- **Notificaciones push.** Requieren un development build —en Expo Go, en
  Android, están deshabilitadas desde el SDK 53— y hoy la app sólo corre en
  Expo Go. El backend ya tiene el servicio de push escrito y los textos en
  castellano; lo que falta es el build y el registro del token del dispositivo.
  Queda para cuando el build exista.
- **Seguir al repartidor en un mapa.** El spec padre lo descarta a propósito:
  el tiempo estimado es un rango por zona, configurado a mano, no una
  predicción.
- **Login con Google.** Sigue pendiente por su cuenta, sin relación con esta
  rebanada.
- **Paginación del historial.** Hoy el endpoint devuelve todos los pedidos del
  cliente de una; con el volumen de una pizzería de un local eso tarda años en
  molestar. Ver §10.

---

## 4. Anti-objetivos (esto estaría fallado aunque funcione)

- **Prometer una hora que no se va a cumplir.** Un rango que se cumple genera
  más confianza que un minuto exacto que se incumple. Si el local todavía no
  confirmó, no hay hora que mostrar: inventarle una es peor que no decir nada.
- **Una pantalla congelada que parece viva.** Si el canal se cae y la pantalla
  sigue mostrando "confirmado" cuando el pedido ya salió hace veinte minutos,
  es peor que no tener seguimiento: el cliente confía en algo que le miente.
  Por eso el canal en vivo nunca va solo (§6).
- **Mostrarle al cliente la cocina.** Que la pizza esté lista y esperando al
  repartidor es un asunto del local. Un paso "listo" que se queda quieto diez
  minutos genera la llamada telefónica que esta rebanada existe para evitar.
- **Un pedido que queda trabado para siempre** porque el cliente no tiene el
  código a mano, se quedó sin batería o no está. El dashboard tiene que poder
  cerrar la entrega igual.
- **Obligar a calificar.** La calificación es una oferta, nunca una puerta que
  haya que cruzar para seguir usando la app.

---

## 5. Restricciones

- **Expo SDK 58, React Native 0.88.2, React 19.3, expo-router 58.** Expo
  cambió: cualquier API de Expo o React Native se verifica contra
  `npx @expo/agent-cli docs:search` o contra el código instalado, nunca contra
  lo que uno recuerda. Paquetes con `npx @expo/agent-cli install`, nunca
  `npm install`. `npx @expo/agent-cli typecheck` y `lint` antes de dar una
  tarea por terminada. `ios/` y `android/` no se tocan a mano.
- **Sólo Expo Go.** No hay development build, ni cuenta de EAS, ni SDK de
  Android ni Java en la máquina de desarrollo. Todo lo que esta rebanada
  construya tiene que ser verificable en Expo Go.
- **El canal en vivo es Socket.IO 4.8.4** del lado del servidor
  (`socket.io ^4.8.4`, `@nestjs/platform-socket.io ^11.2.12`). El cliente de la
  app tiene que ser `socket.io-client` de la misma línea 4.x.
- **La plata es siempre en centavos enteros**, nunca en decimales.
- **Castellano rioplatense, en minúscula, sin signos de apertura** en todo lo
  que lee el cliente. "tiempo estimado", nunca "ETA".
- **El dueño no puede probar en un dispositivo real por ahora** (no comparte
  red con la máquina de desarrollo). Todo lo que se construya tiene que quedar
  cubierto por tests automáticos que corran sin dispositivo, y lo que sólo se
  pueda ver en un celular tiene que quedar listado como pendiente de verificar.
- **La rebanada 2 está mergeada en `main`.** Esta se apoya en ella sin
  reabrirla.

---

## 6. Enfoques considerados

### Cuánto "en vivo"

El backend ya emite `order:status` a la sala `order:<id>` en cada cambio de
estado, con el pedido entero como payload. Tres caminos:

- **Sólo recargar cada tanto.** La pantalla vuelve a pedir el pedido cada 15–20
  segundos mientras está abierta. Lo más simple que existe, sin dependencias
  nuevas, verificable en cualquier lado. Pero el cambio tarda hasta 20 segundos
  en aparecer.
- **Sólo el canal en vivo.** Se engancha a la sala del pedido y el cambio
  aparece en el momento. Cuesta una dependencia y manejar reconexiones.
- **El canal en vivo, con la recarga como red.** ← **elegido.** Todo lo del
  canal, más una recarga periódica por si se cae. El canal ya está hecho del
  lado del servidor, así que es casi gratis; y la red cubre justo lo que más va
  a pasar durante las pruebas —el celular se duerme, el túnel de Expo se
  corta— que sin ella deja la pantalla congelada mintiendo, que es uno de los
  anti-objetivos de §4.

### Dónde carga el código el repartidor

- **Una página en el dashboard, abierta desde el celular del repartidor.** Era
  lo más barato: el dashboard ya es web, no hay nada que instalar, y la API del
  repartidor ya existe entera (su cola, "salí", "entregado", "cobré").
- **Una sección de repartidor dentro de la app del cliente.** Más prolijo, pero
  hoy la app sólo corre en Expo Go: el repartidor tendría que instalar Expo Go
  y escanear un QR cada vez.
- **Ninguna de las dos, por ahora.** ← **elegido.** El repartidor va a tener su
  propia app, dentro de la del cliente, con GPS y chat; eso es un proyecto
  aparte. Acá se deja el código generado, visible y validado por el endpoint,
  y nada más.

### El candado de GPS sobre el campo del código

Se evaluó que el campo del código se habilitara recién cuando el repartidor
llegara al destino, comparando la ubicación de su celular contra las
coordenadas del pedido. Se descartó, y vale dejar escrito por qué, para que no
vuelva a aparecer sin pensarlo:

- El navegador **no entrega la ubicación en una conexión sin candado**: sólo en
  HTTPS o en la propia máquina. El dashboard corre local y sin certificado, así
  que el repartidor abriéndolo desde su celular ni siquiera recibiría el pedido
  de permiso.
- El GPS de un celular yerra entre 10 y 50 metros, y peor entre edificios. Un
  radio chico deja al repartidor parado en la puerta con el campo trabado.
- Y sobre todo: el candado era **para comodidad**, para que el campo apareciera
  en el momento justo, no para tener constancia de que estuvo en la puerta. Un
  mecanismo caro y frágil para un problema que se resuelve mostrando el campo
  cuando el pedido está en camino.

Si algún día se quiere **constancia** de la entrega, eso es otra cosa y hay que
validarla del lado del servidor; el código de 4 caracteres ya cubre buena parte
de eso.

### De dónde sale la hora de cada paso

El backend ya guarda cada transición en `order_status_history` con su hora,
pero no la manda en el pedido. Dos caminos: exponerla, o mostrar los pasos
prendidos y apagados sin horas. Se eligió **exponerla**: es un agregado chico
(una lectura más al armar el pedido) y sin horas el seguimiento pierde casi
todo lo que lo hace útil — "confirmó hace rato" no es información, "confirmó
19:45" sí.

### Desde cuándo cuenta el tiempo estimado

- **Desde que el cliente pide:** cualquier demora del local en confirmar se
  come el rango, y el pedido llega tarde aunque todo haya salido bien.
- **Desde que el local confirma** ← **elegido**, confirmado con el dueño: lo
  que tardan en confirmar depende del caso, así que arrancar el reloj antes es
  prometer algo que no controlan. Antes de la confirmación no se muestra
  ninguna hora.

---

## 7. Decisiones de implementación

### 7.1. Lo que el backend ya expone (contratos exactos, verificados en el código)

Nada de esto se reconstruye; se consume tal cual está.

**Canal en vivo — `OrdersGateway`** (`backend/src/modules/realtime/orders.gateway.ts`):

- Socket.IO sobre el mismo origen que la API, namespace por defecto (`/`),
  `cors: { origin: true }`.
- El handshake se autentica con el JWT en `socket.handshake.auth.token` (no hay
  header `Authorization` en un handshake de WebSocket). Token ausente o
  inválido ⇒ el servidor **desconecta el socket**, no devuelve error.
- `emit('subscribe:order', { orderId })` responde un ack `{ ok: boolean }`.
  Entra el `customer` dueño del pedido; un pedido ajeno o inexistente responde
  `{ ok: false }` sin distinguir cuál de los dos es.
- Evento recibido: **`order:status`**, con el **`OrderDto` entero** como
  payload (`emitStatusChanged` ⇒ `emitToOrder(order.id, 'order:status', order)`).
  Es decir: todo lo que §7.2 agregue al DTO viaja solo por el canal, sin tocar
  el gateway.
- `transition()` recarga el pedido **después** de confirmar la transacción y
  recién ahí emite, así que el payload siempre incluye la transición que lo
  disparó.

**Endpoints del cliente** (`backend/src/modules/orders/orders.controller.ts`):

- `GET /orders/:id` → `OrderDto`. Un `customer` que no es el dueño recibe 404,
  nunca 403.
- `GET /orders/mine` → `OrderDto[]`, **todos** los pedidos del usuario, más
  nuevo primero, sin paginar.
- `POST /orders/:id/rating`, body `{ stars: number, comment?: string | null }`
  → **201 sin cuerpo**. `stars` entero de 1 a 5 (400 si no). 400 si el pedido
  no está `delivered`. **409 si ya fue calificado** (`order_ratings.order_id`
  es `UNIQUE`). 404 si no es del usuario.

**Estados** (`order_status`): `pending_payment`, `pending_acceptance`,
`accepted`, `ready`, `on_the_way`, `delivered`, `rejected`, `cancelled`,
`expired`.

**La pantalla de pedido que ya existe** (`app/(customer)/order/[id].tsx`, con
su `hooks/use-order.ts`) ya resuelve, y esta rebanada no reabre: la
verificación del pago con espera creciente, el pago rechazado (que deja
`status` en `pending_payment` hasta que lo mueva el cron, por eso se mira
también `paymentStatus`), los cuatro estados terminales con su texto, esconder
el tiempo estimado donde no corresponde, "volver al carrito" en los estados
recuperables, y la redirección al login si vence la sesión. Lo único de esa
pantalla que sí cambia son los titulares de `accepted`/`ready` (ver §7.6) y
todo lo que se le agrega de §7.7 para abajo.

### 7.2. Lo que el backend agrega

Tres campos nuevos en `OrderDto`, una columna nueva y una validación.

**`statusHistory: Array<{ status: OrderStatus; at: string }>`** — las
transiciones del pedido, de la más vieja a la más nueva, leídas de
`order_status_history` (`status`, `created_at`) al armar el DTO. `at` en
ISO-8601 con zona, como el resto de las fechas del DTO. **No** incluye
`changed_by_user_id`: quién movió el pedido es asunto del local, no del
cliente.

**`deliveryCode: string`** — cuatro caracteres, el código que el cliente le
dice al repartidor.

- Columna nueva `orders.delivery_code varchar(4) not null`. La migración la
  agrega nullable, rellena los pedidos existentes con un código generado, y
  recién después la pone `not null`.
- **Lo genera la base, con una función y un `default` en la columna**, no el
  código de la aplicación. Dos razones. La primera es práctica: veinte
  archivos de test e2e insertan pedidos directo por SQL con su snapshot
  armado a mano, y una columna obligatoria sin valor por defecto los rompe a
  los veinte de una. La segunda es mejor: así "todo pedido tiene código" es
  cierto **en la base**, no sólo en el único camino de código que hoy inserta
  pedidos — cualquier inserción futura, venga de donde venga, nace con código.
  `createOrder` no se toca; el `default` corre dentro de la misma transacción
  que inserta el pedido, y el DTO lo lee de vuelta como cualquier otra
  columna.
- Alfabeto: **`ABCDEFGHJKMNPQRSTUVWXYZ23456789`** — mayúsculas y dígitos, sin
  `I`, `L`, `O`, `0` ni `1`, que son los que se confunden al deletrear por
  teléfono o al leer de una pantalla con sol encima. 31⁴ ≈ 923.000
  combinaciones.
- **No** lleva restricción de unicidad: no tiene que ser único en el sistema,
  sólo distinto entre los pedidos que un repartidor lleva al mismo tiempo, y
  la validación siempre compara contra el código *de ese* pedido.
- Viaja en el DTO para todos los que ya pueden leer el pedido (su dueño, el
  repartidor asignado, admin y staff). No hace falta acotarlo más: el personal
  además puede cerrar la entrega sin código (ver abajo).

**`rating: { stars: number; comment: string | null; createdAt: string } | null`**
— la calificación del pedido, si tiene. Sin esto la app no puede saber si
ofrecer las estrellas o mostrar las que ya puso, y tendría que descubrirlo
mandando una calificación y comiéndose un 409.

**El endpoint de entrega del repartidor exige el código.**
`POST /rider/orders/:id/delivered` pasa a recibir `{ code: string }`.

- Se compara contra `orders.delivery_code` **sin distinguir mayúsculas** y
  recortando espacios: el repartidor va a escribirlo en un celular, con el
  autocorrector encima.
- Código ausente, con formato que no corresponde, o distinto ⇒ **400**, con un
  mensaje que diga que el código no coincide. No se distingue "faltante" de
  "incorrecto" en el código de estado.
- `assertRiderAssigned` sigue corriendo antes que nada, como hoy.
- **`POST /admin/orders/:id/delivered` no cambia: sigue sin pedir código.** Es
  la salida para cuando el cliente no está, no tiene el código a mano o se
  quedó sin batería; sin ella un pedido queda trabado para siempre, que es uno
  de los anti-objetivos de §4. El personal es gente de confianza del local y ya
  puede mover cualquier pedido a cualquier estado válido.

Nada de esto cambia la máquina de estados, ni `transition`, ni los eventos que
se emiten.

### 7.3. El canal en vivo del lado de la app

Dependencia: **`socket.io-client`** de la línea 4.x, instalada con
`npx @expo/agent-cli install socket.io-client`.

- **Un socket por pantalla de pedido**, no uno global. Esta rebanada tiene un
  solo lugar que escucha; un singleton con suscripciones compartidas es
  estructura para un problema que todavía no existe.
- Se conecta al mismo origen que la API (`API_BASE_URL` de
  `lib/api/client.ts`), con `auth: { token }` en el handshake.
- **El token.** Hoy vive en una variable de módulo de `lib/api/client.ts`, que
  sólo tiene `setAuthToken`. Se agrega un `getAuthToken()` al lado, en el mismo
  archivo: la sesión ya es la dueña de ese valor y no hay que duplicarla en el
  store.
- **No se conecta hasta que la sesión esté hidratada.** `SessionProvider` llena
  esa variable recién después de leer `expo-secure-store`, y `app/_layout.tsx`
  **no** frena el render esperando a `isHydrated` (sólo espera las fuentes).
  Sobre un arranque en frío —que es justo lo que pasa con el deep link de
  vuelta de Mercado Pago, `pizzeria://orders/<id>`, que cae en esta pantalla—
  el socket se conectaría con el token todavía en `null`, el servidor lo
  desconectaría, y junto con "tras unos intentos fallidos se deja de
  reconectar" el canal quedaría muerto para toda la sesión aunque el token
  llegue 200 ms después. Así que el hook espera a `isHydrated` y a que haya
  `user` antes de abrir el socket. Es la sesión la que manda, no el valor
  suelto: `getAuthToken()` se usa para armar el handshake, no para decidir
  cuándo conectarse.
- Al conectar: `emit('subscribe:order', { orderId })` y **mirar el ack**. Si
  vuelve `{ ok: false }`, no hay nada que escuchar en esa sala — se desiste en
  silencio y queda sólo la recarga periódica. No se reintenta en loop: un
  `ok: false` significa que el pedido no es de este cliente, y eso no cambia
  por insistir.
- `on('order:status', ...)` reemplaza el pedido en pantalla con el payload
  recibido, que ya es el `OrderDto` entero.
- **Volver a suscribirse en cada reconexión.** Socket.IO reconecta solo, pero
  las salas **no** sobreviven a una reconexión: el servidor ve un socket nuevo.
  Si no se vuelve a emitir `subscribe:order`, el socket queda conectado y mudo
   — exactamente la pantalla congelada que parece viva del §4.
- **Token vencido.** El servidor desconecta el socket en el handshake. No se
  insiste indefinidamente: tras unos intentos fallidos se deja de reconectar y
  queda la recarga periódica, que al recibir un 401 ya dispara la redirección
  al login que la rebanada 2 construyó (`useRedirectOnSignOut`).
- El socket se cierra al desmontar la pantalla y **cuando el pedido llega a un
  estado terminal**: ya no va a emitir nada más.

### 7.4. La recarga como red

Mientras la pantalla está abierta y el pedido está **vivo**, se vuelve a pedir
el pedido cada 20 segundos. Además:

- **Al volver la app al frente** (`AppState` pasa a `active`): un celular que
  estuvo dormido veinte minutos tiene un socket muerto y una pantalla vieja; es
  el caso más probable de todos, y una recarga en ese momento lo arregla antes
  de que el cliente alcance a leer lo viejo.
- **Al reconectar el socket**, por lo mismo: entre que se cortó y volvió pudo
  pasar cualquier cosa.

**"Vivo" acá significa de `pending_acceptance` en adelante, no "cualquier
estado que no sea terminal".** `pending_payment` queda afuera a propósito, y es
importante: ese estado ya tiene dueño, el bucle de verificación de pago con
espera creciente de `use-order.ts` (2s → 30s, cinco reintentos), que §7.1
declara resuelto. Dos lazos escribiendo el mismo estado es pedir una carrera.
Peor todavía con un pago rechazado: ese bucle corta solo a propósito, pero
`status` se queda en `pending_payment` hasta que lo mueva el cron de
expiración, así que una recarga que mirara sólo "no es terminal" seguiría
pegándole al servidor cada 20 segundos durante media hora, con un socket
abierto que no va a recibir nada. El canal en vivo arranca en el mismo punto y
por la misma razón.

En estados terminales no se recarga nada ni se mantiene el socket: no hay nada
más que vaya a cambiar.

**Cuando se caen las dos cosas.** Si el canal está caído y además la recarga
falla —sin señal, túnel cortado, backend abajo—, la pantalla queda mostrando
datos viejos con pasos y horas que dan sensación de verdad: exactamente la
pantalla congelada que parece viva del §4, y la red de seguridad no sirve de
nada si su propia caída es invisible. Así que, después de un rato sin poder
actualizar, aparece una línea discreta al pie que lo diga y muestre la hora del
último dato bueno. No es un error a los gritos —el pedido sigue en curso y
probablemente todo esté bien— pero el cliente tiene que poder darse cuenta de
que lo que está leyendo quedó viejo. *(Decisión de quien escribe este diseño:
el dueño no pidió este elemento, pero sin él la red de §6 no cumple lo que §4
exige — ver §8.)*

### 7.5. El tiempo estimado

El rango sale de `etaMinMinutes`/`etaMaxMinutes` (fijados por zona al crear el
pedido) contados **desde la hora de la confirmación**, que es la entrada
`accepted` de `statusHistory`.

- Antes de que el local confirme (`pending_acceptance`): **ninguna hora**. La
  pantalla dice que está esperando que el local lo acepte, como hoy.
- Con el pedido confirmado: `llega entre HH:MM y HH:MM`, en hora local del
  dispositivo, calculado una vez y estable — no es un contador que baja.
- Si la hora de arriba del rango ya pasó y el pedido todavía no se entregó, el
  texto cambia a que se está demorando. Seguir mostrando "llega entre 20:05 y
  20:15" a las 20:40 es burlarse del cliente. *(Decisión de quien escribe este
  diseño, no del dueño — ver §8.)*
- En los estados donde ya no corresponde —entregado, rechazado, cancelado,
  vencido, pago rechazado— no se muestra, como ya hace la pantalla hoy.
- Si no hay entrada `accepted` en el historial, no hay hora: no se inventa un
  ancla alternativo.

### 7.6. Los tres pasos

| Paso | Se prende cuando el historial contiene | Hora que muestra |
|---|---|---|
| confirmado | `accepted`, `ready`, `on_the_way` o `delivered` | la de `accepted` |
| en camino | `on_the_way` o `delivered` | la de `on_the_way` |
| entregado | `delivered` | la de `delivered` |

La regla es: **un paso se prende si su propio estado está en el historial o si
hay uno posterior.** Un paso prendido sin su propia entrada en el historial se
muestra sin hora, no con la hora de otro.

Hoy esa segunda mitad de la regla no se puede dar: `ORDER_STATUS_TRANSITIONS`
es estrictamente lineal (`pending_acceptance → accepted → ready → on_the_way →
delivered`, sin atajos), `transition()` es el único código que escribe
`orders.status`, y siempre deja su fila de historial — así que todo pedido
entregado tiene las tres entradas con su hora. La regla se escribe igual, en dos
palabras de lógica, porque lo que define quién se prende es **el estado
alcanzado**, no la presencia de una fila: si algún día se agrega un atajo a la
máquina de estados, o se arregla a mano un pedido en la base, el cliente no
pasa a ver un paso apagado entre dos prendidos. Lo que **no** se hace es
escribir un test de ese caso como criterio de terminado: sería probar algo que
el backend hoy rechaza.

`ready` **no tiene paso propio y no se le muestra al cliente.** El dueño
confirmó que el repartidor sale apenas la pizza está lista, así que "listo" y
"en camino" ocurren casi juntos; y un paso "listo" que se queda quieto es
justo la llamada telefónica que esta rebanada quiere evitar (§4).

En los tres estados terminales de fracaso no se dibujan los pasos: el texto que
ya existe —rechazado, cancelado, vencido— dice todo lo que hay que decir.

**El titular de arriba sale del paso prendido, no del estado interno.** Esto
obliga a tocar el `STATUS_TEXT` que la pantalla ya tiene, que hoy para `ready`
dice literalmente *"Tu pedido está listo."*: dejarlo tal cual pondría al
cliente leyendo "tu pedido está listo" con el paso "en camino" todavía apagado,
que es el mismo paso quieto de §4 mudado al titular. Los tres estados que el
cliente ve comparten el titular de su paso:

| Estado interno | Titular |
|---|---|
| `pending_acceptance` | Esperando que el local lo acepte. |
| `accepted` y `ready` | El local está preparando tu pedido. |
| `on_the_way` | Tu pedido está en camino. |
| `delivered` | Pedido entregado. |

Los textos de `rejected`, `cancelled` y `expired` no se tocan. Durante `ready`
el cliente lee "preparando" cuando la pizza ya está hecha: eso es consecuencia
directa de la decisión del dueño de no mostrarle la cocina, y dura lo que tarda
el repartidor en agarrarla — que según él es nada.

### 7.7. Pantallas

**`app/(customer)/order/[id].tsx` — crece.** De arriba hacia abajo:

```
┌────────────────────────────────┐
│ ←                              │
│  Pedido #24839                 │
│                                │
│  En camino                     │
│  Llega entre 20:05 y 20:15     │
│                                │
│  ● Confirmado          19:45   │
│  ● En camino           20:03   │
│  ○ Entregado                   │
│                                │
│  ┌──────────────────────────┐  │
│  │  tu código de entrega    │  │
│  │         K 7 M 4          │  │
│  │  decíselo al repartidor  │  │
│  └──────────────────────────┘  │
│                                │
│  Total           $4.754        │
│  Av. Libertador 1234           │
└────────────────────────────────┘
```

- El **código** aparece desde que el pedido deja de estar esperando el pago
  (`pending_acceptance` en adelante) y hasta que se entrega. No se muestra
  mientras se verifica el pago —el pedido todavía puede morir ahí— ni en los
  estados terminales.
- La **calificación** aparece debajo de todo cuando el pedido está entregado y
  `rating` es `null`: cinco estrellas y un campo de comentario opcional. Una
  vez calificado, en su lugar quedan las estrellas que puso. Un 409 (alguien
  calificó desde otro dispositivo) se trata como éxito: el pedido está
  calificado, que es lo que el cliente quería.
- Todo lo que la rebanada 2 ya dibuja en esta pantalla sigue donde está.

**`app/(customer)/index.tsx` — franja del pedido en curso.** Arriba de todo,
sólo si hay un pedido en curso: `tu pedido #24839 va en camino — llega entre
20:05 y 20:15`, que lleva a la pantalla del pedido de un toque. Sin esto, el
seguimiento sólo funciona mientras el cliente no suelte el teléfono.

El pedido en curso es el más nuevo de `GET /orders/mine` cuyo estado está entre
`pending_acceptance` y `on_the_way`. **No es "cualquiera que no sea
terminal":** eso incluiría `pending_payment`, y con él al cliente que abandonó
el checkout de Mercado Pago y, peor, al que tuvo la tarjeta rechazada —cuyo
pedido se queda en `pending_payment` hasta media hora, hasta que lo mueva el
cron—, que verían una franja anunciando un pedido en curso que no existe. Es
exactamente lo que §4 llama prometer algo que no se va a cumplir, y encima en
la primera pantalla que abre la app.

El texto de la franja sale del mismo titular del paso prendido (§7.6), no es
siempre "va en camino"; la hora sólo aparece si hay rango que mostrar.

**Cuándo se pide, y el 401.** Hoy el inicio no toca ningún endpoint con sesión
—catálogo, zonas, promociones y estado del local son todos públicos— y esta
sería su primera llamada autenticada. Importa porque `apiFetch` dispara el
`signOut` global ante **cualquier** 401: pedir `GET /orders/mine` sin sesión
cerraría la sesión con sólo abrir la app. Así que la franja se pide únicamente
con `user != null` y con la sesión ya hidratada. Si aun así vuelve un 401, el
token venció de verdad y que la sesión se cierre es la conducta correcta — no
se le pone una excepción al gancho global de la rebanada 2.

**`app/(customer)/orders/index.tsx` — mis pedidos.** Nueva pantalla, a la que
se llega desde un enlace en el inicio. Lista de `GET /orders/mine`: fecha,
número, total y estado de cada uno, y de ahí se entra al detalle de cualquiera.
Los entregados sin calificar se marcan como tales, para que el cliente pueda
calificar uno viejo. Sin pedidos, un texto que invite a ver el menú.

> Ojo con la ruta: ya existe `app/(customer)/orders/[id].tsx`, que **no dibuja
> pantalla** — sólo redirige el deep link de vuelta de Mercado Pago
> (`pizzeria://orders/<id>`) hacia `/(customer)/order/<id>`. Agregar
> `orders/index.tsx` al lado no lo afecta, pero no hay que confundir las dos
> rutas ni unificarlas.

### 7.8. Dónde vive cada cosa

| Qué | Dónde |
|---|---|
| Conexión y suscripción al canal | `mobile-app/lib/realtime/order-socket.ts` |
| Pedido en vivo (canal + recarga + estado) | `mobile-app/hooks/use-order.ts`, creciendo |
| Pedido activo para la franja del inicio | `mobile-app/hooks/use-active-order.ts` |
| Lista de pedidos | `mobile-app/hooks/use-my-orders.ts` |
| Pasos y tiempo estimado (lógica pura) | `mobile-app/lib/orders/timeline.ts` |
| Los tres pasos (visual) | `mobile-app/components/order/status-timeline.tsx` |
| El código | `mobile-app/components/order/delivery-code.tsx` |
| Las estrellas | `mobile-app/components/order/rating-form.tsx` |
| Franja del inicio | `mobile-app/components/order/active-order-banner.tsx` |

El cálculo de pasos y horas va en un módulo **sin React**: es la parte con
reglas de verdad (la tabla de §7.6, el ancla del rango, el caso del historial
incompleto) y así se testea sin montar nada.

---

## 8. Qué queda a criterio de quien construya

- El intervalo exacto de la recarga (20 segundos es el punto de partida), la
  política de reintentos del socket y cuántos intentos fallidos son
  "suficientes" antes de desistir.
- Cuánto es "un rato sin poder actualizar" antes de que aparezca la línea de
  datos viejos (§7.4), y cómo se redacta esa línea. Lo único que no queda a
  criterio es que exista.
- Cómo se ven los pasos: el grosor de la línea, si los puntos son círculos
  llenos o tildes, la animación —si la hay— cuando uno se prende.
- El texto exacto de la demora cuando el rango ya pasó. Es una decisión de
  quien escribe este diseño, no del dueño: si a él no le gusta, es un cambio
  de una línea.
- El largo máximo del comentario de la calificación y si se muestra un contador.
- Si la franja del inicio se puede cerrar con el dedo. El default es que no:
  es un atajo, no un aviso.
- Cómo se agrupa la lista de "mis pedidos" (por día, o corrida).

---

## 9. Qué cuenta como terminado

1. **Backend:** `statusHistory`, `deliveryCode` y `rating` viajan en el
   `OrderDto`; la columna existe con su migración y su relleno de pedidos
   viejos; el código se genera al crear el pedido con el alfabeto de §7.2; y
   `POST /rider/orders/:id/delivered` rechaza con 400 un código ausente, mal
   formado o distinto, y acepta el correcto sin distinguir mayúsculas.
   `POST /admin/orders/:id/delivered` sigue andando sin código.
2. **La pantalla del pedido se mueve sola** al recibir `order:status`, sin
   recargar y sin tocar nada.
3. **Se vuelve a suscribir después de una reconexión**, con un test que lo
   pruebe: es el modo de falla más probable y el más silencioso.
4. **La recarga de red corre** cada 20 segundos mientras el pedido está vivo, y
   al volver la app al frente; **no** corre en estados terminales ni en
   `pending_payment`, donde manda el bucle de verificación de pago que ya
   existe.
5. **Cuando no se puede actualizar** aparece la línea con la hora del último
   dato bueno, y desaparece en cuanto una actualización vuelve a entrar.
6. **Los tres pasos siguen la tabla de §7.6**, y `ready` no aparece como paso
   ni en el titular.
7. **El tiempo estimado** no aparece antes de la confirmación, aparece como dos
   horas después, y cambia a demora cuando el rango ya pasó.
8. **El código se ve** desde `pending_acceptance` hasta la entrega, y no antes
   ni después.
9. **Se puede calificar** un pedido entregado, una sola vez, y un 409 no le
   muestra un error al cliente.
10. **La franja del inicio** aparece con un pedido entre `pending_acceptance` y
    `on_the_way`, lleva a su pantalla, y **no** aparece con un pedido en
    `pending_payment` —ni con uno cuyo pago fue rechazado— ni sin sesión. Un
    arranque sin sesión no dispara ninguna llamada autenticada desde el inicio.
11. **"Mis pedidos"** lista los pedidos, entra al detalle de cualquiera, y
    permite calificar uno entregado sin calificar.
12. `npx jest --runInBand` verde en `mobile-app` (las 30 suites que ya hay más
    las nuevas), `npm test` verde en `backend`,
    `npx @expo/agent-cli typecheck` sin errores, y `lint` sin errores nuevos
    sobre los 10 problemas preexistentes.

**Lo que no se va a poder verificar en esta rebanada**, y queda anotado como
pendiente para cuando el dueño pueda probar en su celular: que el canal en vivo
atraviesa el túnel de Expo en un dispositivo real, que la reconexión funciona
después de que el celular se duerme de verdad, y cómo se ve todo esto en una
pantalla física. Los tests cubren la lógica; no cubren el túnel.

---

## 10. Lo que esta rebanada deja pendiente, a propósito

- **La app del repartidor**, con su GPS, su chat con el cliente y la pantalla
  donde escribe el código. El endpoint que va a llamar queda construido y
  validado; falta todo lo demás.
- **Notificaciones push**, que necesitan un development build. El backend ya
  las tiene escritas con sus textos; falta registrar el token del dispositivo
  desde la app.
- **Login con Google**, pendiente desde la rebanada 2 por razones propias.
- **Paginar el historial.** `GET /orders/mine` devuelve todos los pedidos del
  cliente, con sus ítems reconstruidos, en un solo viaje. Para un cliente con
  cuatrocientos pedidos eso va a pesar; para el volumen de hoy, no. Cuando
  moleste, el endpoint de historial del dashboard ya tiene el patrón de
  paginación resuelto y se copia de ahí.
- **Verificar el pago de punta a punta con Mercado Pago**: que un pago aprobado
  mueva el pedido a la cocina y que el deep link de vuelta funcione. Sigue sin
  verificarse por falta de un dispositivo en la misma red.
