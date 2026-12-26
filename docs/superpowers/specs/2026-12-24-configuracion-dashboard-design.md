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
  da acceso de login como repartidor, pero **no** lo vuelve asignable a un
  pedido: la tabla `riders` (vehículo, disponibilidad) no tiene alta en
  ninguna parte del backend. Es un hueco ya anotado en el spec del
  dashboard; se documenta en pantalla, no se resuelve acá.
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
    todavía **no** se lo puede asignar a un pedido: falta el alta operativa
    de repartidores (vehículo, disponibilidad), que es otra pantalla.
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
4. **Un `rider` invitado acá todavía no se puede asignar a un pedido.** Falta
   el alta operativa de repartidores, hueco preexistente del backend.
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
    invitado todavía no se puede asignar a un pedido.
17. Un cambio de rol surte efecto en el request siguiente, sin volver a
    loguearse, con tests e2e que lo prueban en las dos direcciones (admin →
    staff queda sin acceso admin; staff → admin lo gana).
18. Suite de backend y suite de dashboard en verde, incluidos los tests de
    `kitchen-header` actualizados por el cambio de permiso de pausa y los
    tests existentes que tocan `RolesGuard`.
19. Sin hex crudos: todo color sale de los tokens; contraste de los pares de
    texto/fondo nuevos verificado contra el color compuesto real (las
    superficies de vidrio tienen alfa), como se hizo en Marketing.
