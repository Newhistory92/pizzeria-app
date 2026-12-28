# Configuración del local en el dashboard — design doc

> Pantalla `/configuracion` del dashboard administrativo: horarios de
> atención, pausa de pedidos, zonas de entrega sobre mapa y lista de
> personal habilitado. Cuarta pantalla de la serie "completar el
> dashboard", después de Pedidos, Productos, Stock y Marketing.
>
> Autor: Claude, a partir de la conversación de brainstorming del
> 2026-12-24 con el dueño.
> Spec padre: `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`.
> Spec del dashboard: `docs/superpowers/specs/2026-12-14-dashboard-design.md`
> (la fila "Configuración" de su tabla de secciones y su "Decisión pendiente
> del dueño" se resuelven acá).

## Intención y por qué

Hoy la configuración del local **solo se puede cambiar a mano en la base de
datos**. El horario de atención, el monto mínimo de pedido, las zonas de
entrega con su costo de envío y la lista de emails que pueden entrar al
dashboard existen en el backend desde el día uno, con sus endpoints de
admin casi completos, pero sin una sola pantalla que los toque.

Eso significa que el dueño no puede, por su cuenta: cambiar el horario de
verano, agregar un barrio nuevo al reparto, subir el costo de envío de una
zona, dar de alta a un empleado nuevo, ni darle de baja el acceso a uno que
se fue. Todo eso hoy requiere que alguien se meta en la base.

El objetivo de fondo de la app (vender directo, sin marketplace) depende de
que el local se pueda operar sin un técnico al lado. Esta pantalla es la
última de las cuatro que el spec del dashboard dejó listadas como "todavía
no tiene pantalla", y es la que vuelve autónomo al dueño en las decisiones
que cambian semana a semana.

**Para quién:** el dueño (`admin`), y solo él. La sección ya figura como
admin-only en el sidebar (`dashboard/components/shell/nav-items.ts`), que
apunta a `/configuracion` — una ruta que hoy no existe (404).

## Objetivos

1. **Horarios.** Ver el horario de atención vigente y cambiarlo: por cada
   día de la semana, cerrado o una franja de apertura/cierre, incluyendo
   franjas que cruzan la medianoche (ej. 20:00 → 01:00).
2. **Pausa de pedidos.** Ver si el local está tomando pedidos en este
   momento y, cuando no, **por qué no**: cerrado por horario, pausado a
   mano, o las dos cosas. Pausar y reanudar desde acá.
3. **Monto mínimo de pedido.** Verlo y cambiarlo, en pesos, con la
   convención es-AR del resto del dashboard.
4. **Zonas de entrega.** Ver todas las zonas sobre un mapa, con su costo de
   envío y su ETA; crear una zona nueva dibujando su polígono sobre el mapa;
   editar la forma, el costo y el ETA de una existente; desactivarla y
   reactivarla.
5. **Personal habilitado.** Ver la lista de emails habilitados con su rol y
   su estado; invitar a alguien nuevo; cambiarle el rol; darle de baja el
   acceso.
6. **Que la pantalla no mienta.** Cada estado que muestra tiene que ser el
   que el backend realmente aplica — nada de botones que el servidor va a
   rechazar, ni de editores que se abren sobre datos que no se pudieron
   leer.

## No objetivos

- **Horario partido** (dos franjas en un mismo día, ej. mediodía y noche).
  El backend admite una sola franja por día (`UQ_business_hours_day_of_week`)
  y el dueño confirmó que alcanza. No se construye, ni se finge en la
  interfaz.
- **Editar la zona horaria y la hora de corte del día comercial.** Están en
  la misma fila `store_settings` y el backend las acepta en el `PATCH`, pero
  de ellas depende *todo* el cálculo de "día comercial" de Finanzas y
  Marketing: moverlas desfasaría reportes ya generados. Decisión del dueño:
  se muestran **solo de lectura**. Si alguna vez hay que cambiarlas, es a
  mano en la base, a sabiendas.
- **Alta operativa de repartidores.** Invitar a alguien con rol `rider` le
  da acceso de login como repartidor, pero **no** alcanza para volverlo
  asignable a un pedido: además necesita su ficha en la tabla `riders`
  (vehículo, disponibilidad). El backend ya la da de alta
  (`POST /admin/riders`, que exige esta misma fila activa con rol `rider`),
  pero el dashboard no tiene pantalla para eso; se documenta en pantalla, no
  se resuelve acá.
- **Datos públicos del local** (nombre, dirección, teléfono, redes). No
  existen como columnas en ningún lado y nadie los pidió.
- **Mapa para el cliente final.** Acá se dibujan zonas para el admin. Lo que
  el cliente ve al pedir es la app móvil, que no existe todavía.

## Anti-objetivos

Cosas que harían fracasar esta pantalla aunque "funcione":

- **Guardar un polígono inválido.** `ZoneResolverService.resolveZoneForPoint`
  corre `ST_Covers` contra *todas* las zonas activas en cada resolución: un
  anillo que no cierra o que se autointersecta no rompe una zona, rompe la
  resolución de zona **para todos los clientes**. La interfaz tiene que
  validar antes de mandar, no esperar el 400.
- **Pisar el horario real con uno vacío.** `PUT /admin/business-hours`
  reemplaza el set completo: borra todas las filas e inserta las recibidas.
  Un editor que se abra sin haber podido leer el horario vigente y que
  después guarde, deja al local sin horario. Es la misma clase de bug que
  el editor de Marketing que abría un "alta" cuando la lista todavía estaba
  cargando (Task 15 de ese plan): **si no se sabe el estado actual, no se
  edita**.
- **Que el dueño se deje afuera.** Darse de baja a uno mismo, o cambiarse el
  propio rol a algo que no sea `admin`, corta el acceso al dashboard en el
  request siguiente (`RolesGuard` revalida contra la lista blanca en cada
  llamada, no al vencer el token — con el arreglo del hueco 5, también el
  rol). Si el único admin hace eso, queda afuera y solo se arregla a mano en
  la base.
- **Confundir "cerrado" con "pausado".** Son dos interruptores
  independientes y los dos bloquean pedidos. Mostrar uno solo, o mezclarlos
  en un único "cerrado", deja al dueño sin saber qué tiene que tocar.

## Restricciones

Del proyecto, no negociables acá:

- **Tema visual**: vidrio oscuro con los tokens de
  `dashboard/styles/tokens.css`, valores arbitrarios de tokens CSS, **nunca
  hex crudo**. Configuración es sección "Sistema", no "Operación": va **sin**
  `theme-ops-light` (igual que Marketing, a diferencia de Stock).
- **Plata en centavos enteros**, formateo es-AR (coma decimal, punto de
  miles) con `dashboard/lib/format/`.
- **Permisos**: `SessionGate requiredRoles={['admin']}`, igual que `/stock` y
  `/marketing`. El backend es la autoridad real; la interfaz solo evita
  ofrecer lo que va a ser rechazado.
- **Stack**: Next.js 16 / React 19 / TypeScript / Tailwind v4 / TanStack
  Query v5 / Vitest + RTL + MSW. Estructura ya establecida:
  `lib/<modulo>/{api,types,use-*}.ts` + `components/<modulo>/*.tsx` +
  `app/(shell)/<ruta>/page.tsx`.
- **Backend**: SQL parametrizado crudo para lógica de negocio, soft deletes
  vía `deleted_at` o `active`, tests solo en archivos `*.e2e-spec.ts`.
- **Polígonos**: WKT con orden `lng lat`, anillo cerrado, SRID 4326
  (`ST_AsText` devuelve `POLYGON((lng lat, lng lat, ...))`). Es la
  convención de `ZoneResolverService` y de los seeds; no se cambia.
- **Días de la semana**: `0 = domingo … 6 = sábado` (convención de
  `extract(dow)` de Postgres). La interfaz muestra la semana empezando el
  lunes, como se lee en Argentina, y traduce.

## Enfoques considerados

### Cómo se dibuja el polígono de una zona

1. **Google Maps JS API + Drawing Library** *(elegido)*. Mapa real con
   calles y satélite de San Juan, herramienta de dibujo nativa
   (`DrawingManager` en modo polígono), vértices arrastrables para ajustar
   una zona existente. Cuesta: una dependencia nueva en el dashboard (hoy no
   hay **ninguna** integración de mapas en el repo — ni librería, ni API
   key, ni uso), una API key pública de *Maps JavaScript API*, y conversión
   entre el `lat,lng` de Google y el `lng lat` del WKT.
2. **Leaflet + tiles de OpenStreetMap**. Misma experiencia con
   `Leaflet.draw`, gratis y sin API key. Descartado: la cobertura de calles
   de OSM en San Juan es desigual comparada con la de Google, y el spec del
   dashboard ya había decidido Google Maps ("ya pago en el proyecto"), con
   el resto del dashboard ya apoyado en el ecosistema de Google (login).
3. **Sin mapa: tabla de vértices lat/lng a mano**. Lo más barato de
   construir. Descartado por el propio spec del dashboard, que lo nombra y
   lo rechaza explícitamente ("no se escriben como polígono a mano"), y
   porque dibujar un área irregular tipeando coordenadas es inviable para
   el dueño.

**Elegido: 1.** El dueño lo confirmó en la conversación.

**Aviso operativo que va con esa elección:** no se encontró ninguna API key
de Maps en el repo ni en los `.env.example`. "Ya pago en el proyecto" se
refiere a la cuenta de Google Cloud con facturación (la misma del login),
no a una integración existente. Hay que generar una key de *Maps JavaScript
API* y **restringirla por referrer HTTP** en la consola de Google Cloud: es
una key pública (`NEXT_PUBLIC_…`, viaja al navegador) y una key sin
restringir la puede usar cualquiera y se factura al dueño.

**El plan se ejecuta sin esa key** (decisión del dueño, 2026-12-24). Eso
significa que el mapa en sí nunca se ve durante la construcción: se cubre
con tests que simulan el mapa, más tests unitarios de la conversión de
coordenadas, y los criterios de aceptación 8, 9 y 10 quedan como
**verificación manual pendiente** del dueño, anotada como tal al cerrar el
plan (igual que los pasos de Marketing que necesitaban una sesión real de
admin). El criterio 13 —la degradación sin mapa— sí se verifica, y es
justamente el estado en el que la pantalla va a arrancar.

### Cómo se reparten las cuatro partes en pantalla

1. **Una ruta con pestañas** *(elegido)*. `/configuracion` con tres
   pestañas: "Local", "Zonas de entrega", "Personal". Mismo patrón que
   `/marketing` (que tiene dos), misma forma de navegar, un solo gate de
   sesión.
2. **Cuatro rutas separadas** (`/configuracion/horarios`, `/zonas`, …).
   Descartado: el sidebar ya tiene una sola entrada "Configuración" y
   agregarle cuatro hijos infla la navegación para cuatro pantallas que se
   visitan una vez cada tanto.
3. **Una página larga con scroll**. Descartado: el mapa de zonas necesita
   alto propio y queda incómodo metido en el medio de un scroll con
   formularios arriba y abajo.

**Elegido: 1**, decisión mía, por consistencia con Marketing.

## Lo decidido

### La pantalla

Ruta `/configuracion`, `SessionGate requiredRoles={['admin']}`, sin
`theme-ops-light`. Tres pestañas, con el mismo patrón de pestañas que
`/marketing`:

```
┌──────────────────────────────────────────────────────────────┐
│  Configuración del local                                     │
│  ┌────────┬──────────────────┬───────────┐                   │
│  │ Local  │ Zonas de entrega │ Personal  │                   │
│  └────────┴──────────────────┴───────────┘                   │
└──────────────────────────────────────────────────────────────┘
```

### Pestaña "Local"

Cuatro bloques, en este orden:

**1. Estado ahora.** Lee `GET /store/status` reusando la misma clave de
React Query que ya usa el encabezado de cocina
(`STORE_STATUS_KEY = ['store-status']` en `kitchen-header.tsx`), para que
pausar desde acá y lo que muestra la tablet de cocina nunca se contradigan.

Los dos interruptores se muestran **por separado**, porque son
independientes y los dos bloquean pedidos (`OrdersService` chequea
`storeHours.isOpenAt` y `settings.acceptingOrders` como dos condiciones
distintas):

```
┌─ Estado ahora ───────────────────────────────────────────────┐
│                                                              │
│   ● Tomando pedidos                                          │
│                                                              │
│   Dentro del horario          Pausa: no                      │
│                                                              │
│                              [ Pausar la toma de pedidos ]   │
└──────────────────────────────────────────────────────────────┘
```

Las cuatro combinaciones tienen su texto propio, sin mezclarse:

| `open` | `acceptingOrders` | Qué dice |
|---|---|---|
| sí | sí | "Tomando pedidos" |
| sí | no | "Pausado a mano" — y aclara que el horario sigue abierto |
| no | sí | "Cerrado por horario" — y aclara que no hace falta pausar |
| no | no | "Cerrado por horario y pausado a mano" — aclara que reanudar solo no alcanza: el horario también tiene que estar abierto |

**Este bloque muestra únicamente lo que el backend afirma** (`open`,
`acceptingOrders`), sin ninguna hora concreta: ni "la franja de hoy" ni "el
próximo horario". Derivar eso en el navegador obligaría a reimplementar la
regla de medianoche de `StoreHoursService.isOpenAt` (a las 00:15 de un
miércoles la franja vigente sale de la fila del **martes**) en la zona
horaria de `store_settings`, con un dashboard que no tiene ninguna librería
de fechas y cuyo formateo actual usa la hora del navegador. El horario de la
semana se lee completo en el bloque de abajo, que es dato del backend sin
interpretar. Llamada mía, para no inventar una hora que podría estar mal.

El botón alterna `POST /admin/orders/pause` / `POST /admin/orders/resume` e
invalida `['store-status']`. Una falla se muestra en el bloque, no se traga.

**2. Horarios de atención.** Un único formulario con las siete filas de la
semana, de lunes a domingo:

```
┌─ Horarios de atención ───────────────────────────────────────┐
│                                                              │
│   Lunes      [ Cerrado ▾ ]                                   │
│   Martes     [ Abierto ▾ ]   19:30  →  00:30                 │
│                              cierra a las 00:30 del miércoles│
│   Miércoles  [ Abierto ▾ ]   19:30  →  00:30                 │
│   …                                                          │
│   Domingo    [ Abierto ▾ ]   19:00  →  23:30                 │
│                                                              │
│   Cambios sin guardar                      [ Guardar ]       │
└──────────────────────────────────────────────────────────────┘
```

- Estado inicial: `GET /admin/business-hours` (**endpoint nuevo**, ver
  abajo). Un día sin fila es un día **cerrado**.
- Guardar manda `PUT /admin/business-hours` con el set completo de los días
  abiertos (los cerrados simplemente no van en el array), e invalida
  también `['store-status']` porque el horario cambia el `open` público.
- **Cuando la lectura del horario vigente falla o todavía está cargando, el
  editor no se habilita.** Muestra el error con un "Reintentar". Guardar
  desde un estado desconocido borraría el horario real (es un reemplazo
  total, no un patch): es el anti-objetivo de arriba y es un requisito, no
  una preferencia.
- Validación antes de mandar, con el mensaje al lado de la fila:
  - un día abierto exige las dos horas;
  - **hora de cierre igual a la de apertura se rechaza** ("la hora de cierre
    no puede ser igual a la de apertura"). Por la semántica del backend
    (`close <= open` significa que cruza la medianoche) serían 24 horas
    abiertas, que es casi siempre un error de tipeo y no hay forma de
    distinguirlo de la intención. Llamada mía.
  - cierre **menor** que apertura es válido y se etiqueta como lo que es:
    "cierra a las HH:MM del <día siguiente>".
- Las horas se mandan como `HH:MM` (el backend acepta `HH:MM` y `HH:MM:SS`),
  y se leen tolerando las dos, porque la columna `time` de Postgres devuelve
  `HH:MM:SS`.

**3. Monto mínimo de pedido.** Un campo en pesos (es-AR), que se guarda con
`PATCH /admin/store-settings` (`minOrderAmountCents`). Vacío o `0` se
muestra como "sin mínimo", que es lo que el backend hace con `0`.

**4. Configuración del día comercial (solo lectura).** Zona horaria y hora
de corte, con una línea que explica qué afectan:

```
┌─ Día comercial ──────────────────────────────────────────────┐
│   Zona horaria            America/Argentina/Buenos_Aires      │
│   El día comercial corta a las  06:00                         │
│                                                               │
│   De esto dependen los reportes de Finanzas y Marketing:      │
│   un pedido de las 02:00 cuenta en el día anterior. No se     │
│   cambia desde acá para no desfasar reportes ya generados.    │
└───────────────────────────────────────────────────────────────┘
```

### Pestaña "Zonas de entrega"

Mapa a la izquierda con **todas** las zonas dibujadas a la vez (activas
sólidas, inactivas tenues), lista a la derecha:

```
┌─ Zonas de entrega ───────────────────────────┬───────────────────────┐
│                                              │  [ + Nueva zona ]     │
│            ╭──────────╮                      │                       │
│           ╱  Centro    ╲                     │  Centro               │
│          │              │                    │  $ 800 · 20–35 min    │
│          ╰───╮      ╭───╯                    │  Activa               │
│              │ Rawson                        │                       │
│              ╰──────────╮                    │  Rawson               │
│                          ╲                   │  $ 1.200 · 30–45 min  │
│                                              │  Activa               │
│                                              │                       │
│                                              │  Chimbas              │
│                                              │  $ 1.500 · 35–50 min  │
│                                              │  Inactiva             │
└──────────────────────────────────────────────┴───────────────────────┘
```

- Lista: `GET /admin/zones`. Cada fila muestra nombre, costo de envío
  (es-AR), rango de ETA y estado. Clickear una fila resalta su polígono y
  encuadra el mapa en ella; clickear "Editar" abre el editor.
- Ver todas juntas es deliberado: así se ven los **solapamientos**, que el
  backend resuelve cobrando el envío más barato de las zonas que cubren al
  cliente. La interfaz los hace visibles pero no los bloquea.
- Encuadre inicial: los límites de las zonas existentes. Si no hay ninguna,
  el centro de la ciudad de San Juan con zoom de ciudad, como constante con
  comentario — `store_settings` no tiene coordenadas del local y no se
  inventa una columna.

**Editor de zona** (alta y edición, mismo componente):

```
┌─ Nueva zona ─────────────────────────────────────────────────┐
│                                                              │
│   [ mapa en modo dibujo: clickear para marcar los vértices ] │
│                                                              │
│   Nombre            [ Santa Lucía                         ]  │
│   Costo de envío    [ $ 1.000                             ]  │
│   Tiempo estimado   [ 25 ] a [ 40 ] minutos                  │
│   [x] Activa                                                 │
│                                                              │
│                                   [ Cancelar ]  [ Guardar ]  │
└──────────────────────────────────────────────────────────────┘
```

- Alta: `DrawingManager` en modo polígono; el admin marca los vértices y al
  cerrar el polígono queda editable (vértices arrastrables). Edición: el
  polígono existente se carga como `google.maps.Polygon` editable.
- **Validación local antes de mandar**, porque un polígono roto rompe la
  resolución de zona para todos los clientes:
  - mínimo 3 vértices distintos;
  - sin autointersecciones — chequeo de intersección entre segmentos no
    adyacentes, O(n²), que para una decena de vértices es gratis y es una
    función pura testeable sin mapa;
  - `etaMin <= etaMax` y costo entero ≥ 0 (espejo de lo que valida el
    backend).
  Si aun así el backend responde 400, su mensaje se muestra junto al mapa.
- El anillo se cierra al serializar: Google devuelve el camino abierto, la
  conversión repite el primer punto al final.
- **La conversión vive en un solo lugar**, como par de funciones puras con
  tests propios: `pathToWkt(path) → "POLYGON((lng lat, …))"` y
  `wktToPath(wkt) → LatLng[]`. El orden `lng lat` y el cierre del anillo se
  afirman explícitamente en los tests: invertir el orden pondría todas las
  zonas de San Juan en el océano Índico sin que nada falle ruidosamente.
- Desactivar: `DELETE /admin/zones/:id`, que es una **baja lógica**
  (`active = false`), con un panel de confirmación que lo dice así: la zona
  deja de resolverse para pedidos nuevos, las direcciones que ya la
  referencian siguen apuntándola. Reactivar: `PATCH :id` con
  `active: true`.
- Una zona editada sin tocar el polígono **no reenvía `polygon`**: el
  backend solo re-valida la geometría cuando el body la trae
  (`if (body.polygon !== undefined)`), así que omitirla evita trabajo
  innecesario de PostGIS. Mismo patrón que el `itemsTouched` del editor de
  combos de Marketing.

**Si el mapa no carga** (falta la API key, el script falla, se acabó la
cuota): el bloque del mapa muestra un error explícito y la lista **sigue
siendo usable** — se ven las zonas con su costo, ETA y estado, se puede
activar/desactivar, y se puede editar nombre, costo y ETA (el `PATCH` sin
`polygon` funciona). Lo único que se bloquea es dibujar o redibujar una
forma. **Nunca** se cae a una caja de texto WKT: el spec ya rechazó escribir
polígonos a mano, y un WKT mal tipeado es exactamente el daño que se está
evitando.

### Pestaña "Personal"

```
┌─ Personal habilitado ────────────────────────────────────────┐
│                                        [ + Invitar ]         │
│                                                              │
│   Email                  Rol      Estado    Invitado por     │
│   ─────────────────────────────────────────────────────────  │
│   dueño@pizzeria.com     Admin    Activo    —          (vos) │
│   caja@pizzeria.com      Staff    Activo    dueño@…          │
│   juan@gmail.com         Rider    Activo    dueño@…          │
│   exempleado@gmail.com   Staff    Inactivo  dueño@…          │
└──────────────────────────────────────────────────────────────┘
```

- Lista: `GET /admin/staff-emails` (ordenada por fecha de alta, como ya lo
  hace el servicio). Columnas: email, rol, estado, quién lo invitó, fecha de
  alta en formato es-AR.
- Invitar: email + rol (`Admin`, `Staff` o `Repartidor` — nunca `customer`).
  El email se pasa a minúsculas antes de mandar y se chequea contra la lista
  ya cargada para avisar de un duplicado **antes** de mandar; si la lista
  estaba desactualizada, se muestra el 409 del backend.
- Por fila: activar/desactivar y **cambiar el rol** (`PATCH` extendido, ver
  abajo).
- La copia tiene que decir tres cosas que el sistema sí hace y que no son
  obvias:
  - dar de baja **corta el acceso en el próximo request**, no cuando vence
    el token (`RolesGuard` revalida contra esta lista en cada llamada);
  - **invitar no le avisa a nadie.** No hay infraestructura de mail en el
    backend: `POST /admin/staff-emails` solo inserta la fila. Hay que avisarle
    a la persona por fuera, y tiene que entrar con Google **con ese mismo
    email**. Un botón que dice "Invitar" sin esta aclaración promete algo que
    el sistema no hace;
  - invitar a alguien como **Repartidor** le da acceso de login, pero
    **no** se lo puede asignar a un pedido hasta crear su ficha de
    repartidor (vehículo, disponibilidad; `POST /admin/riders`), que no se
    maneja desde esta pantalla.
- **Candado contra dejarse afuera:** la interfaz no deja desactivar el
  propio email del admin logueado ni cambiarse el propio rol, y explica por
  qué. El backend no lo impide (ver "Limitaciones conocidas"), así que es
  una barrera de interfaz, pero es la que evita el único error de esta
  pantalla que no se puede deshacer desde la pantalla misma.

### Huecos del backend que hay que tapar (cinco cambios chicos)

Mismo criterio que el plan de Marketing: lo mínimo para que la pantalla no
nazca muerta, nada más.

1. **`GET /admin/business-hours`** — hoy **no existe**: `StoreAdminController`
   solo tiene el `PUT` que reemplaza el set completo, y
   `GET /store/status` no devuelve las franjas. Sin esto no hay forma de
   mostrar el horario vigente, y por lo tanto no hay forma segura de
   editarlo. Devuelve el mismo `AdminBusinessHoursDto[]` que ya devuelve el
   `PUT`, ordenado por `day_of_week`. Admin-only, como el resto del
   controller.
2. **Validación y duplicado en `POST /admin/staff-emails`** — hoy
   `StaffWhitelistService.create` inserta sin chequear nada: un email
   repetido rompe contra `UQ_staff_allowed_emails_email` como error crudo de
   Postgres (500), y un `role` que no sea del enum rompe contra el tipo de
   Postgres igual de feo. Queda: email con forma válida y rol en
   `{admin, staff, rider}` → si no, 400; email ya existente → 409 con un
   mensaje claro.
3. **Pausar pedidos pasa a ser solo de admin.** Resuelve la "Decisión
   pendiente del dueño" del spec del dashboard, a favor del spec padre.
   **Es decisión del dueño, tomada el 2026-12-24**, no del autor de este
   doc: el spec del dashboard la había dejado abierta por ser de negocio y
   no técnica. Se saca el `@Roles(UserRole.ADMIN, UserRole.STAFF)` de
   `pause`/`resume`
   en `store-admin.controller.ts` (el controller ya es admin-only a nivel de
   clase), y en el dashboard `CAN_TOGGLE_ACCEPTING` de
   `components/kitchen/kitchen-header.tsx` pasa a `['admin']`, con su
   comentario y su test actualizados. El botón desaparece de modo cocina
   para `staff`; el estado del local se sigue viendo.
4. **`PATCH /admin/staff-emails/:email` acepta `role` además de `active`.**
   Hoy solo se puede activar/desactivar: un email invitado con el rol
   equivocado no tiene arreglo, porque volver a crearlo choca con el índice
   único. Mismo filtro de rol que el punto 2 (nunca `customer`).
5. **`RolesGuard` tiene que hacer valer el rol vigente, no el del token.**
   Hoy no lo hace, y el punto 4 sin esto sería una promesa vacía. El guard
   compara los roles exigidos contra `payload.role` —el rol **congelado en
   el JWT al momento del login**— y después consulta el rol vigente en la
   lista blanca… para tirarlo a la basura: solo chequea que no sea `null`
   (`backend/src/common/roles.guard.ts:60-68`). Es decir: dar de baja corta
   el acceso en el acto (eso sí funciona), pero **bajar a un admin a staff
   lo deja con permisos de admin hasta 12 horas**, lo que dure su token.
   Queda:
   - el chequeo de roles exigidos usa `currentRole` (el de la lista blanca)
     para todo lo que no sea `customer`;
   - `request.user` se arma con ese rol vigente, no con el del token, para
     que ningún controller que lea `request.user.role` vea uno viejo;
   - tests e2e propios del caso que hoy falla: token emitido como `admin`,
     fila cambiada a `staff`, siguiente request a un endpoint admin-only →
     403; y el inverso, promoción a `admin` que pasa a funcionar sin volver
     a loguearse.

   **Decisión del dueño, 2026-12-24.** Es el cambio de mayor alcance del
   plan: toca el chequeo de permisos de todos los endpoints. El riesgo real
   está acotado —cuando el rol del token y el de la lista coinciden, que es
   el caso normal, el comportamiento es idéntico; solo cambia cuando
   difieren, que es justo el caso que se quiere arreglar— pero es el punto
   donde la suite de backend tiene que quedar verde sin excepciones.

Ninguno toca lógica de plata ni de pedidos.

### Rama base

El worktree de ejecución sale de **`main`**, que ya tiene Marketing
mergeado (`c818141`) y los tokens de vidrio de `dashboard/styles/tokens.css`
con los helpers de `lib/ui/surface.ts`. Todo lo que este doc nombra "igual
que Marketing" existe y se puede leer ahí. El plan de Finanzas está en pausa
y **no** es prerrequisito de esta pantalla.

## Lo que decide el builder

- Organización de archivos y componentes dentro de las convenciones ya
  establecidas (`lib/config/…`, `components/config/…`).
- Claves exactas de React Query, salvo `['store-status']`, que está fijada
  por el encabezado de cocina.
- Qué librería de carga usa para el script de Google Maps
  (`@googlemaps/js-api-loader` es la recomendación) y cómo aísla el mapa
  para que el resto sea testeable en jsdom: el mapa en un componente propio
  que los tests mockean, y toda la validación y serialización en módulos
  puros con tests unitarios.
- El widget de hora (nativo `input type="time"` o uno propio) y el de
  selección de rol.
- Cómo encuadra y resalta el polígono seleccionado, más allá de que lo haga.
- Organización de los archivos de test.

## Limitaciones conocidas

1. **Una sola franja de horario por día.** Por diseño del backend, decidido
   con el dueño. Si alguna vez hace falta horario partido, es un cambio de
   esquema (sacar el índice único por día) más un cambio de este editor.
2. **Zona horaria y hora de corte no editables.** Decisión del dueño; se
   cambian a mano en la base.
3. **El candado contra dejarse afuera es solo de interfaz.** El backend
   sigue aceptando que un admin se desactive a sí mismo o se baje el rol —
   y con el hueco 5 arreglado, eso lo deja afuera **en el request
   siguiente**, no al próximo login, así que el candado importa más, no
   menos.
   Cerrarlo de verdad es un chequeo en `StaffAdminController` ("no podés
   modificar tu propia fila", o "no podés dejar cero admins activos"); no
   entra en este plan para no meter reglas nuevas de permisos en una
   pantalla de lectura/escritura simple, y queda anotado como candidato a
   una tanda posterior.
4. **Un `rider` invitado acá no se puede asignar a un pedido hasta tener su
   ficha de repartidor.** El backend la crea con `POST /admin/riders`, pero
   el dashboard no tiene pantalla para esa alta.
5. **Zonas superpuestas no se bloquean.** Se ven en el mapa; el backend
   desempata cobrando el envío más barato.
6. **Google Maps cuesta plata por carga de mapa** y la key es pública. Hay
   que restringirla por referrer HTTP en la consola de Google Cloud. Si la
   key falta, la pestaña de zonas degrada a lista sin mapa, no se rompe.
7. **No hay historial de cambios de configuración.** Quién cambió el horario
   o el costo de envío, y cuándo, no queda registrado en ningún lado
   (`store_settings`, `business_hours` y `delivery_zones` no tienen columnas
   de auditoría). Fuera de alcance; se nombra para que no se asuma que
   existe.

## Criterio de aceptación

1. `/configuracion` carga para `admin` con sus tres pestañas; para `staff`
   el gate la rechaza igual que `/stock` y `/marketing`.
2. "Estado ahora" distingue las cuatro combinaciones de horario × pausa con
   texto propio, y pausar/reanudar se refleja sin recargar, también en el
   encabezado de cocina (misma clave de query).
3. El editor de horarios muestra el horario vigente leído del backend, y
   **no se habilita** mientras esa lectura esté cargando o haya fallado.
4. Guardar horarios reemplaza el set completo; un día marcado cerrado
   desaparece del backend; una franja que cruza la medianoche se guarda y se
   vuelve a leer igual, y se etiqueta como "cierra a las HH:MM del día
   siguiente".
5. Cierre igual a apertura se rechaza en la interfaz, con el mensaje en la
   fila correspondiente.
6. El monto mínimo se guarda en centavos enteros y se muestra en es-AR;
   `0` se lee como "sin mínimo".
7. Zona horaria y hora de corte se muestran y no se pueden editar.
8. *(verificación manual, pendiente de la API key)* El mapa de zonas dibuja
   todas las zonas (activas e inactivas, distinguibles) y encuadra las
   existentes al abrir.
9. *(verificación manual, pendiente de la API key)* Se puede crear una zona
   dibujando su polígono, con nombre, costo y ETA, y al recargar la página la
   zona vuelve con la misma forma. Lo que sí se verifica siempre: las
   funciones de conversión WKT↔path tienen tests que afirman el orden
   `lng lat` y el cierre del anillo, ida y vuelta.
10. *(verificación manual, pendiente de la API key)* Un polígono con menos de
    3 vértices o con autointersección se rechaza en la interfaz, con el
    mensaje junto al mapa, sin llegar al backend; si el backend igual rechaza
    uno, su mensaje se muestra ahí mismo. La validación en sí (vértices
    mínimos, autointersección) sí se verifica con tests unitarios.
11. Editar solo el costo o el ETA de una zona no reenvía `polygon`.
12. Desactivar una zona la deja inactiva (no borrada) y el panel de
    confirmación dice eso; reactivarla funciona.
13. Si el mapa no carga, la lista de zonas sigue siendo legible y se puede
    activar/desactivar y editar costo/ETA/nombre; dibujar queda bloqueado
    con un mensaje claro, y no aparece ninguna caja de texto WKT.
14. Se puede invitar un email nuevo con rol admin/staff/repartidor; un email
    repetido se avisa antes de mandar y, si la lista estaba vieja, el 409 del
    backend se muestra como tal y no como una falla genérica.
15. Se puede cambiar el rol y el estado de una fila existente; la interfaz no
    deja desactivar ni cambiar de rol la fila del propio admin logueado, y
    explica por qué.
16. La pantalla dice explícitamente que dar de baja corta el acceso de
    inmediato, que invitar no le avisa a nadie (hay que decírselo aparte y
    tiene que entrar con Google con ese mismo email), y que un repartidor
    invitado no se puede asignar a un pedido hasta tener su ficha de
    repartidor.
17. Un cambio de rol surte efecto en el request siguiente, sin volver a
    loguearse, con tests e2e que lo prueban en las dos direcciones (admin →
    staff queda sin acceso admin; staff → admin lo gana).
18. Suite de backend y suite de dashboard en verde, incluidos los tests de
    `kitchen-header` actualizados por el cambio de permiso de pausa y los
    tests existentes que tocan `RolesGuard`.
19. Sin hex crudos: todo color sale de los tokens; contraste de los pares de
    texto/fondo nuevos verificado contra el color compuesto real (las
    superficies de vidrio tienen alfa), como se hizo en Marketing.

## Resultados de la verificación (Task 17, 2026-12-24)

### Paso 1: suites completas

```
cd backend && npx jest --maxWorkers=1
```
**Corrida propia de esta sesión: 61/61 suites verdes, 650/650 tests
verdes.** Un `console.error` de `test/payments-webhook.e2e-spec.ts` en el
log ("Mercado Pago respondió 500 en /v1/payments/mp-pay-falla") es parte
del propio test, que simula esa falla a propósito — la suite completa,
incluido ese archivo, pasó (`PASS test/payments-webhook.e2e-spec.ts`).

**Corrección post-commit, verificada por el controlador y confirmada acá
mismo:** dos corridas independientes de la suite completa hechas por el
controlador después de este commit dieron **648/650** las dos veces, con
los mismos 2 tests fallando siempre en `test/stock-consumption.e2e-spec.ts`
("el consumo congela el costo del insumo al aceptar el pedido" y "cambiar
el costo del insumo no mueve el costo ya congelado" — ambos esperan
`unit_cost_cents = 1200` y reciben `0`). Se reprodujo acá: corriendo los
cuatro specs del módulo de inventario juntos
(`inventory-admin-screen`, `migrations-stock`, `stock-consumption`,
`stock-movements`), fallan esos mismos 2 tests; corriendo
`stock-consumption.e2e-spec.ts` solo, **a veces pasa 21/21 y a veces falla
con esos mismos 2 tests** (reproducido una vez cada caso en esta sesión) —
es decir, **flaky de verdad**, no una contaminación 100% determinística
entre archivos. En cualquiera de los dos escenarios, los otros tres specs
de inventario (`inventory-admin-screen`, `migrations-stock`,
`stock-movements`) pasan siempre, y ningún archivo de `store`, `business-
hours`, `zones` ni `staff` (los módulos que toca este plan) participa en la
corrida que falla. **Preexistente y fuera de alcance de este plan, no se
arregla acá** — mismo criterio que el resto de fallas ajenas anotadas
durante esta ejecución (p. ej. el aviso de `app/layout.tsx` de tareas
anteriores): el número real a registrar para este plan es **648-650/650**,
según la corrida, nunca una regresión de horarios/zonas/personal/estado del
local.

```
cd dashboard && npx vitest run
```
**70/70 archivos de test verdes, 631/631 tests verdes.** Sin reintentos.

### Paso 2: contraste sobre el color compuesto real

**Qué hay detrás de una tarjeta de Configuración, en el render real.** La
pantalla no usa `theme-ops-light` (confirmado en `page.tsx`: comentario
explícito "SIN `theme-ops-light`" — Configuración es Sistema, no
Operación), así que corre con el tema oscuro único de `:root` en
`tokens.css`, exactamente igual que Marketing. El `<body>` pinta
`--gradient-ambient` + `--glow-ambient` (`globals.css`), pero el wrapper de
la propia pantalla (`dashboard/app/(shell)/configuracion/page.tsx`, línea
98: `<div className="flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">`)
es **opaco y plano** (`--color-bg: #0f1009`, sin alfa) y tapa ese degradado
por completo — mismo patrón que `marketing/page.tsx`. Como el fondo
inmediato es un color plano (no degradado, no textura), la composición es
un alpha blend directo por canal: `resultado = alfa·fg + (1-alfa)·bg`.

**Capas compuestas, en orden** (mismos tokens que Marketing — los valores
de `tokens.css` no cambiaron en este plan, así que los compuestos dan
idéntico resultado numérico):

1. `SURFACE_RAISED` (`#242819e6`, alfa `0xe6=230/255=0.901961`) sobre el
   fondo plano de la página (`#0f1009` → rgb(15,16,9)):
   - R: `0.901961×36 + 0.098039×15 = 32.4706 + 1.4706 = 33.94 ≈ 34`
   - G: `0.901961×40 + 0.098039×16 = 36.0784 + 1.5686 = 37.65 ≈ 38`
   - B: `0.901961×25 + 0.098039×9 = 22.5490 + 0.8824 = 23.43 ≈ 23`
   - **B = rgb(34, 38, 23)** — el fondo real de toda tarjeta `SURFACE_RAISED`
     nueva de esta pantalla: `store-status-card.tsx`, `hours-editor.tsx`,
     `general-settings.tsx`, `zone-list.tsx`, `zone-map.tsx`,
     `zone-editor.tsx` (el panel del diálogo) y las tres secciones de
     `staff-tab.tsx`.
2. `--surface-scrim` (`#0a0c06b3`, alfa `0xb3=179/255=0.701961`) sobre el
   mismo fondo plano, para el telón del diálogo de `ZoneEditor`
   (`zone-editor.tsx`, el `<div className="fixed inset-0 ... bg-[color:var(--surface-scrim)]">`):
   - R: `0.701961×10 + 0.298039×15 = 7.02 + 4.47 = 11.49 ≈ 11`
   - G: `0.701961×12 + 0.298039×16 = 8.42 + 4.77 = 13.19 ≈ 13`
   - B: `0.701961×6 + 0.298039×9 = 4.21 + 2.68 = 6.89 ≈ 7`
   - Scrim compuesto = rgb(11, 13, 7). El panel `SURFACE_RAISED` del
     diálogo compone sobre ESE scrim, no sobre la página directa:
     R `0.901961×36+0.098039×11=32.47+1.08=33.55≈34`,
     G `0.901961×40+0.098039×13=36.08+1.27=37.35≈37`,
     B `0.901961×25+0.098039×7=22.55+0.69=23.24≈23` →
     **H = rgb(34, 37, 23)**, indistinguible de B para esta medición (la
     diferencia del scrim contra un fondo ya casi negro es mínima). Se usa
     H≈B en la tabla de abajo.
3. Los colores "-soft" (badges, panel de confirmación de "Desactivar") se
   componen sobre B, no sobre la página directa — están dentro de la
   tarjeta `SURFACE_RAISED`:
   - `--color-success-soft` (`#6fd09a24`, alfa `36/255=0.141176`) sobre
     B(34,38,23): R `0.141176×111+0.858824×34=15.67+29.20=44.87≈45`;
     G `0.141176×208+0.858824×38=29.36+32.64=62.00≈62`;
     B `0.141176×154+0.858824×23=21.74+19.75=41.49≈41` →
     **D = rgb(45, 62, 41)** (badge "Activa"/"Activo").
   - `--color-danger-soft` (`#f48a8024`) sobre B: R
     `0.141176×244+0.858824×34=34.45+29.20=63.65≈64`;
     G `0.141176×138+0.858824×38=19.48+32.64=52.12≈52`;
     B `0.141176×128+0.858824×23=18.07+19.75=37.82≈38` →
     **C = rgb(64, 52, 38)** (badge "Inactiva"/"Inactivo",
     `BUTTON_DANGER`, panel de confirmación).
   - `--color-card-overlay-soft` (`#ffffff0f`, alfa `15/255=0.058824`)
     sobre B: R `0.058824×255+0.941176×34=15.0+32.0=47.0`;
     G `0.058824×255+0.941176×38=15.0+35.76=50.76≈51`;
     B `0.058824×255+0.941176×23=15.0+21.65=36.65≈37` →
     **F = rgb(47, 51, 37)** (fondo de `TEXT_INPUT`/`BUTTON_SECONDARY`,
     reusados sin cambios de `components/stock/movement-form.tsx`).

**Luminancia relativa (WCAG 2.1):** por canal, `s=c/255`; si `s≤0.03928`
→ `lin=s/12.92`, si no → `lin=((s+0.055)/1.055)^2.4`;
`L=0.2126·R+0.7152·G+0.0722·B`.

**Arritmética completa, tres pares representativos:**

1. **Texto principal sobre `SURFACE_RAISED`** (encabezados "Estado ahora",
   "Horario de atención", "Configuración general", "Zonas de entrega",
   "Antes de invitar", valores de campo, etc. — el par más repetido de
   todo el plan): fg `--color-text-primary` `#f6eef0` = rgb(246,238,240).
   - `lin_R`: `s=246/255=0.964706`; `(0.964706+0.055)/1.055=0.966618`;
     `0.966618^2.4=0.921746`
   - `lin_G`: `s=238/255=0.933333`; `(0.933333+0.055)/1.055=0.936995`;
     `0.936995^2.4=0.855417`
   - `lin_B`: `s=240/255=0.941176`; `(0.941176+0.055)/1.055=0.944243`;
     `0.944243^2.4=0.871369`
   - `L(texto) = 0.2126×0.921746 + 0.7152×0.855417 + 0.0722×0.871369
     = 0.195979 + 0.611754 + 0.062913 = 0.870646`
   - `L(B) = 0.2126×0.016012 + 0.7152×0.019402 + 0.0722×0.008572
     = 0.003404 + 0.013875 + 0.000619 = 0.017898`
   - `CR = (0.870646+0.05)/(0.017898+0.05) = 0.920646/0.067898 = `
     **13.56:1** → PASS.
2. **Pestaña inactiva del tablist, directo sobre la página** (sin tarjeta
   de por medio — único par nuevo que no vive dentro de un `SURFACE_RAISED`):
   fg `--color-text-muted` `#bba9ae` = rgb(187,169,174), bg = página plana
   rgb(15,16,9).
   - `lin` de página: R `s=15/255=0.058824`; `(0.058824+0.055)/1.055=0.107880`;
     `0.107880^2.4=0.004783`. G `s=16/255=0.062745`;
     `(0.062745+0.055)/1.055=0.111607`; `0.111607^2.4=0.005186`. B
     `s=9/255=0.035294 ≤ 0.03928` → `lin=0.035294/12.92=0.002732`.
   - `L(página) = 0.2126×0.004783+0.7152×0.005186+0.0722×0.002732
     = 0.001017+0.003709+0.000197 = 0.004923`
   - `L(texto muted)`: con `lin_R(187)=0.4969`, `lin_G(169)=0.3968`,
     `lin_B(174)=0.4233` (mismos valores de canal que ya midió Marketing
     para este mismo tono): `L = 0.2126×0.4969+0.7152×0.3968+0.0722×0.4233
     = 0.105641+0.283790+0.030562 = 0.419993`
   - `CR = (0.419993+0.05)/(0.004923+0.05) = 0.469993/0.054923 = `
     **8.56:1** → PASS.
3. **Badge "Activa"/"Activo"** (dos capas: "-soft" sobre `SURFACE_RAISED`,
   después el texto sobre eso): fg `--color-success` `#6fd09a` sobre D
   `rgb(45,62,41)` (compuesto en el punto 3 de arriba).
   - `lin` de D: R `s=45/255=0.176471`; `(0.176471+0.055)/1.055=0.219432`;
     `0.219432^2.4=0.026256`. G `s=62/255=0.243137`;
     `(0.243137+0.055)/1.055=0.282689`; `0.282689^2.4=0.048383`. B
     `s=41/255=0.160784`; `(0.160784+0.055)/1.055=0.204536`;
     `0.204536^2.4=0.022189`.
   - `L(D) = 0.2126×0.026256+0.7152×0.048383+0.0722×0.022189
     = 0.005583+0.034603+0.001602 = 0.041788`
   - `L(texto success #6fd09a)`: con `lin_R(111)=0.1590`, `lin_G(208)=0.6308`,
     `lin_B(154)=0.3231`: `L = 0.2126×0.1590+0.7152×0.6308+0.0722×0.3231
     = 0.033803+0.451204+0.023328 = 0.508335`
   - `CR = (0.508335+0.05)/(0.041788+0.05) = 0.558335/0.091788 = `
     **6.08:1** → PASS.

**Tabla completa** (todos los pares de texto/fondo que aparecen en el
código fuente nuevo de Tasks 9-16 — `store-status-card.tsx`,
`hours-editor.tsx`, `general-settings.tsx`, `zone-list.tsx`,
`zone-map.tsx`, `zone-editor.tsx`, `staff-tab.tsx`, y el `page.tsx`/
`layout` propios de `/configuracion`):

| Par (ubicación) | Texto (fg) | Fondo (bg) → compuesto | Ratio | Resultado |
|---|---|---|---|---|
| Encabezados de sección, labels, valores de "Día comercial", texto de botón "Pausar/Reanudar" — todos los componentes nuevos — **nuevo** | `--color-text-primary` `#f6eef0` | `SURFACE_RAISED` → B rgb(34,38,23) | **13.56:1** | PASS |
| Título "Configuración" (h1) y pestaña activa del tablist — `page.tsx` — **nuevo** | `--color-text-primary` `#f6eef0` | página plana `--color-bg` rgb(15,16,9) | **16.76:1** | PASS |
| Texto secundario: detalle de "Estado ahora", "Cargando…", fila de zona/staff (costo·ETA, "Invitado por…"), explicación del día comercial — **nuevo** | `--color-text-secondary` `#ddd0d4` | `SURFACE_RAISED` → B | **10.35:1** | PASS |
| Estado vacío ("Todavía no hay ninguna zona de entrega.", "Todavía no hay nadie invitado.") — `zone-list.tsx`, `staff-tab.tsx` — **nuevo** | `--color-text-muted` `#bba9ae` | `SURFACE_RAISED` → B | **6.92:1** | PASS |
| Pestaña inactiva del tablist (Local/Zonas/Personal no seleccionada) — `page.tsx` — **nuevo** | `--color-text-muted` `#bba9ae` | página plana `--color-bg` rgb(15,16,9) | **8.56:1** | PASS |
| Mensajes `role="alert"`: horario/config. que no cargó, error de guardado, error de fila, validación de nombre/costo/ETA/forma del polígono, 409 de email duplicado — en TODOS los componentes nuevos — **nuevo** | `--color-danger` `#f48a80` | `SURFACE_RAISED` → B (panel del diálogo: H≈B) | **6.48:1** | PASS |
| "Cambios sin guardar" — `hours-editor.tsx`, `general-settings.tsx` — **nuevo** | `--color-warning` `#ecbb62` | `SURFACE_RAISED` → B | **8.73:1** | PASS |
| Badge "Activa"/"Activo" — `zone-list.tsx`, `staff-tab.tsx` — **nuevo** (mismo par de tokens que ya usa Marketing, recalculado acá porque es un archivo nuevo) | `--color-success` `#6fd09a` | `--color-success-soft` sobre `SURFACE_RAISED` → D rgb(45,62,41) | **6.08:1** | PASS |
| Badge "Inactiva"/"Inactivo", texto de `BUTTON_DANGER` ("Desactivar"/"Reactivar"/"Confirmar"), texto del panel de confirmación — `zone-list.tsx`, `staff-tab.tsx` | `--color-danger` `#f48a80` | `--color-danger-soft` sobre `SURFACE_RAISED` → C rgb(64,52,38) | **5.06:1** | PASS — **preexistente**: mismo patrón de `BUTTON_DANGER`/badges de `catalog-tab.tsx` (Marketing), reusado tal cual acá; no se tocó en este plan |
| Texto de `TEXT_INPUT` y de `BUTTON_SECONDARY` ("Editar", "Cancelar", "Volver", "Reintentar") — todos los formularios nuevos | `--color-text-primary` `#f6eef0` | `--color-card-overlay-soft` sobre `SURFACE_RAISED` → F rgb(47,51,37) | **11.36:1** | PASS — **componente reusado**, no nuevo: mismas constantes `BUTTON_BASE`/`TEXT_INPUT` de `components/stock/movement-form.tsx` que ya usa Marketing en tema oscuro |

**Chequeo de hex crudo:** `grep` sobre `dashboard/components/config/` solo
encuentra tres literales hexadecimales, los tres en `zone-map.tsx`
(`ZONE_COLOR = '#2563eb'`, `HIGHLIGHTED_ZONE_COLOR = '#f97316'`,
`DRAFT_COLOR = '#16a34a'`). No son clases de Tailwind ni CSS del
dashboard: son valores de `strokeColor`/`fillColor` que la librería de
Google Maps pide como string, dibujados por Maps dentro de su propio
`<canvas>`/`<svg>` de tiles — no hay ninguna variable CSS del proyecto que
pueda llegar ahí. El criterio 19 ("sin hex crudos") es sobre el CSS/
Tailwind del dashboard, que cumple sin excepciones; estos tres colores del
mapa quedan anotados en la lista de verificación pendiente de abajo, junto
con el resto de lo que depende de una key real.

**Resumen:** 10 pares medidos (más el caso del diálogo de `ZoneEditor`,
que compone igual por la equivalencia H≈B). Los 10 pasan AA (≥4.5:1 para
texto normal), entre 5.06:1 y 16.76:1. Ninguno es una falla nueva de este
plan. Uno (badge/`BUTTON_DANGER` en rojo) usa un patrón de tokens heredado
de Marketing que ya pasaba igual ahí (5.06:1) y no se tocó acá. Uno
(`TEXT_INPUT`/`BUTTON_SECONDARY`) es literalmente el mismo componente
reusado de Stock, sin cambios.

### Paso 3: lo que queda como verificación manual pendiente del dueño

Los criterios de aceptación **8, 9 y 10** de este doc — dibujar las zonas
sobre un mapa real, crear una zona y que vuelva con la misma forma al
recargar, y el rechazo visual de un polígono inválido — **no se pudieron
verificar en esta sesión ni en ninguna de las anteriores de este plan**:
requieren una API key real de *Maps JavaScript API*, que no existe en este
repositorio ni en sus `.env.example`. Lo que sí está verificado sin la key
(criterio 13, y las partes puras de 9 y 10): la pantalla se degrada a lista
sin mapa cuando `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` falta, con un mensaje
claro y sin ninguna caja de texto WKT; y `pathToWkt`/`wktToPath`
(`lib/config/polygon.ts`) tienen tests propios que afirman el orden
`lng lat` y el cierre del anillo, ida y vuelta, igual que
`validateZoneShape` (mínimo de vértices, autointersección) — todo contra
mocks de `@googlemaps/js-api-loader`, nunca contra la API real.

**Pasos exactos para el dueño, el día que genere la key:**

1. Entrar a [Google Cloud Console](https://console.cloud.google.com/) con
   la cuenta de Google Cloud con facturación que ya paga el login del
   proyecto ("ya pago en el proyecto" se refería a esa cuenta, no a una
   integración de mapas ya existente — no se encontró ninguna).
2. Habilitar la **Maps JavaScript API** para ese proyecto de Google Cloud
   (API & Services → Library → buscar "Maps JavaScript API" → Enable).
3. Crear una API key nueva (API & Services → Credentials → Create
   Credentials → API key).
4. **Restringirla por referrer HTTP** antes de usarla en ningún lado (API
   & Services → Credentials → esa key → Application restrictions →
   "HTTP referrers (web sites)"), con los dominios reales del dashboard
   (ej. el dominio de producción y, si hace falta probarla antes, el de
   staging/preview). Es una key pública — viaja al navegador vía
   `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` — y sin esta restricción cualquiera
   que la vea en el código fuente del navegador puede usarla y facturarla
   a la cuenta del dueño.
5. Opcionalmente, limitarla además a la sola API habilitada en el paso 2
   (API restrictions → "Restrict key" → Maps JavaScript API), para que ni
   siquiera un referrer válido pueda usarla contra otra API de Google.
6. Poner esa key en `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, en el archivo de
   entorno del dashboard que corresponda (`.env.local` en desarrollo, la
   variable de entorno del hosting en producción).
7. Con la key puesta, probar en persona, como admin, los tres criterios
   pendientes: que el mapa dibuje todas las zonas existentes (activas
   sólidas, inactivas tenues) y encuadre sobre ellas al abrir la pestaña
   "Zonas de entrega" (criterio 8); crear una zona nueva clickeando sus
   vértices sobre el mapa, guardarla, recargar la página y confirmar que
   la forma vuelve igual (criterio 9); y que un polígono con menos de 3
   vértices o autointersectado se rechace en la interfaz misma, sin
   llegar a mandarse al backend (criterio 10).

**Mismo bloqueo, surgido durante la ejecución de este plan (Task 12) —
se extiende la lista de arriba con esto, no es una categoría aparte:**

8. **El flujo de dibujo por clicks.** El plan original pedía
   `DrawingManager` de la librería `drawing`; se descubrió durante la
   Task 12 que Google la retiró de la Maps JavaScript API (deprecada desde
   la versión 3.65, confirmado contra `@types/google.maps@3.67.1`, que ya
   no tipa ningún método de dibujo en esa clase). El reemplazo construido
   —cada click sobre el mapa agrega un vértice a un `Polygon` editable,
   que a partir del tercer punto ya es ajustable arrastrando sus propios
   vértices— es un diseño nuevo, no el que describía el plan, y solo se
   probó contra el mock de `@googlemaps/js-api-loader` de
   `zone-map.test.tsx`. Hace falta probarlo con la mano, con una key real,
   antes de darlo por bueno: cómo se siente clickear vértices uno por uno
   en un mapa real, si el polígono se arrastra con la fluidez esperada,
   si el tercer click cierra la forma de manera intuitiva.
9. **El encuadre (`fitBounds`) contra geometría real de San Juan.** Los
   tests de `zone-map.tsx` usan coordenadas sintéticas; falta confirmar
   que `fitBounds` encuadra de forma razonable zonas reales de la ciudad
   (zonas chicas superpuestas con otras grandes, por ejemplo) y no un zoom
   inútil o un recorte que corta zonas visualmente.
10. **Los colores elegidos para los polígonos** (`#2563eb` zona normal,
    `#f97316` zona resaltada, `#16a34a` polígono en borrador) contra el
    estilo real de las teselas de Google Maps — este componente no define
    ningún `styles` propio del mapa, así que corre con el estilo default
    de Google, nunca visto en este entorno. Falta confirmar que los tres
    se distinguen bien entre sí y contra calles/agua/parques reales.

Los tres puntos de arriba comparten la misma causa raíz que 8/9/10: sin
una API key real, nada de lo que toca la librería real de Google Maps se
pudo ver ni probar en este entorno — solo contra su mock.

### Paso 4: commit

Resultados escritos en esta sección y commiteados en el worktree
`dashboard-configuracion` (rama `worktree-dashboard-configuracion`).
