# Dashboard administrativo — Diseño

Fecha: 2026-12-14

Spec padre: `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

## Intención y por qué

El backend está completo —MVP y Fase 2— pero hoy nadie puede operarlo. La API
existe y funciona; lo que no existe es una interfaz humana. Sin dashboard el
dueño no puede cargar un producto, no puede ver un pedido entrar, no puede
pausar la toma de pedidos un sábado saturado, y no puede ver cuánto vendió.
Todo eso ya está construido del lado del servidor y es inalcanzable.

Este proyecto es la consola del negocio. Dos personas distintas la usan:

- **Cocina/caja (`staff`)**, parado, apurado, durante todo el turno. Necesita
  ver el pedido que entra en el instante en que entra, y moverlo por estados
  sin pensar. Es la única pantalla que mira.
- **El dueño (`admin`)**, sentado, fuera del rush. Carga catálogo, ajusta
  precios, revisa plata, arma promociones, configura zonas y horarios.

Son dos modos de uso tan distintos que el diseño los trata distinto, aunque
sea una sola aplicación.

## Objetivos

1. Cocina ve un pedido nuevo al instante, con una alerta imposible de ignorar,
   y lo mueve por estados con un toque.
2. El dueño carga y mantiene todo el catálogo —productos, tamaños, masas,
   ingredientes, grupos de modificadores, combos, fotos— sin tocar código ni
   la base de datos.
3. El dueño configura el local: horarios, zonas de entrega con su polígono y
   su costo de envío, pausa de pedidos, y los emails del personal habilitado.
4. El dueño ve la plata: reportes por período, gastos, comisión de la pasarela
   y costo de ingredientes.
5. El dueño maneja marketing: promociones por horario, cupones, combos y
   premios de fidelización.
6. Stock: existencias por ingrediente, carga de movimientos (compra, merma,
   ajuste) y alertas de mínimo.
7. Una sola aplicación sirve a los dos roles, y cada uno ve solo lo suyo.

## No-objetivos

- **Pantallas de repartidor.** Van en la app móvil; el backend ya tiene
  `rider/orders` esperándolas. En el dashboard, cocina/caja asigna repartidor
  y marca entregado, como en el MVP.
- **Comanda impresa.** Decisión explícita del dueño: la pantalla *es* la
  comanda. No hay botón de imprimir, ni formato de ticket, ni integración con
  térmica. Implica que haya una tablet o monitor en cocina durante el turno.
- **App móvil del cliente.** Proyecto aparte.
- **Editar un pedido ya creado.** El backend no lo soporta a propósito: un
  pedido es un snapshot congelado. Se acepta, se rechaza o se cancela.
- **Multi-sucursal.** Nada en el sistema tiene `store_id`.
- **Modo offline real** (cola local, sincronización diferida). Se maneja la
  desconexión mostrándola, no disimulándola — ver "Cuando se cae la conexión".
- **Tema claro.** Solo oscuro. El demo que sirvió de referencia tiene toggle;
  acá es una cosa menos que mantener y la cocina está siempre en la misma
  condición de luz. (Decisión mía.)

## Anti-objetivos

Lo que haría fracasar esto aunque funcione:

- **Que cocina se pierda un pedido.** Es el anti-objetivo del spec padre y acá
  se vuelve concreto: si la alerta suena una vez y nadie estaba mirando, el
  pedido se perdió. Tiene que insistir hasta que alguien lo acuse.
- **Que el kanban mienta.** Mostrar un estado viejo porque se cayó el socket y
  la pantalla siguió como si nada es peor que no mostrar nada: cocina confía
  en lo que ve.
- **Que staff vea la plata del negocio.** El backend ya lo bloquea; la interfaz
  no tiene ni que ofrecerlo. Un empleado de mostrador no debería ver márgenes
  ni reportes.
- **Que haya que entrenar a alguien para usar la pantalla de cocina.** Si hace
  falta explicarla, está mal diseñada.
- **Que parezca un panel genérico.** El dueño eligió una dirección visual
  concreta; un dashboard de plantilla con tablas grises es un fracaso de
  producto aunque los datos estén bien.

## Restricciones

- **Stack:** Next.js + TypeScript, definido en el spec padre.
- **La API existente se consume tal como está.** El backend no se toca, salvo
  por los huecos listados en "Lo que falta del backend", que se resuelven
  aparte y no bloquean el grueso de este trabajo.
- **Autenticación:** Google OAuth en el navegador para obtener un `idToken`,
  que se cambia por un JWT propio en `POST /auth/google`. El backend resuelve
  el rol contra `staff_allowed_emails` en cada request, no solo al entrar: un
  empleado dado de baja pierde el acceso al instante.
- **El backend es la autoridad de permisos.** La interfaz oculta lo que no
  corresponde, pero esconder un botón no es seguridad: el servidor ya rechaza.
- **Plata siempre en centavos enteros.** Se formatea únicamente al mostrar;
  nunca se hace aritmética en coma flotante.
- **Hora local del local** vía `store_settings.timezone`, nunca la del
  navegador. El día comercial corta a las 06:00 configurables.
- **Dependencia operativa:** una pantalla encendida en cocina durante el turno.
  Sin eso, este diseño no funciona (ver "Comanda impresa" arriba).

## Enfoques considerados

El stack venía definido del spec padre. La decisión abierta era **dónde vive la
pantalla de cocina**, porque la misma aplicación tiene que servir a alguien
sentado administrando y a alguien parado cocinando.

| Enfoque | A favor | En contra |
|---|---|---|
| **A.** Una sola app, el kanban es una página más dentro del shell | Lo más simple; lectura literal del spec | El sidebar y la barra superior se comen ~300px y atención en la única pantalla donde solo importan las columnas; en una tablet montada es fácil tocar algo sin querer |
| **B.** Una sola app, con "modo cocina" a pantalla completa *(elegido)* | Misma sesión, mismos componentes, mismo build; la pantalla de cocina se diseña para su contexto real | Un layout más para mantener |
| **C.** Dos aplicaciones separadas | Cada una optimizada sin concesiones | Duplica login, build, deploy y componentes por una diferencia que es de layout, no de dominio; contradice "un solo dashboard con roles" del spec padre |

**Elegido: B.** El kanban es la única pantalla que se usa parado y apurado, y
la única que cocina mira todo el turno; el resto es trabajo sentado. Un layout
extra es barato comparado con eso.

## Dirección visual

El dueño eligió replicar el lenguaje visual de **Lumelle**
(`demo.codeandchill.store/lumelle`), en español y sin la paleta cálida que se
había definido para la app del cliente. Los tokens se extrajeron del demo y se
reimplementan como sistema propio; **no se copia su código**, que además está
hecho para una tienda de velas, no para una pizzería.

**Tokens base:**

| Token | Valor | Uso |
|---|---|---|
| Fondo | `#130c0f` | Base de la app |
| Degradado ambiente | `linear-gradient(160deg, #1b0d13, #170f14 40%, #18110c 72%, #0c1119)` | Lavado cálido→frío de fondo |
| Tarjeta | `#231a1e` + capas translúcidas `#ffffff0f` / `#ffffff17` | Superficies |
| Acento | `#ff7ba1` (hover `#ff95b4`, texto `#ff9ebb`, relleno suave `#ff7ba124`) | Marca, acción principal |
| Bien / Mal / Aviso / Info | `#6fd09a` / `#f48a80` / `#ecbb62` / `#8cbdf0`, cada uno con variante suave al 14% | Estados |
| Series de datos | `#ff7ba1`, `#f2b04e`, `#7fb2f0` | Gráficos |
| Texto | `#f6eef0` / `#ddd0d4` / `#bba9ae` | Principal / secundario / apagado |
| Líneas | `#fae8ee17` y `#fae8ee2b` | Bordes y separadores |
| Radios | 10 / 14 / 20 / 26 | sm / md / lg / xl |
| Tipografía | Urbanist | Única familia |
| Escala | 11, 12, 12.5, 13.5, 14, 15, 17, 20, 22, 26, 34 | De etiqueta a display |
| Layout | sidebar 252px, ancho máximo 1480px, gap 18px | Shell |
| Easing | `cubic-bezier(.22, 1, .36, 1)` | Todas las transiciones |

**Patrones tomados del original:** tarjetas de conteo con ícono en tile de
color suave; chips de filtro por estado con contador, el activo en acento;
tablas con chips de estado por fila; grupos segmentados para rangos de tiempo;
etiquetas de sección en mayúsculas chicas en el sidebar; indicador "en vivo"
con punto verde.

**Accesibilidad:** todo par de texto/fondo llega a 4.5:1. El acento rosa sobre
fondo oscuro cumple para texto grande y para elementos de interfaz; para texto
chico se usa la variante `#ff9ebb`. El estado nunca se comunica solo por color:
siempre va con texto o ícono.

## Modo cocina (`/cocina`)

La pantalla que define el proyecto.

**Layout:** sin sidebar ni barra superior. Un encabezado mínimo (estado del
local, conexión, reloj, salida) y cuatro columnas que ocupan todo lo demás.

```
┌──────────────────────────────────────────────────────────────┐
│  Abierto · Aceptando pedidos    ● En vivo    20:47    Salir  │
├──────────────┬──────────────┬──────────────┬─────────────────┤
│ NUEVOS    2  │ EN COCINA  3 │ LISTOS     1 │ EN CAMINO     2 │
├──────────────┼──────────────┼──────────────┼─────────────────┤
│ ┌──────────┐ │ ┌──────────┐ │ ┌──────────┐ │ ┌─────────────┐ │
│ │ #1043    │ │ │ #1041    │ │ │ #1039    │ │ │ #1036       │ │
│ │ 19:52 ·  │ │ │ hace 8'  │ │ │ hace 14' │ │ │ Ana · 20:10 │ │
│ │ 2 ítems  │ │ │ 1 ítem   │ │ │ 3 ítems  │ │ │ Centro      │ │
│ │ Efectivo │ │ │ Pagado   │ │ │ Pagado   │ │ │ Pagado      │ │
│ │ $ 18.400 │ │ │ $ 9.200  │ │ │ $ 26.100 │ │ │ $ 15.300    │ │
│ ├──────────┤ │ ├──────────┤ │ ├──────────┤ │ ├─────────────┤ │
│ │Aceptar ✓ │ │ │ Listo →  │ │ │ Asignar  │ │ │ Entregado ✓ │ │
│ │Rechazar ✕│ │ │          │ │ │ repartidor│ │ │ Cobré ✓     │ │
│ └──────────┘ │ └──────────┘ │ └──────────┘ │ └─────────────┘ │
└──────────────┴──────────────┴──────────────┴─────────────────┘
```

**Columnas**, directo de los estados del backend: `pending_acceptance` →
`accepted` → `ready` → `on_the_way`. `pending_payment` no aparece (todavía no
es trabajo de cocina) y los terminales —`delivered`, `rejected`, `cancelled`,
`expired`— salen del tablero y quedan en el historial.

**La tarjeta** muestra: número de pedido, hace cuánto entró (contador vivo, no
una hora fija: lo que importa es si se está demorando), cantidad de ítems,
forma de pago y si ya está pagado, total, y la dirección en las dos últimas
columnas. El número de pedido es el identificador principal —es lo que cocina
usa para hablar entre sí— y el nombre del cliente se agrega al lado cuando el
backend lo exponga (hueco 5); el diseño no depende de él. Un toque la abre a pantalla completa con el detalle: cada ítem con
su tamaño, masa, mitades, ingredientes quitados ("Sin cebolla") y extras, más
la referencia de la dirección y las notas.

**Acciones**, una por columna, grandes y sin ambigüedad: aceptar/rechazar en
Nuevos, "Listo" en En cocina, asignar repartidor en Listos, entregado y
"cobré el efectivo" en En camino. Rechazar y cancelar piden confirmación y
motivo; el resto no interrumpe.

**Demora visible:** una tarjeta que pasa su ETA máximo se marca en el color de
aviso, y en el de error si lo dobla. Nadie tiene que calcular nada.

### La alerta de pedido nuevo

Lo más importante de la pantalla, y lo que más fácil se hace mal.

- Llega por el socket (`kitchen:order-new`), suena, y **sigue sonando cada 10
  segundos hasta que alguien toca la tarjeta o la acepta**. Un sonido único es
  un pedido perdido esperando a pasar.
- La columna Nuevos pulsa mientras haya algo sin acusar.
- **Restricción del navegador:** no se puede reproducir audio sin una
  interacción previa del usuario. Al entrar a modo cocina, la pantalla pide un
  toque ("Tocá para activar el sonido") y no se considera lista hasta que eso
  pasa. Si el audio está bloqueado, se muestra una advertencia persistente: una
  cocina que *cree* que va a sonar y no suena es peor que una que sabe que no.
- La alerta de stock bajo (`stock:low`) usa un aviso visual distinto y no
  sonoro: es importante, pero no urgente como un pedido.

### Cuando se cae la conexión

El socket se corta —wifi de cocina, backend reiniciando— y la pantalla no
puede seguir como si nada.

- Banner persistente y evidente: "Sin conexión — reintentando".
- Mientras está caído se pasa a consultar la cola cada 10 segundos, así el
  tablero sigue vivo aunque sin instantaneidad.
- Al reconectar, se recarga la cola completa antes de sacar el banner: el
  estado que se perdió mientras tanto se recupera de una, no por eventos
  sueltos.
- Las acciones hechas sin conexión no se encolan: fallan visiblemente y se
  reintentan. Mentir sobre un cambio de estado es peor que no hacerlo.

### Cuando vence la sesión

Mismo problema, causa distinta, y más traicionero. El JWT de staff dura 12
horas y el backend **no tiene refresco** —es una decisión explícita de su
diseño, sin tabla de refresh tokens—. Una tablet que queda encendida de un día
para el otro amanece con el token vencido, el socket rechazado en el handshake,
y una pantalla que parece viva pero ya no recibe nada. Eso es exactamente el
anti-objetivo.

Decisión (mía): no se agrega infraestructura de refresco. Se re-loguea con
Google al empezar el turno, que es cuando alguien enciende la pantalla de todos
modos. A cambio, el vencimiento tiene que ser **imposible de pasar por alto**:

- La pantalla sabe cuándo vence su token y avisa 30 minutos antes, sin tapar el
  tablero.
- Vencido, el kanban se bloquea entero con un cartel que ocupa la pantalla:
  "Sesión vencida — volvé a entrar". No se queda mostrando pedidos viejos.
- Cualquier `401` de la API o un socket rechazado llevan al mismo estado, aunque
  el reloj local diga otra cosa.

## El resto del dashboard

Shell estándar: sidebar de 252px con las secciones agrupadas, barra superior
con buscador (⌘K), estado del local, y menú de cuenta.

| Sección | Qué hace | Quién |
|---|---|---|
| **Pedidos** | Kanban embebido, historial con filtros por estado y fecha, detalle de pedido, asignación de repartidor | admin + staff |
| **Productos** | ABM de productos con foto, tamaños, masas y sus precios por tamaño, ingredientes de receta, grupos de modificadores y opciones con precio por tamaño, combos. Activar/desactivar | ABM: admin · activar/desactivar: también staff |
| **Stock** | Existencias por ingrediente, alta de movimientos, historial, alertas de mínimo | admin |
| **Finanzas** | Reporte por período con comparación, gastos (ABM), comisión real de pasarela, costo de ingredientes | admin |
| **Marketing** | Promociones por horario, cupones, premios de fidelización | admin |
| **Configuración** | Horarios, zonas de entrega (mapa + polígono + costo + ETA), pausa de pedidos, emails del personal | admin · pausa: también staff |

**Pausar pedidos** aparece también en el encabezado de modo cocina, porque es
la decisión que se toma justo cuando la cocina se saturó. *(Nota: el spec padre
dice que pausar es solo de admin; el backend hoy lo permite a staff. Queda
pendiente de decisión del dueño —ver "Decisión pendiente".)*

**Los combos viven en Productos**, no en Marketing, aunque el spec padre los
nombre en las dos. Son catálogo: un combo es un conjunto de productos a precio
fijo. Marketing los enlaza, pero no los edita: una sola pantalla de edición,
sin interfaz duplicada. (Decisión mía.)

**Las zonas** se dibujan sobre un mapa (Google Maps, ya pago en el proyecto),
no se escriben como polígono a mano. El backend valida con PostGIS que el
anillo cierre y no se autointersecte, y un polígono inválido rompe la
resolución de zona para *todos* los clientes, así que la interfaz valida antes
de mandar y muestra el error en el mapa.

## Lo que falta del backend

Cinco huecos encontrados al escribir este diseño. Dos dejan pantallas muertas.

1. **No existe el listado de pedidos.** `GET /admin/orders` devuelve solamente
   la cola de cocina: los estados activos, sin filtros, sin paginación y sin
   los terminales. El historial por estado y fecha que promete la sección
   Pedidos no se puede construir contra la API de hoy. **Bloquea pantalla.**
2. **No hay forma de dar de alta un repartidor.** La tabla `riders` existe y
   `POST /admin/orders/:id/assign-rider` valida contra ella, pero no hay una
   sola línea en el backend que inserte una fila: solo la migración, la
   entidad y dos lecturas. Hoy "asignar repartidor" falla para cualquier id,
   porque la tabla está siempre vacía. Faltan el alta (convertir en repartidor
   a un usuario ya habilitado, con tipo de vehículo y disponibilidad) y el
   listado para poder elegirlo. **Bloquea una de las cuatro acciones de
   cocina.**
3. **No hay `GET` de productos para admin.** El endpoint público filtra
   inactivos y borrados, así que un producto desactivado se vuelve invisible y
   no hay forma de reactivarlo desde la interfaz. **Bloquea pantalla.**
4. **Faltan lecturas y ABM menores de catálogo:** `GET` de horarios, y ABM de
   categorías, de ingredientes de receta y de reglas de opciones. Ya estaba
   anotado en la revisión final del backend.
5. **El pedido no trae nombre de cliente, y no hay teléfono de nadie.**
   `users.name` existe y exponerlo en el DTO de admin es barato. El teléfono no
   existe en ninguna parte: es una decisión deliberada del spec padre (login
   solo con Google, teléfono/OTP "más adelante si hace falta"). Si la dirección
   está mal, no hay forma de llamar al cliente. Decisión de producto pendiente,
   no un bug.

**Cómo se encaran (decisión del dueño):** el plan del dashboard arranca con una
tarea previa corta de backend que tapa solo lo que deja pantallas muertas —los
puntos 1, 2 y 3—. Los puntos 4 y 5 quedan anotados para una tanda posterior y
no bloquean nada: las pantallas que dependen de ellos se construyen contra lo
que haya y se completan después.

## Decisión pendiente del dueño

**¿Puede staff pausar la toma de pedidos?** El spec padre dice que no (solo
admin); el plan del backend se lo permitió con otro razonamiento ("la cocina se
saturó") y el código hace eso hoy. Son dos documentos en conflicto y la
decisión es de negocio, no técnica. La interfaz sigue lo que el backend
permita; si el dueño decide que no, se saca el permiso en el backend y el botón
desaparece de modo cocina.

## Qué queda a criterio de quien construya

- Estructura de carpetas y organización de componentes.
- Librería de componentes accesibles sobre la que apoyarse (la recomendación
  es Tailwind + primitivas de shadcn/ui re-estiladas con estos tokens, por los
  diálogos, menús, tabs y el buscador ⌘K; no es obligatorio).
- Librería de gráficos (recomendación: Recharts, por áreas apiladas y barras).
- Manejo de datos y caché (recomendación: TanStack Query) y cliente de socket.
- Estrategia de tests, con una excepción: el kanban —transiciones de estado,
  llegada de pedido nuevo, y comportamiento al caerse y volver la conexión— va
  con tests. Es donde un bug se traduce en un pedido perdido.
- Manejo de sesión y refresco del JWT.
- Pipeline de deploy.
