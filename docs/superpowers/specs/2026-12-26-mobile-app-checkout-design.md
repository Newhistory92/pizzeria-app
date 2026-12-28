# App móvil del cliente — Rebanada 2: identidad y checkout — Diseño

**Alcance:** segunda de tres rebanadas verticales de la app móvil del cliente
(Expo + React Native). Cubre los pasos 9 al 11 del flujo del cliente del spec
padre —identificarse con Google, confirmar dirección, elegir pago y
confirmar—, más una pantalla mínima de "pedido recibido" para que el flujo no
termine en el aire. No incluye seguimiento por estados, ETA en vivo,
notificaciones ni calificación.

**Spec padre:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`
**Rebanada 1:** `docs/superpowers/specs/2026-12-26-mobile-app-vitrina-design.md`
— construida y revisada, con su pull request todavía **abierto** (ver §5);
esta rebanada se apoya en su sistema visual, su cliente de API, su carrito y
su motor de precio estimado, y no los reabre.

---

## 1. Intención y por qué

La rebanada 1 produjo la mitad de arriba del embudo: un cliente puede abrir la
app, ver si el local está abierto, explorar el menú, armar una pizza y dejarla
en el carrito. Pero el carrito no va a ningún lado. Todo lo construido hasta
hoy —backend completo, dashboard administrativo, vitrina— sigue sin producir
un peso, porque nadie puede pedir.

Ésta es la rebanada que convierte un carrito en plata. Al terminarla, un
cliente real puede identificarse, decir a dónde quiere que le llegue, elegir
cómo paga y confirmar; y el pedido aparece en la cocina del dashboard que ya
existe. El objetivo de fondo del proyecto —vender directo, sin la comisión de
PedidosYa/Rappi— empieza a cumplirse recién acá.

Se construye ahora, y no después del seguimiento, porque el seguimiento sin
pedidos no tiene qué seguir. Y se construye **sin ninguna de las tres
credenciales pendientes** (client ID de Google para móvil, clave de Maps,
credenciales productivas de Mercado Pago), porque conseguirlas depende de
trámites que no bloquean el código: lo que se puede construir y probar sin
ellas es casi todo, y lo que no, está acotado y listado en §9.

## 2. Objetivos

1. El cliente se identifica con Google **al final del carrito** (paso 9), no
   antes, y el carrito que armó sin estar logueado sigue intacto después.
2. El cliente marca **dónde** quiere la entrega con un punto real sobre un
   mapa, aunque todavía no haya clave de Maps, y guarda esa dirección con una
   referencia para el repartidor.
3. Antes de confirmar, el precio que ve es una **cotización firmada por el
   servidor**, no el estimado del cliente: lo que confirma es lo que se cobra.
4. Puede aplicar un **cupón** y canjear un **premio por sellos**, y si el
   cupón no entra, la app le dice por qué en castellano.
5. Puede pagar **en efectivo** (diciendo con cuánto paga, para el vuelto) o
   **con Mercado Pago** por Checkout Pro.
6. Al volver de pagar, cae en una pantalla que le dice **número de pedido,
   estado y total** — nunca en el vacío, y nunca con un "pagado" que el
   servidor no confirmó.
7. Todo lo anterior se construye sin ninguna credencial nueva, y se prueba de
   punta a punta en Expo Go sobre un teléfono real —salvo el login de Google y
   el camino de Mercado Pago, que quedan construidos y sin verificar hasta que
   lleguen sus credenciales (§7.14). Qué cuenta como terminado está en §9.

## 3. No-objetivos (son la rebanada 3, no se construyen acá)

- **Seguimiento vivo por estados y ETA en vivo** (paso 12). La pantalla de
  "pedido recibido" de esta rebanada muestra el estado una vez, no una línea
  de tiempo que se mueve sola.
- **Tiempo real** (WebSocket de `realtime`), aunque el backend ya lo expone.
- **Notificaciones push** y todo lo que necesite tokens de Expo/APNs/FCM.
- **Calificación del pedido** (paso 13). `POST /orders/:id/rating` ya existe;
  se usa en la rebanada 3.
- **Historial de pedidos.** `GET /orders/mine` existe, pero esta rebanada sólo
  muestra el pedido recién creado.
- **Mapa nativo con autocompletado de Google.** Llega cuando llegue la clave,
  reemplazando un solo componente (§7.5).
- **Cancelar o reembolsar un pedido** desde la app. El reembolso es del
  dashboard y es admin-only.
- **Publicación en tiendas, builds con EAS, cuentas de Apple/Google Play.**

## 4. Anti-objetivos (esto estaría fallado aunque funcione)

- **Que el precio cambie en silencio entre lo que el cliente vio y lo que se
  le cobra.** Si el servidor devuelve un total distinto al estimado, la app lo
  muestra y lo explica antes de cobrar, nunca después.
- **Que un pago quede en limbo.** Nunca decir "pagado" por confiar en que el
  redirect volvió bien: el estado sale del servidor, que lo consultó contra
  Mercado Pago.
- **Cobrar dos veces o crear dos pedidos** porque el cliente tocó dos veces o
  la red se cortó y reintentó.
- **Perder el carrito al loguearse.** El cliente invirtió tiempo armándolo;
  si el login lo vacía, el login se vuelve el peaje que el spec padre
  justamente quiso evitar.
- **Pedir login antes del paso 9.**
- **Un cupón rechazado sin motivo.** "No se pudo aplicar" es inútil: el
  backend devuelve la razón exacta y la app la traduce.
- **Una dirección que el repartidor no pueda encontrar.** El punto en el mapa
  y la referencia escrita son para él, no para el sistema.

## 5. Restricciones

- **Stack cerrado por las rebanadas anteriores:** Expo + React Native +
  TypeScript + `expo-router`, el sistema visual de la rebanada 1 (paleta
  terracota/crema/oliva, Cormorant + Manrope), su cliente de API y su carrito
  persistido.
- **Sin credenciales:** no hay client ID de Google para móvil, no hay clave de
  Google Maps, y no hay credenciales de Mercado Pago de ningún tipo — ni
  productivas ni de prueba: el `MP_ACCESS_TOKEN` del `.env` de desarrollo es un
  placeholder inventado, no un token de sandbox. `PUBLIC_BASE_URL` sigue
  apuntando a `localhost`, así que tampoco hay dominio público que Mercado Pago
  pueda llamar. Qué significa eso exactamente para el camino de pago está en
  §7.14.
- **Plata en centavos enteros**, nunca float. El servidor manda el precio; el
  cliente nunca envía un total.
- **El backend no cambia de comportamiento.** Todos los endpoints que esta
  rebanada consume ya existen y están probados —§7.1 los lista con su contrato
  exacto. Se le agregan sólo dos cosas, ninguna de las cuales corre en
  producción: el script de desarrollo de §7.9 (línea de comandos, sin ninguna
  ruta HTTP nueva) y datos de prueba en la semilla de desarrollo (§9).
- **Zona horaria y día comercial** los resuelve el backend; la app no calcula
  fechas de negocio.
- **Esta rebanada arranca del estado de la rebanada 1, no de `main`.** Al
  escribir esto, `main` todavía no tiene la carpeta `mobile-app/`: la app vive
  sólo en la rama de la rebanada 1, cuyo pull request sigue abierto. Quien
  ejecute tiene que partir de una base que contenga esa rama —lo normal es
  mergear ese PR primero.
- **Tres dependencias nuevas**, verificadas como ausentes hoy en
  `mobile-app/package.json`: `react-native-webview` (el mapa de OSM),
  `expo-web-browser` (abrir Checkout Pro) y `expo-secure-store` (guardar el
  token). `expo-location` y `expo-linking` ya están desde la rebanada 1.

## 6. Enfoques considerados

Esto se decidió en conversación con el dueño antes de escribir el documento.

### Cómo marca el cliente el punto de entrega, sin clave de Maps

Crear una dirección (`POST /addresses`) exige `lat`/`lng` obligatorios, y el
backend resuelve la zona desde esas coordenadas con PostGIS y rechaza lo que
cae fuera del área de reparto. O sea: las coordenadas deciden la zona y por lo
tanto el costo de envío. No son decorativas.

| Enfoque | A favor | En contra |
|---|---|---|
| **A.** Sólo "entregar donde estoy ahora": el GPS fija el punto | Lo más simple, cero piezas nuevas, el GPS ya está integrado | No se puede pedir para una dirección donde no estás parado — pedir desde el trabajo para que llegue a casa, que es buena parte de los pedidos reales |
| **B.** Mapa con tiles de OpenStreetMap en un WebView, con pin arrastrable *(elegido)* | Mapa real sin ninguna clave, igual en Android y iOS; guarda la coordenada verdadera; cuando llegue la clave se reemplaza un solo componente sin tocar esquema ni flujo | Un WebView es más pesado y menos fino al gesto que un mapa nativo, y es trabajo que después se reemplaza |
| **C.** Mapa nativo sin clave | En iOS, Apple Maps no pide clave | En Android exige la clave de Google, que es justo la mayoría del mercado acá — nos dejaría sin mapa donde más se usa |
| **D.** Elegir la zona a mano y usar el centro de la zona como coordenada | Sin mapa y sin clave; el envío sale bien porque la zona la elige el cliente | Guarda una coordenada deliberadamente aproximada en la columna que significa "el punto de entrega": el repartidor no puede navegar a la casa, y después no hay cómo distinguir un pin real de un relleno |

**Elegido: B.** Es el único que conserva la capacidad real del producto —pedir
para una dirección donde no estás— sin ninguna credencial, anda en los dos
sistemas, y lo que se tira después es un componente de una pantalla, no el
flujo.

### Alcance de cupones y sellos

El dueño eligió **incluirlos**. El backend ya los soporta de punta a punta
para el cliente (`GET /loyalty/me`, y `couponCode`/`loyaltyRewardId` en
cotización y creación), así que no agregan trabajo de backend; agregan
pantalla y reglas al checkout. Dejarlos afuera habría significado un checkout
que no puede usar los cupones que el dashboard de Marketing ya permite crear.

### Dónde se verifica esta rebanada

Tres piezas centrales de esta rebanada no corren en el navegador: el guardado
seguro del token (`expo-secure-store` no tiene implementación en web), el mapa
(`react-native-webview` no soporta `react-native-web`) y la vuelta de Checkout
Pro (el backend arma el retorno como `pizzeria://orders/<id>`, que un navegador
no abre). La rebanada 1 se verificó sobre el render web porque no había forma
de loguearse en un teléfono; el camino de desarrollo de §7.9 elimina ese
impedimento.

| Enfoque | A favor | En contra |
|---|---|---|
| **Expo Go en un teléfono real** *(elegido por el dueño)* | Único entorno donde las tres piezas funcionan de verdad; no hay que instalar nada, se escanea un QR | El teléfono tiene que estar en la misma red que la máquina de desarrollo |
| **Emulador de Android** | También soporta las tres piezas | Exige instalar y configurar Android Studio: una tarea de entorno entera antes de empezar |
| **El navegador, como la rebanada 1** | Lo más barato, y ya está andando | Obliga a inventar tres reemplazos sólo para poder probar —otro almacenamiento para el JWT (que contradice de frente §7.10), mapa por iframe, retorno por http— y aun así el mapa y el pago quedarían sin probar en serio |

> **Corrección (hallazgo de documentación de la revisión final, Task 16):**
> la fila de Expo Go de arriba es imprecisa para la tercera pieza. Verificado
> contra la documentación oficial de Expo (`docs.expo.dev/guides/linking`,
> `docs.expo.dev/linking/into-your-app`): Expo Go usa su propio esquema
> `exp://` para los enlaces entrantes, no el esquema propio de la app
> (`pizzeria://...`, declarado en `app.json`) — ese esquema sólo lo capta un
> *development build* (`npx expo run:android`/`run:ios`, o un build con EAS).
> El guardado seguro del token y el mapa SÍ funcionan de verdad en Expo Go;
> la vuelta de Checkout Pro por deep link NO. Esto no afectó el cierre de
> esta rebanada (§9.1: el 502 sin credenciales corta antes de llegar a abrir
> ningún link), pero hace falta un development build, no Expo Go, para
> probar ese tramo de punta a punta el día que haya credenciales reales.



### Dónde cae el cliente después de pagar

El seguimiento es la rebanada 3, pero el flujo no puede terminar en el aire
justo después de cobrar. **Decisión mía, aceptada por el dueño:** esta
rebanada incluye una pantalla mínima de "pedido recibido" —número, estado
crudo, total, y el aviso de "verificando pago" cuando corresponde—, sin línea
de tiempo ni ETA en vivo. La rebanada 3 crece sobre esa misma pantalla.

## 7. Decisiones de implementación

### 7.1. Lo que el backend ya expone (contratos exactos)

Verificado contra el código, no contra documentación. Esta rebanada no agrega
ningún endpoint.

**Identidad**

- `POST /auth/google` — body `{ idToken }`. Verifica el token contra Google
  usando `GOOGLE_CLIENT_IDS` como audiencia y devuelve el JWT de la app.
  **Ya sirve para clientes:** si el email no está en la lista blanca de
  personal, el rol cae a `customer` por default. El JWT de un cliente dura
  **30 días** (el del personal, 12 horas).
- `GET /auth/me` — devuelve el usuario del token. Es el que hace observable
  una revocación: empieza a fallar con el mismo JWT que antes andaba.

**Direcciones**

- `POST /addresses` — body `{ label, lat, lng, formattedAddress, referenceNote? }`.
  El backend resuelve la zona desde `lat`/`lng` con PostGIS y **rechaza con
  400 "La dirección está fuera del área de reparto"** si el punto no cae en
  ninguna. `deliveryZoneId` lo pone el servidor, nunca el cliente. `userId`
  sale del token.
- `GET /addresses` — las direcciones del usuario autenticado.

**Cotización y pedido**

- `POST /orders/quote` — body `{ addressId, items, comboIds?, couponCode?, loyaltyRewardId?, quotedDeliveryFeeCents? }`.
  Devuelve `OrderQuoteDto`:
  `{ subtotalCents, deliveryFeeCents, discounts[], discountTotalCents, totalCents, couponRejectionReason, quoteToken, quoteExpiresAt }`.
  `discounts` es `{ origin, labelSnapshot, amountCents }[]`.
  `couponRejectionReason` es uno de `not_found | inactive | not_yet_valid |
  expired | min_order_not_met | usage_limit_total_reached |
  usage_limit_per_user_reached | no_discount`, o `null`.
- `POST /orders` — body `{ idempotencyKey, addressId, paymentMethod, cashChangeForCents?, quotedDeliveryFeeCents?, items, comboIds?, couponCode?, loyaltyRewardId?, quoteToken? }`.
  Devuelve `OrderDto`:
  `{ id, orderNumber, status, paymentMethod, paymentStatus, subtotalCents, deliveryFeeCents, discountTotalCents, totalCents, etaMinMinutes, etaMaxMinutes, address, items, discounts, createdAt, checkoutUrl? }`.
  `checkoutUrl` viene **sólo** con Mercado Pago.
  Cualquier campo que no esté en esa lista —un `totalCents` mandado por el
  cliente, por ejemplo— se ignora por completo.
- `GET /orders/:id` — el pedido, con control de pertenencia.
- `POST /orders/:id/payment/sync` — **la pieza clave de esta rebanada.**
  Autenticado y con control de pertenencia; consulta el estado del pago
  **directo contra la API de Mercado Pago** y devuelve el `OrderDto`
  actualizado. Es el camino de consulta; el webhook es el de empuje. Por eso
  la confirmación de pago se puede probar sin dominio público (§9).

**Fidelidad**

- `GET /loyalty/me` — devuelve
  `{ stamps, rewards: [{ id, name, description, stampsRequired, affordable }] }`
  del usuario autenticado. `affordable` ya viene calculado: la app no cuenta
  sellos por su cuenta.

**Estados**

`OrderStatus`: `pending_payment | pending_acceptance | accepted | ready |
on_the_way | delivered | rejected | cancelled | expired`.
`PaymentMethod`: `mercadopago | cash`.
Un pedido en efectivo nace en `pending_acceptance` (la cocina lo ve); uno de
Mercado Pago nace en `pending_payment` y **no llega a la cocina** hasta que el
pago esté confirmado. Un `pending_payment` expira solo a los 30 minutos.

### 7.2. El carrito ya tiene la forma del pedido

La rebanada 1 diseñó `CartItem`/`CartHalf` como alias de `EstimateItem`/
`EstimateHalf` del motor de precio, y verifiqué campo por campo contra el
backend: `EstimateItem` es `{ sizeId, crustId, quantity, halves }`, idéntico a
`PriceItemInput`, y `EstimateHalf` es
`{ productId, removedIngredientIds, addedOptionIds }`, idéntico a lo que el
controller parsea. **No hay traducción**: los `items` del body son los ítems
del carrito tal cual, y `comboIds` son los del carrito. Si alguna tarea
se encuentra escribiendo un adaptador entre el carrito y el pedido, eso es la
señal de que algo se desvió, no de que falte código.

El carrito tampoco guarda precios ni nombres: sólo ids y composición. Eso es
deliberado y se mantiene.

### 7.3. La cotización firmada es la que manda

El motor de precio del cliente (rebanada 1) sigue siendo **sólo visual** y se
usa hasta el carrito. Desde que empieza el checkout, el número que se muestra
sale de `POST /orders/quote`.

Reglas, verificadas contra `orders.service.ts`:

- El `quoteToken` está firmado y lleva una **huella del carrito** y un `jti`
  de un solo uso (respaldado por un índice único parcial en la base).
- Al crear el pedido, el token **se honra sólo si** la firma es válida y no
  venció, es del mismo usuario, la huella matchea el carrito real del request,
  y lo cotizado era **estrictamente mejor** que lo que da el cálculo fresco.
  En cualquier otro caso —sin token, vencido, de otro carrito, o fresco mejor
  o igual— se aplica el fresco. **Un token inválido nunca rompe la creación
  del pedido**, nunca tira error.
- La semántica del honrado es "nunca peor que lo cotizado".

Qué significa para la app:

- Se cotiza al entrar al paso de confirmación, y **se vuelve a cotizar** cada
  vez que cambia algo que entra en la huella (dirección, cupón, premio).
- El total que se muestra en la pantalla de confirmación es el de la
  cotización, con su desglose (`discounts` con su `labelSnapshot`).
- Se manda el `quoteToken` al crear. Si venció mientras el cliente dudaba, no
  hay error: el servidor recalcula. Pero como eso puede dar un número distinto
  al que vio, la app **vuelve a cotizar antes de confirmar si la cotización
  está por vencer** (umbral a criterio de quien construya, §8) en vez de
  mandar una vencida a ciegas.
- Después de crear, el `OrderDto` trae los totales reales. Son los
  definitivos: si difieren de lo cotizado, se muestran esos.

### 7.4. Idempotencia: un intento, un pedido

`POST /orders` exige `idempotencyKey`, y la columna tiene un `UNIQUE`: una
segunda llamada con la misma clave **devuelve el pedido original con 201**, sin
crear nada nuevo. La app genera **una sola clave por intento de checkout** y la
reusa en todo reintento de ese mismo intento (red cortada, timeout, doble
toque).

Esto es lo que impide el anti-objetivo "cobrar dos veces": sin esto, un
timeout que en realidad creó el pedido más un reintento del cliente son dos
pedidos y dos cobros.

**Qué termina un intento (decisión mía, y es importante).** La clave está atada
a *qué pedido es*: el contenido del carrito, la dirección, el cupón, el premio
y **el método de pago**. Cambiar cualquiera de esos descarta la clave y empieza
un intento nuevo, aunque el cliente no se haya movido de la pantalla.

Incluir el método de pago no es un detalle: el cupón, el premio y el método se
eligen todos en la misma pantalla de confirmación. Si la clave sobreviviera a
un cambio de método, un cliente que confirma en efectivo, vuelve y cambia a
Mercado Pago recibiría —por la semántica de idempotencia de arriba— el pedido
en efectivo ya creado, con 201 y sin `checkoutUrl`: se quedaría mirando una
pantalla de pago que nunca llega, con un pedido en efectivo que él cree que
pagó con tarjeta. La clave tiene que morir con el cambio.

**Cuándo se vacía el carrito (decisión mía).** Al crear el pedido, el carrito
se vacía, pero su contenido queda guardado aparte como el "último pedido". Si
ese pedido termina en `expired`, `rejected` o `cancelled`, la pantalla ofrece
devolverlo al carrito con un toque. Así no pasa ninguna de las dos cosas malas:
ni el cliente que ya pagó vuelve a encontrarse el pedido entero cargado y listo
para pedirlo de nuevo por error, ni el cliente cuyo pago de Mercado Pago
expiró a los 30 minutos pierde todo lo que había armado.

### 7.5. Dirección: mapa de OpenStreetMap en un WebView

La pantalla de dirección tiene tres partes: el mapa con el pin, el texto de la
dirección, y la referencia.

- **El mapa** es un WebView con Leaflet y tiles de OpenStreetMap. Sin clave,
  sin cuenta, sin facturación. El pin arranca en la ubicación del dispositivo
  si el cliente ya dio permiso en la rebanada 1 (o si lo da ahora con el mismo
  botón de "usar mi ubicación" que ya existe). El cliente lo arrastra hasta su
  casa. La coordenada del pin es la que se guarda.
  **Sin ubicación, el pin arranca en una coordenada fija del centro de San Juan
  capital, escrita en la app (decisión mía).** No hay de dónde sacarla: las
  zonas públicas no exponen el polígono —la rebanada 1 lo sacó a propósito—,
  `GET /zones/resolve` va en la dirección inversa, y la configuración del local
  no guarda su posición. Agregar un campo al backend para esto sería cambiar el
  backend por un valor de arranque; una constante documentada alcanza, y se va
  cuando llegue el mapa nativo.
  Un aviso para después, que no cambia el plan: la política de uso de los tiles
  de OpenStreetMap contempla desarrollo, no una app en producción. Mientras el
  reemplazo por el mapa nativo llegue junto con la clave de Maps no hay
  problema; si esa clave se demora y la app llega a usuarios reales antes, hay
  que cambiar de proveedor de tiles.
- **El texto de la dirección** (`formattedAddress`) lo escribe el cliente. Sin
  clave de Maps no hay geocodificación inversa: el mapa da el punto, la
  persona da el nombre. No se inventa un texto a partir de la coordenada.
- **La referencia** (`referenceNote`) es opcional y es para el repartidor:
  "portón verde", "timbre 3B", "entre Mendoza y Salta".
- **El label** identifica la dirección para reusarla ("Casa", "Trabajo").
- Si el punto cae fuera de todas las zonas, el backend rechaza con 400 y la
  app lo dice en esos términos —"esa dirección queda fuera de nuestra zona de
  reparto"—, no con un error genérico.
- Si el cliente ya tiene direcciones guardadas (`GET /addresses`), se listan
  para elegir una sin volver a marcarla.

**Qué cambia cuando llegue la clave de Maps:** se reemplaza el WebView por el
mapa nativo y se agrega el autocompletado de Places. El esquema no cambia
(`lat`/`lng`/`formattedAddress` ya son lo que el backend guarda), el flujo no
cambia, y las direcciones ya guardadas siguen sirviendo.

### 7.6. Cupones y sellos

- **Cupón:** un campo de texto, opcional, en la pantalla de confirmación. Al
  aplicarlo se vuelve a cotizar con `couponCode`. Si la cotización vuelve con
  `couponRejectionReason`, la app muestra el motivo traducido —cada una de las
  ocho razones tiene su texto, no un "no se pudo aplicar" genérico— y el total
  sin el cupón. El texto exacto de cada motivo queda a criterio de quien
  construya (§8), pero los ocho casos tienen que estar cubiertos.
- **Sellos:** se consulta `GET /loyalty/me`. Si el cliente tiene premios con
  `affordable: true`, se ofrecen; se elige a lo sumo uno y se vuelve a cotizar
  con `loyaltyRewardId`. Los premios no alcanzables se muestran apagados con
  cuántos sellos faltan, porque ver el próximo premio es justamente lo que
  hace que el programa funcione.
- **No se recalcula nada del lado del cliente.** El desempate entre promoción
  y cupón, los topes y los mínimos los resuelve el servidor y vuelven en
  `discounts`. La app muestra lo que vino.

### 7.7. Pago

Dos métodos, dos caminos.

- **Efectivo.** El cliente puede decir con cuánto paga (`cashChangeForCents`),
  y la app le muestra el vuelto calculado antes de confirmar. Es opcional:
  sin eso, se confirma igual. El pedido nace en `pending_acceptance` y ya
  aparece en la cocina. No hay nada externo: este camino se prueba completo.
- **Mercado Pago.** Se crea el pedido (nace en `pending_payment`) y la
  respuesta trae `checkoutUrl`. La app lo abre con el navegador del sistema
  (`expo-web-browser`), no con un WebView propio: es una pantalla de pago, y
  meterla en un WebView propio es exactamente lo que no hay que hacer con las
  credenciales de alguien. El backend ya configura los `back_urls` de la
  preferencia apuntando al deep link `pizzeria://orders`, y el esquema
  `pizzeria` de la app ya coincide (se fijó en la rebanada 1).

### 7.8. "Verificando pago": el estado sale del servidor

Cuando el cliente vuelve de Checkout Pro —haya vuelto por el deep link, con el
botón de atrás, o cerrando el navegador— la app **no asume nada** sobre si
pagó. Llama a `POST /orders/:id/payment/sync`, que consulta contra Mercado
Pago y devuelve el pedido actualizado.

- Mientras el pago no esté confirmado, la pantalla dice "verificando pago" y
  reintenta con una espera creciente (los valores quedan a criterio de quien
  construya, §8), con un tope: después de ese tope deja de reintentar solo y
  ofrece un botón de "volver a chequear". No se reintenta para siempre.
- Nunca se muestra "pagado" sin que el servidor lo diga.
- Un pedido que expiró (`expired`) o fue rechazado se muestra como tal, con la
  salida obvia: devolver ese pedido al carrito con un toque, según la regla de
  §7.4.

### 7.9. Login: el camino real y el camino de desarrollo

**El camino real** es el del spec padre: login nativo de Google en el
dispositivo, que devuelve un `idToken`, que la app manda a `POST /auth/google`.
Ese camino se construye entero. Lo que no se puede hacer hoy es **probarlo**,
y no es sólo cuestión de credenciales: **Expo Go no puede probar OAuth,
tenga o no un client ID configurado.** Verificado contra la documentación
oficial de Expo (no supuesto): *"Expo Go cannot be used for local development
and testing of OAuth or OpenID Connect-enabled apps due to the inability to
customize your app scheme."* La propia librería instalada lo confirma —
`Google.useIdTokenAuthRequest` arma su `redirectUri` con `makeRedirectUri()`,
que en Expo Go devuelve un `exp://...` dinámico, y ningún tipo de credencial
de Google (Web, Android o iOS) acepta ese esquema como redirect autorizado.
Hace falta un **development build** (EAS build o `npx expo run:android` /
`run:ios`) para probarlo de verdad, algo que §3 pone como no-objetivo de esta
rebanada.

**Con qué librería (decisión mía): `expo-auth-session`, no
`@react-native-google-signin/google-signin`.** La segunda no carga en Expo Go
en absoluto (necesita código nativo), mientras que `expo-auth-session` sí
carga ahí — construye la pantalla entera sin romper nada — aunque tampoco
pueda completar el intercambio real dentro de Expo Go, por la razón de arriba.
Es la elección correcta igual: dejar construido y revisable todo el camino
real sin bloquear el desarrollo de lo que sigue, que sí depende del camino de
desarrollo de abajo.

**El camino de desarrollo (decisión mía).** Para poder probar todo lo que
viene después del login sin depender de Google, se agrega:

- un **script de línea de comandos en el backend** que emite un JWT de cliente
  para un email dado, usando el mismo secreto y el mismo formato que
  `POST /auth/google`;
- una **pantalla de desarrollo en la app, detrás de `__DEV__`**, donde se pega
  ese token y queda guardado como si el login hubiera pasado.

Elegí un script y no un endpoint de desarrollo a propósito: un endpoint de
login sin contraseña, aunque esté detrás de una variable de entorno, es una
ruta HTTP que alcanza con mal configurar una vez para regalar cualquier
cuenta. Un script no tiene superficie de ataque: no existe en tiempo de
ejecución. El costo es pegar un token a mano cada tanto, que para una
afordancia de desarrollo es barato.

Este camino **no se puede alcanzar en una build de producción** (la pantalla
vive detrás de `__DEV__`) y es, hoy, la única forma de probar lo que sigue al
login en el único entorno disponible (Expo Go) — no desaparece cuando llegue
el client ID de Google, sino recién cuando exista un development build que
pueda ejercitar el camino real.

### 7.10. Sesión: dónde vive el token

- El JWT se guarda en **`expo-secure-store`**, no en el almacenamiento común
  donde vive el carrito: es una credencial, y el carrito no.
- El cliente de API de la rebanada 1 (`apiFetch`) hoy no sabe de tokens. Se
  extiende para mandar el `Authorization` cuando hay sesión. Los endpoints
  públicos que ya usa la vitrina siguen andando sin token, igual que hoy.
- Dura 30 días. Si el backend responde 401, la sesión se borra y el cliente
  vuelve al login **sin perder el carrito**.
- `GET /auth/me` al arrancar, para saber si la sesión guardada sigue viva.

### 7.11. La puerta del checkout: local cerrado y mínimo de compra

La rebanada 1 dejó esto explícitamente encargado acá: con el local cerrado o
en pausa, el menú se explora igual y el carrito se arma igual, **y lo que se
bloquea es el checkout**.

El backend lo hace cumplir, pero tarde y sólo al crear: `POST /orders`
responde 409 "El local está cerrado en este momento", 409 "No estamos
aceptando pedidos en este momento", y 400 si el subtotal no llega al mínimo.
**`POST /orders/quote` no chequea ninguna de las tres**: cotiza igual con el
local cerrado. Sin trabajo explícito de la app, el cliente se loguea, carga la
dirección, ve el total y recién al confirmar choca contra un 409 — cuatro
pantallas después del punto donde ya se sabía.

**Decisión mía:** el corte va en el carrito, antes del login, que es el primer
lugar donde la app ya tiene el dato (la vitrina de la rebanada 1 ya lee el
estado del local y el mínimo de compra). Con el local cerrado o en pausa, el
botón que lleva al checkout queda deshabilitado y dice por qué, con el horario
de apertura cuando lo hay. Con el subtotal por debajo del mínimo, dice cuánto
falta. Y como el estado puede cambiar mientras el cliente completa el
checkout, los tres errores del backend igual se manejan en la confirmación, con
su mensaje propio: la puerta temprana es cortesía, la del servidor es la
verdadera.

### 7.12. El envío cotizado: qué se manda y qué pasa si la zona no coincide

La rebanada 1 eligió la zona a mano y la dejó viajando en el carrito, y dejó
encargada acá la reconciliación con la zona que salga de la dirección real.

La regla ya la decidió el spec padre —si el envío subió lo absorbe el local, si
bajó el cliente paga menos— y el backend la implementa exactamente con el
campo `quotedDeliveryFeeCents`, tomando `Math.min(quotedDeliveryFeeCents,
zoneFeeCents)`. O sea: **la app tiene que mandar en ese campo el envío que el
cliente vio en el carrito**, tanto al cotizar como al crear. Si no lo manda, el
cliente paga el envío de la zona real y el envío le sube en el último paso —
que es el anti-objetivo principal de §4.

Cuando el local absorbe la diferencia, la pantalla de confirmación **lo dice**:
el cliente ve el envío que se le mantuvo y por qué, no un número que calza de
casualidad. Un descuento silencioso a favor es menos peligroso que uno en
contra, pero igual se explica.

**Con tope (decisión del dueño).** Como la zona del carrito se elige a mano,
absorber sin límite deja que cualquier cliente elija siempre la zona más barata
y el local pague la diferencia en todos sus pedidos. El dueño eligió acotarlo:
el local absorbe **hasta $500 por pedido** y de ahí en más paga el cliente. Hoy
la diferencia entre las dos zonas cargadas es de $300 —Capital Centro $1.600 y
Rivadavia $1.900—, así que con ese tope ningún cliente honesto ve subir el
envío, y la pérdida queda acotada si alguien lo fuerza. El número vive como una
constante de la app, no en la base: la cuenta es
`quotedDeliveryFeeCents = max(envío que vio el cliente, envío real − $500)`,
y el backend sigue aplicando su `min(...)` encima.

**Un agujero que esto NO cierra, y que ya existe.** El backend confía en
`quotedDeliveryFeeCents` tal como viene: sólo valida que sea un monto válido en
centavos, y después cobra `min(lo declarado, el envío de la zona)`. Un cliente
con la app modificada puede mandar `0` y conseguir envío gratis, con tope o sin
tope, porque el tope vive en la app. No es algo que esta rebanada rompa ni que
le toque arreglar —es anterior y no depende del checkout—, pero conviene que
quede escrito: el arreglo verdadero es que el servidor valide ese campo contra
las zonas reales, y es trabajo de backend para otra rebanada.

### 7.13. Pantallas

Cuatro nuevas, más la de desarrollo.

**Login** (paso 9). Se llega desde el carrito. Explica en una línea por qué se
pide recién ahora ("para guardar tu pedido y avisarte cuándo llega").

```
┌──────────────────────────────┐
│  Ya casi                     │
│                              │
│  Necesitamos saber quién sos │
│  para mandarte el pedido y   │
│  avisarte cuándo sale.       │
│                              │
│  [ Entrar con Google ]       │
│                              │
│  Tu carrito te espera.       │
└──────────────────────────────┘
```

**Dirección** (paso 10).

```
┌──────────────────────────────┐
│  ¿Dónde te lo llevamos?      │
│  ┌────────────────────────┐  │
│  │      (mapa OSM)        │  │
│  │          📍            │  │
│  │  arrastrá el pin       │  │
│  └────────────────────────┘  │
│  [ usar mi ubicación ]       │
│                              │
│  Dirección                   │
│  [ Av. Libertador 1234     ] │
│  Referencia (opcional)       │
│  [ portón verde, timbre 3B ] │
│  Guardar como                │
│  [ Casa                    ] │
│                              │
│  Capital · Centro            │
│  Envío $1.600                │
│  [ Continuar ]               │
└──────────────────────────────┘
```

**Confirmación** (paso 11). Es la pantalla densa de esta rebanada: resumen,
cupón, sellos, método de pago y total cotizado.

```
┌──────────────────────────────┐
│  Tu pedido                   │
│  1× Fugazzeta Individual     │
│     Rellena de muzzarella    │
│  1× Coca 500ml               │
│                              │
│  ¿Tenés un cupón?            │
│  [ VERANO20      ] [Aplicar] │
│  ✓ Verano 20%   −$1.180      │
│                              │
│  Tenés 7 sellos              │
│  ○ Porción de postre (10)    │
│    te faltan 3               │
│                              │
│  Cómo pagás                  │
│  ( ) Efectivo                │
│  (•) Mercado Pago            │
│                              │
│  Subtotal        $5.900      │
│  Envío           $1.600      │
│  Verano 20%     −$1.180      │
│  Total           $6.320      │
│  [ Confirmar pedido ]        │
└──────────────────────────────┘
```

**Pedido recibido.**

```
┌──────────────────────────────┐
│  Pedido #1043                │
│  Verificando pago…           │
│                              │
│  Total $6.320                │
│  Llega en 35–50 min          │
│                              │
│  [ volver a chequear ]       │
└──────────────────────────────┘
```

### 7.14. Qué NO se puede verificar sin las credenciales

Honesto y acotado, para que nadie lo descubra después:

- **El login nativo de Google.** Construido, no probado: Expo Go no puede
  probar OAuth con ninguna credencial (§7.9), así que hace falta un
  development build, no sólo el client ID. Todo lo que viene después se
  prueba con el camino de desarrollo.
- **Todo el camino de Mercado Pago** (decisión del dueño: se construye ahora y
  se verifica cuando haya credenciales). El token del backend es un placeholder
  falso, y verifiqué qué significa eso exactamente: la preferencia de Checkout
  Pro se pide **dentro de la misma transacción** que crea el pedido, así que si
  Mercado Pago rechaza la llamada se revierte todo y el backend responde 502.
  No es que no haya cobro: es que **no hay pedido**. Por lo tanto quedan
  construidos y sin verificar el `checkoutUrl`, la apertura de Checkout Pro, la
  vuelta por el deep link, la pantalla de "verificando pago" y `payment/sync`.
  Lo que sí se verifica de ese camino es que la app **maneje el 502 con un
  mensaje claro** en vez de romperse, porque es lo que va a pasar hoy.
- **El mapa nativo y el autocompletado.** No se construyen en esta rebanada
  (el WebView de OSM es lo que va); no hay nada pendiente de verificar, hay un
  reemplazo pendiente de hacer.
- **El webhook de Mercado Pago.** No se puede recibir sin dominio público.
  Cuando haya credenciales de prueba, la confirmación se verifica igual por el
  camino de consulta (`payment/sync`), que es el que la app usa de todos modos;
  el webhook queda para cuando haya dominio.

## 8. Qué queda a criterio de quien construya

- Organización interna de componentes y hooks, dentro de la estructura ya
  aprobada.
- Librería concreta para el mapa dentro del WebView (Leaflet es la
  recomendación por tamaño y por no necesitar build) y cómo se comunica el pin
  con React Native.
- El umbral de "cotización por vencer" que dispara volver a cotizar, y la
  escala de espera y el tope de reintentos del "verificando pago".
- Los textos exactos de los ocho motivos de rechazo de cupón, mientras los
  ocho estén cubiertos y ninguno caiga en un genérico.
- Cómo se genera y se persiste la `idempotencyKey`. Qué termina un intento
  **no** queda abierto: lo fija §7.4.
- La forma exacta del script que emite el token de desarrollo.
- Si la lista de direcciones guardadas es una pantalla propia o una sección de
  la de dirección.

## 9. Qué cuenta como terminado

1. Las dos suites completas en verde (`mobile-app` y `backend`), y
   `tsc --noEmit` limpio.
2. **En Expo Go, en un teléfono real** (decisión del dueño), con el camino de
   desarrollo y el backend sembrado, se puede recorrer —sin escribir URLs a
   mano— desde el carrito hasta "pedido recibido" **pagando en efectivo**: el
   pedido queda en `pending_acceptance` y aparece en el dashboard de cocina.
   Expo Go es el entorno de verificación porque es el único donde funcionan de
   verdad **dos** de las tres piezas nativas de esta rebanada sin instalar
   nada: el guardado seguro del token y el WebView del mapa. Elegir Mercado
   Pago muestra un mensaje claro de que el pago no está disponible (el 502 de
   §7.14), no una pantalla rota — y, al cortar ahí, este recorrido nunca llega
   a necesitar la tercera pieza.
   >
   > **Corrección (hallazgo de documentación de la revisión final, Task 16):**
   > la vuelta por deep link de Checkout Pro **no** es de las piezas que
   > funcionan de verdad en Expo Go — verificado contra la documentación
   > oficial de Expo (`docs.expo.dev/guides/linking`,
   > `docs.expo.dev/linking/into-your-app`): Expo Go sólo capta su propio
   > esquema `exp://`, nunca el esquema propio de la app (`pizzeria://...`)
   > que usa ese retorno; hace falta un *development build* para eso. No
   > cambia el criterio de cierre de este punto (que paga en efectivo y nunca
   > llega a abrir ningún link), pero si el día de mañana hay credenciales
   > reales de Mercado Pago y se quiere probar la vuelta por deep link de
   > punta a punta, va a hacer falta un development build, no Expo Go.
3. Un cupón válido y uno rechazado se ven distinto, y el rechazado dice por
   qué.
4. Un premio por sellos alcanzable se puede canjear y aparece en el desglose.

   **Nota sobre los datos de los puntos 3 y 4 (decisión mía):** la semilla de
   desarrollo hoy no crea ni cupones, ni premios, ni sellos, ni promociones.
   Los cupones y premios se pueden cargar a mano desde el dashboard de
   Marketing, que ya existe, pero los **sellos** no: son un registro que sólo
   se escribe al entregar pedidos, así que para tener un premio alcanzable
   habría que insertar filas a mano en cada verificación. Por eso la semilla de
   desarrollo se amplía con un cupón vigente, uno vencido, un premio y los
   sellos para alcanzarlo. Es dato de prueba, no comportamiento: no cambia
   ningún endpoint ni corre en producción.
5. Una dirección fuera del área de reparto se rechaza con el mensaje correcto,
   no con un error genérico.
6. Tocar dos veces "Confirmar pedido" no crea dos pedidos; y confirmar en
   efectivo, volver y cambiar a Mercado Pago **sí** abre un pago nuevo, no
   devuelve el pedido en efectivo ya creado (§7.4).
7. Con el local cerrado, o con el subtotal por debajo del mínimo, no se puede
   entrar al checkout, y el motivo se ve en el carrito (§7.11).
8. Si la zona de la dirección real es más cara que la que el cliente eligió en
   el carrito, el cliente paga la más barata y la pantalla se lo dice (§7.12).
9. Capturas de las cuatro pantallas nuevas con datos reales de la semilla.
10. Contraste WCAG AA verificado para cualquier par de color nuevo que
    introduzcan estas pantallas.

A diferencia de la rebanada 1, acá el recorrido en un teléfono real **sí** es
el criterio de cierre. En la rebanada 1 no lo era porque no había forma de
loguearse; el camino de desarrollo de §7.9 elimina ese impedimento, y las tres
piezas nativas de esta rebanada no se pueden dar por buenas de otra forma.

### 9.1. Resultados de la verificación final (Task 16)

Corrido el 2026-12-27 sobre el worktree `mobile-app-checkout`, con Postgres +
PostGIS real en Docker (`backend-postgres-1`, `127.0.0.1:55432`) y la semilla
de desarrollo (`npm run seed:dev`) aplicada.

**1. Las dos suites completas, en verde (con un fallo pre-existente y ajeno
documentado abajo), y `tsc --noEmit` limpio.**

- `mobile-app/` (`npx jest`, 2 nuevos tests en `test/journey.test.tsx`):
  **28 suites, 223 tests, todos verdes.** `npx tsc --noEmit` termina en
  **exit 0**, sin errores.
- `backend/` (`npx jest --runInBand`): **66 de 67 suites, 660 de 662 tests
  verdes.** Fallan los 2 tests de
  `test/stock-consumption.e2e-spec.ts` ("el consumo congela el costo del
  insumo al aceptar el pedido" / "cambiar el costo del insumo no mueve el
  costo ya congelado"), con `unit_cost_cents` esperado `1200` y recibido `0`.
  Confirmado con `git log --oneline main..HEAD -- test/stock-consumption.e2e-spec.ts`
  que esta rama no tocó ese archivo ni ningún código de inventario/stock — es
  ajeno a esta rebanada (zona de Finanzas), no se investigó ni se corrigió acá.

**Hallazgo y corrección durante esta tarea: la key de `SecureStore` era
inválida.** `store/session.tsx` (Task 4) usaba
`STORAGE_KEY = 'pizzeria-app/session'`. `expo-secure-store` valida la key con
`/^[\w.-]+$/` **del lado de JS**, no sólo en el módulo nativo — una key con
`/` hace que **cualquier `signIn()` real tire `"Invalid key provided to
SecureStore..."` antes de guardar nada**, en cualquier plataforma, con
cualquier token (dev o Google). Ningún test existente lo veía porque
`session.test.tsx` reemplaza el módulo entero con `jest.fn()` y nunca corre
esa validación real; lo destapó el `journey.test.tsx` de esta tarea, que usa
el módulo real end-to-end (es Task 4 de esta misma rebanada, no ajena a ella,
así que se corrigió, no sólo se documentó). Corregido a
`'pizzeria-app.session'` en `store/session.tsx` y `test/session.test.tsx`.
Sin este arreglo, el login real (nativo o de desarrollo) no funcionaría en
ningún dispositivo.

**2. Recorrido de punta a punta, automatizado (`journey.test.tsx`) — SÍ se
corrió.** Dos tests nuevos sobre el `_layout` real, el carrito real y MSW,
mismo patrón que la rebanada 1:

- *"del carrito al pedido recibido, pagando en efectivo"*: zona → catálogo →
  agregar al carrito → "Ir al checkout" (sin sesión, cae en login) → camino de
  desarrollo → dirección nueva → checkout con efectivo por defecto → confirma
  → `"Pedido #1043"` en pantalla.
- *"el carrito sobrevive al login"*: dos unidades en el carrito, confirmadas
  por `AsyncStorage` antes de loguearse; mismo carrito, mismas dos unidades,
  confirmadas por `AsyncStorage` después de loguearse (en la pantalla de
  dirección) — el login nunca lo tocó.

**3. Recorrido físico en Expo Go, en un teléfono real — NO se corrió.** Ver
nota grande más abajo: es el único paso de este plan que requiere al dueño en
persona (mismo motivo que la rebanada 1 marcó la decisión de login como del
dueño, y que el plan de Finanzas marcó el login de Google de esa forma). El
instructivo exacto para que el dueño lo haga queda en `mobile-app/README.md`.

**4. Capturas de las cuatro pantallas nuevas, con datos reales de la
semilla.** Mismo método que la rebanada 1: render web de Expo
(`npx expo start --web`), con el backend real de este worktree y la semilla
cargada, navegando con toques dentro de la SPA. Tres hallazgos no obvios de
esta verificación, documentados acá para quien la repita:

  - **El login real no se puede ejercitar en el render web.**
    `expo-secure-store` no tiene implementación en absoluto para web (su
    build `ExpoSecureStore.web.js` exporta `{}`) — `signIn()` tira
    inmediatamente al llamar a un método que no existe. Esto es evidencia
    adicional, no sólo teórica, de por qué §9 exige Expo Go en un teléfono
    real: ni siquiera el login de desarrollo funciona en un navegador. Para
    poder capturar `address.jpg`/`checkout.jpg`/`order.jpg` con datos reales
    de todas formas, se inyectó temporalmente un `Authorization: Bearer
    <token>` a nivel de `window.fetch` del propio navegador (token emitido
    con `npm run dev:token -- cliente.demo@pizzeria-app.test`, el cliente de
    prueba de la semilla) — un parche de la página en el navegador, no un
    cambio de código de la app, y sólo para esta verificación manual.
  - **El mapa de `address.tsx` tampoco renderiza en web.** `OsmMap` monta
    `react-native-webview`, que no soporta la plataforma web — la captura
    `address.jpg` muestra, sin editar, el mensaje real
    "React Native WebView does not support this platform." en el lugar del
    mapa. Otra pieza nativa que esta verificación no puede ejercitar, por lo
    mismo que el login.
  - **El local estaba cerrado en el momento de la verificación** (hoy abre a
    las 12:00, según `business_hours`) — confirmar en efectivo devolvía
    primero 409 ("El local acaba de cerrar."). Para capturar `order.jpg` con
    un pedido real se amplió temporalmente la fila de `business_hours` de hoy
    a `00:00–23:59` directo en la base de este worktree (`UPDATE
    business_hours ...`), se confirmó el pedido, y se restauró el horario
    original (`12:00–22:00`) inmediatamente después. El pedido de prueba
    creado (`#24046`, efectivo, `pending_acceptance`) queda en la base de
    desarrollo de este worktree como dato de semilla/prueba más.
  - **Housekeeping no planeado:** el puerto 4000 estaba ocupado por un
    proceso Node (`PID 7132`) de pie desde el 24/12, tres días antes de esta
    tarea — de una sesión anterior, no de ésta. Servía `/health` y
    `/catalog/*` pero no tenía `ZonesController` mapeado (`GET /zones`
    devolvía 404 real, confirmado con `curl`), lo que además rompía la
    pantalla de personalización en el render web. Se terminó ese proceso y se
    levantó un backend nuevo desde el código de este worktree antes de seguir
    con las capturas — sin este paso, `zone.tsx`/`customize.tsx` hubieran
    fallado con datos viejos, no con un bug de esta rebanada.

  Capturas guardadas en `mobile-app/docs/screenshots/`:
  - `login.jpg` — pantalla de login: botón de Google deshabilitado con el
    motivo a la vista (sin client ID configurado, §7.14) y el enlace al
    camino de desarrollo.
  - `address.jpg` — dirección guardada de la semilla ("Casa — Av. Libertador
    1200, San Juan") y el formulario de dirección nueva, con el mensaje real
    de WebView sin soporte en vez del mapa (ver arriba).
  - `checkout.jpg` — checkout real con datos de la semilla: efectivo
    seleccionado, vuelto calculado ("Tu vuelto: $3.700" sobre un pago de
    $10.000), sellos del cliente de prueba (12) y su premio canjeable
    ("Porción de postre"), y el desglose Subtotal/Envío/Total ($4.700 +
    $1.600 = $6.300).
  - `order.jpg` — "Pedido #24046", "Esperando que el local lo acepte.",
    $6.300, "Llega en 20–35 min" — el pedido real creado durante esta
    verificación, confirmado además con `GET /orders/:id` por API
    (`status: "pending_acceptance"`, `paymentMethod: "cash"`).

**5. Contraste WCAG AA: ningún par nuevo.** Revisados todos los `color:` /
`backgroundColor:` de las pantallas de esta rebanada (`login.tsx`,
`dev-login.tsx`, `address.tsx`, `checkout.tsx`, `order/[id].tsx`,
`components/checkout/*`, `components/address/*`): ninguna introduce un color
que no esté ya en `lib/theme/tokens.ts`, y todos los pares texto/fondo que
usan ya están verificados en §9.1 del design doc de la rebanada 1 (vitrina):
terracota sobre crema (errores), `disabledTextOnCrema` sobre crema (motivo de
Google deshabilitado), oliva sobre dorado tostado vía `textOnBackground.onDoradoTostado`
(inputs de token/dirección/cupón/vuelto, premio no alcanzable en
`loyalty-section.tsx` — ese archivo incluso trae su propio comentario
distinguiendo ese par del `disabledTextOnCrema` de crema, para no repetir el
error que la rebanada 1 tuvo que corregir), y oliva sobre crema (total del
checkout). No hizo falta recalcular ningún contraste nuevo.

## 10. Lo que esta rebanada deja pendiente, a propósito

- **Reemplazar el mapa del WebView** por el nativo con autocompletado, cuando
  haya clave de Maps.
- **Conectar el login real de Google** y borrar la pantalla de desarrollo,
  cuando haya client ID y, sobre todo, un development build para probarlo
  (Expo Go no alcanza — §7.9).
- **Verificar todo el camino de Mercado Pago**, cuando haya credenciales de
  prueba: es lo listado en §7.14, y es una pasada de verificación, no de
  construcción.
- **Probar el webhook** de Mercado Pago, cuando haya dominio público.
- **Que el servidor valide `quotedDeliveryFeeCents`** contra las zonas reales.
  Hoy confía en lo que manda el cliente y cobra `min(lo declarado, la zona)`,
  así que una app modificada puede pedir envío gratis (§7.12). Es anterior a
  esta rebanada y es trabajo de backend.
- **Seguimiento vivo, ETA y push** (rebanada 3), encima de la pantalla de
  "pedido recibido".
- **Calificación del pedido** (paso 13).
- **Historial de pedidos** del cliente.
- **Validación de `option_rules`** en el carrito: sigue sin alta real en el
  backend, y sigue anotada en `lib/cart/validate.ts` desde la rebanada 1.
