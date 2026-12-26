# mobile-app — vitrina de la pizzería

App móvil del cliente (Expo + Expo Router), rebanada "fundaciones y vitrina":
inicio, selección de zona de entrega, catálogo, personalización de producto y
carrito, todo pre-login. El diseño completo está en
`docs/superpowers/specs/2026-12-26-mobile-app-vitrina-design.md`.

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

`docs/screenshots/` tiene una captura de cada una de las cinco pantallas de
esta rebanada (inicio, selección de zona, catálogo, personalización, carrito),
tomadas sobre el render web de Expo (`react-native-web`) con el backend real y
la semilla de desarrollo cargada — el porqué de esa elección en vez de un
simulador nativo está en §9.1 del design doc.
