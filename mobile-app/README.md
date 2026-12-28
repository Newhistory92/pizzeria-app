# mobile-app — vitrina y checkout de la pizzería

App móvil del cliente (Expo + Expo Router). Dos rebanadas:

- **"fundaciones y vitrina"**: inicio, selección de zona de entrega, catálogo,
  personalización de producto y carrito, todo pre-login. Diseño completo en
  `docs/superpowers/specs/2026-12-26-mobile-app-vitrina-design.md`.
- **"identidad y checkout"**: login (Google real, pendiente de credenciales —
  y camino de desarrollo mientras tanto), dirección con mapa, checkout con
  cupón/sellos/pago (efectivo o Mercado Pago) y pantalla de pedido recibido.
  Diseño completo en
  `docs/superpowers/specs/2026-12-26-mobile-app-checkout-design.md`.

## Abrir la app en un teléfono real con Expo Go

Para que el teléfono llegue al backend por la red local (no por `localhost`,
que sólo existe dentro de la propia máquina donde corre cada proceso), tenés
que decirle a los dos lados — backend y app — la IP de tu máquina en la red
local, no `localhost`.

### 1. Encontrá la IP de tu máquina en la red local

El teléfono y la computadora tienen que estar en la **misma red Wi-Fi**.

- Windows: `ipconfig` → buscá "Dirección IPv4" de tu adaptador de red
  (ej. `192.168.1.50`).
- macOS/Linux: `ifconfig` o `ip addr` → la IP de `en0`/`wlan0`.

Vamos a llamar a esa IP `TU_IP` de acá en adelante (ej. `192.168.1.50`).

### 2. Backend: `PUBLIC_BASE_URL` apuntando a esa IP

En `backend/.env`, `PUBLIC_BASE_URL` **no puede quedar en `localhost`**. Las
URLs de las fotos de producto (`imageThumbUrl`, `imageUrl`) se arman con esta
variable **en el momento de subir la foto**, no en cada pedido — quedan
guardadas en la base tal cual. Si subís una foto con `PUBLIC_BASE_URL=http://localhost:4000`,
esa URL queda grabada con `localhost` adentro para siempre (hasta que alguien
vuelva a subir la foto), y el teléfono — que no tiene su propio `localhost`
apuntando a tu compu — nunca va a poder cargarla.

```
# backend/.env
PUBLIC_BASE_URL=http://TU_IP:4000
```

Si ya habías subido fotos con `PUBLIC_BASE_URL` en `localhost`, hay que volver
a subirlas desde el dashboard después de corregir la variable: es lo único que
reescribe la URL guardada. Correr de nuevo la semilla de desarrollo
(`npm run seed:dev`) no las arregla, porque no carga ni modifica fotos. Los
productos recién sembrados no tienen ninguna y muestran el placeholder de marca.

Reiniciá el backend (`npm run start:dev`) después de cambiar `.env`.

### 3. App: `EXPO_PUBLIC_API_BASE_URL` apuntando a la misma IP

Expo sólo expone al bundle las variables de entorno que empiezan con
`EXPO_PUBLIC_`. Corré el dev server con esa variable apuntando al backend por
la misma IP de red local (mismo puerto que uses para el backend, acá `4000`):

```
# PowerShell
$env:EXPO_PUBLIC_API_BASE_URL = "http://TU_IP:4000"
npx expo start

# bash
EXPO_PUBLIC_API_BASE_URL=http://TU_IP:4000 npx expo start
```

Si no se define, el cliente usa `http://localhost:3000` por defecto (ver
`lib/api/client.ts`) — sirve para desarrollo en el simulador/navegador de la
misma máquina, pero no para Expo Go en un teléfono real.

### 4. Escanear el QR con Expo Go

Con el dev server corriendo, abrí la app **Expo Go** en el teléfono (mismo
Wi-Fi que la compu) y escaneá el QR que imprime la terminal. Si el teléfono no
puede resolver la IP (redes Wi-Fi con aislamiento de clientes, VPN activa,
etc.), probá el modo túnel: `npx expo start --tunnel`.

### 5. Recorrido de la rebanada "identidad y checkout" (login, dirección, checkout, pago)

Esta rebanada agrega tres piezas nativas: guardado seguro del token con
`expo-secure-store`, el mapa en `WebView`, y la vuelta por deep link de
Mercado Pago. Las dos primeras **sólo funcionan de verdad en Expo Go, en un
teléfono real** — no en el simulador web (`npm run web`), donde
`expo-secure-store` no tiene implementación en absoluto y
`react-native-webview` no soporta la plataforma.

**Corrección (hallazgo de documentación de la revisión final, verificado
contra la documentación oficial de Expo):** la tercera pieza, la vuelta por
deep link, **NO funciona en Expo Go** — Expo Go usa su propio esquema
`exp://` para los enlaces entrantes; el esquema propio de la app
(`pizzeria://...`, declarado en `app.json`) sólo lo capta un *development
build* (`npx expo run:android` / `npx expo run:ios`, o un build con EAS), no
Expo Go. Hoy esto no se nota en el recorrido de abajo porque el paso 6
(Mercado Pago) corta en un 502 antes de llegar a abrir ningún link — pero el
día que haya credenciales reales de Mercado Pago (§7.14 del design doc) y la
vuelta por deep link se pueda probar de punta a punta, va a hacer falta un
development build, no alcanza con Expo Go. Por eso el diseño (§9 del design
doc de esta rebanada) pide este recorrido físico como criterio de cierre, y
no alcanza con las capturas de más abajo (tomadas sobre el render web, sólo
para que se vean las pantallas sin levantar el proyecto).

Con el backend y la app ya corriendo como en los pasos 1–4 de arriba:

1. **Cargá la semilla de desarrollo** (si no lo hiciste ya):
   ```
   cd backend
   npm run seed:dev
   ```
   Esto deja, entre otras cosas, un cliente de prueba
   (`cliente.demo@pizzeria-app.test`) con cupones, un premio y sellos ya
   cargados — así se puede ver la sección de sellos/premios del checkout sin
   armar nada a mano.

2. **Entrá con el camino de desarrollo.** En el teléfono, tocá "Usar el
   camino de desarrollo" en la pantalla de login (sólo visible en `__DEV__`,
   que es como corre Expo Go contra el dev server). Necesitás un token: en la
   compu, con el backend corriendo,
   ```
   cd backend
   npm run dev:token -- cliente.demo@pizzeria-app.test
   ```
   imprime un JWT — pegalo en el campo "Token de prueba" del teléfono y tocá
   "Entrar como cliente de prueba". (El login real con Google no se puede
   probar en Expo Go, tenga o no client ID configurado: Expo Go no permite
   personalizar el esquema de la app, que es justo lo que necesita el
   intercambio de OAuth — hace falta un *development build* para probarlo de
   verdad. Verificado contra la documentación oficial de Expo, no es un
   supuesto — ver §7.9 del design doc.)

3. **Cargá una dirección.** Ya en la pantalla de dirección, arrastrá el pin
   del mapa (WebView con Leaflet + tiles de OpenStreetMap, sin ninguna clave)
   hasta un punto dentro de la zona de reparto de la semilla, completá
   "Apodo" y "Dirección", y tocá "Continuar". Si el punto queda fuera del
   área de reparto, la pantalla lo dice con sus palabras en vez de un error
   genérico.

4. **Confirmá en efectivo.** En el checkout, dejá "Efectivo" (es el método
   por defecto), opcionalmente escribí con cuánto pagás para ver el vuelto
   calculado, y tocá "Confirmar pedido". Tiene que navegar a "Pedido
   #<número>" con el estado "Esperando que el local lo acepte."
   - Si el local está cerrado en ese momento según su horario real
     (`business_hours`), vas a ver el mensaje que manda el backend tal cual
     (p. ej. "El local está cerrado en este momento.") en vez de avanzar —
     es el comportamiento correcto (§7.11/§7.12), no un error: esperá al
     horario de apertura o ajustá el horario desde el dashboard de
     Marketing/configuración para probar. (Hallazgo I10 de la revisión
     final: antes la app mostraba un texto fijo propio acá — ahora muestra
     el mensaje del backend tal cual, que también distingue local cerrado
     de local en pausa o de no llegar al mínimo de compra.)

5. **Confirmá en el dashboard que el pedido llegó.** Abrí `/cocina` en el
   dashboard web (el mismo backend, en la compu) y verificá que el pedido
   recién creado aparece ahí con el número que mostró la app y en estado
   "pendiente de aceptación".

6. **Probá Mercado Pago sin romper nada.** Volvé al carrito con un producto
   nuevo (o tocá "volver al carrito" si el pedido en efectivo ya se resolvió),
   repetí dirección y checkout, pero esta vez elegí "Mercado Pago" como método
   de pago y confirmá. No hay credenciales reales todavía (§7.14), así que el
   backend responde 502 **dentro de la misma transacción que crea el
   pedido** — no se crea ningún pedido ni se cobra nada. La pantalla tiene
   que mostrar "El pago con Mercado Pago no está disponible por ahora." con
   el botón de confirmar habilitado de nuevo (para poder cambiar a efectivo y
   reintentar), **nunca una pantalla rota o en blanco**.

   Con el 502 de arriba, este paso nunca llega a abrir el navegador de
   Mercado Pago ni a ejercitar la vuelta por deep link — así que corre bien
   en Expo Go tal cual está. Cuando haya credenciales reales (§7.14) y se
   quiera probar ese tramo de punta a punta, hace falta un *development
   build* (ver la corrección más arriba): Expo Go no capta el esquema propio
   de la app (`pizzeria://...`).

### Checklist rápido antes de abrir en el teléfono

- [ ] Backend y teléfono en la misma red Wi-Fi (o túnel activo).
- [ ] `backend/.env` → `PUBLIC_BASE_URL=http://TU_IP:PUERTO`, backend
      reiniciado después del cambio.
- [ ] Fotos de producto, si hay, subidas desde el dashboard **después** de
      fijar `PUBLIC_BASE_URL` a la IP de red, no a `localhost`.
- [ ] Dev server de Expo levantado con `EXPO_PUBLIC_API_BASE_URL=http://TU_IP:PUERTO`.
- [ ] Postgres (con PostGIS) corriendo y accesible desde el backend.

## Desarrollo en esta máquina (sin teléfono)

- `npm run web` — versión web (`react-native-web`) en el navegador; sirve para
  ver pantallas rápido con `localhost` sin tocar nada de lo de arriba.
- `npm run ios` / `npm run android` — simulador/emulador nativo, si hay uno
  disponible en la máquina.
- `npm test` — suite de Jest + Testing Library + MSW.
- `npx tsc --noEmit` — typecheck.

## Capturas

`docs/screenshots/` tiene una captura de cada una de las cinco pantallas de la
rebanada "vitrina" (inicio, selección de zona, catálogo, personalización,
carrito) más las cuatro de la rebanada "identidad y checkout" (login,
dirección, checkout, pedido recibido), tomadas sobre el render web de Expo
(`react-native-web`) con el backend real y la semilla de desarrollo cargada —
el porqué de esa elección en vez de un simulador nativo está en §9.1 del
design doc de la vitrina, y el de las cuatro nuevas en §9.1 del design doc de
checkout.

- `01-inicio.jpg`, `02-zona.jpg`, `03-catalogo.jpg`, `04-personalizacion.jpg`,
  `05-carrito.jpg` — rebanada "vitrina".
- `login.jpg`, `address.jpg`, `checkout.jpg`, `order.jpg` — rebanada
  "identidad y checkout".

**Estas cuatro últimas son sólo ilustrativas — no reemplazan el recorrido
físico de la sección "5." de arriba.** El render web no puede ejercitar el
login de verdad (`expo-secure-store` no tiene implementación en web) ni el
mapa (`react-native-webview` tampoco corre en web, y `address.jpg` muestra el
mensaje real de esa limitación en vez del mapa) — para poder tomarlas con
datos reales de la semilla de todas formas se usó un parche temporal, sólo en
el navegador, que agregaba el `Authorization` de un cliente de prueba a cada
pedido de red (no un cambio de código de la app). El detalle completo de cómo
se tomaron, y qué quedó sin poder verificarse de esta forma, está en §9.1 del
design doc de checkout.
