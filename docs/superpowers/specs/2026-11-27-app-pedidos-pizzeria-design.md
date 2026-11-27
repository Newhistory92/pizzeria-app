# App de pedidos para pizzería (San Juan, Argentina) — Diseño

Fecha: 2026-11-27

## Intención y por qué

Una pizzería de San Juan necesita vender directo, sin intermediarios. Hoy las
opciones son los marketplaces (PedidosYa, Rappi), que se quedan con una
comisión alta sobre cada pedido y son dueños de la relación con el cliente: el
local no sabe quién le compra, no puede fidelizarlo y no puede competir por
precio porque la comisión ya se lo comió.

Este sistema es la alternativa: canal propio, repartidor propio, datos propios.
El dueño cobra directo (Mercado Pago o efectivo), conoce a sus clientes, y la
única comisión que paga es la de la pasarela.

La apuesta no es solo funcional, es de percepción: si la app se siente barata o
genérica, el cliente vuelve al marketplace. Tiene que sentirse mejor que
PedidosYa, no apenas suficiente.

## Objetivos

1. Un cliente puede pedir una pizza personalizada (tamaño, masa, ingredientes,
   mitad y mitad) y pagarla sin salir de la app, en menos tiempo del que
   tardaría llamando por teléfono.
2. El costo de envío es visible desde el paso 2 (detección de zona), nunca una
   sorpresa al confirmar.
3. La cocina ve cada pedido nuevo al instante, con alerta sonora, y puede
   moverlo por estados sin fricción.
4. El cliente sabe en qué estado está su pedido sin tener que llamar, incluso
   con la app cerrada.
5. El dueño puede cambiar precios, productos, horarios y disponibilidad sin
   tocar código.
6. El servidor es siempre la fuente de verdad del precio. Un cliente
   manipulado no puede comprar más barato.
7. Cada pedido guarda un snapshot histórico de su precio y composición: cambiar
   el catálogo hoy no altera lo que dice un pedido de hace tres meses.

## No-objetivos

Fuera del alcance de este sistema, sin discusión:

- Microservicios o cualquier tecnología fuera del stack definido.
- GPS en vivo del repartidor. El seguimiento es por estados + ETA por zona.
- Multi-sucursal. Un solo local físico.
- Marketplace o repartidores de terceros. Logística propia.
- Checkout como invitado. Todo pedido requiere identificarse con Google
  (paso 9 del flujo es obligatorio).
- **Canal web para el cliente.** Se pide solo desde la app móvil (decisión del
  dueño, ver Enfoques). No hay web de cliente ni PWA.
- **Facturación fiscal electrónica (AFIP/ARCA).** El dueño emite comprobantes
  por fuera del sistema. El módulo `finance` da reportes internos de ventas, no
  comprobantes fiscales. Queda escrito para que nadie lo asuma más adelante.
- **Retiro por el local.** Todo pedido es delivery. El flujo de 13 pasos está
  cerrado y es enteramente de reparto; agregar retiro significaría ramificar
  los pasos 2 y 10 y sumar un tipo de entrega a `orders`.
- **Pedidos programados para más tarde.** Todo pedido es para ahora.
- Resolver en código el plazo de acreditación de Mercado Pago (al instante / 10
  / 18 / 35 días). Es una configuración comercial que el dueño elige en su
  cuenta de MP; la integración funciona igual con cualquiera de los cuatro.

## Anti-objetivos

Cosas que harían fracasar esto aunque funcione técnicamente:

- **Que se vea como una app de cadena de comida rápida.** Rojo+amarillo plano,
  tarjetas genéricas de plantilla, tipografía de sistema. Si parece McDonald's
  o PedidosYa, perdimos la razón de existir.
- **Que el envío aparezca recién al final.** Es la queja número uno de las apps
  de delivery y la causa más común de carrito abandonado.
- **Que la cocina se pierda un pedido.** Un pedido pago que nadie vio es peor
  que no haber vendido: el cliente ya pagó y está esperando.
- **Que un pedido quede en estado inconsistente con su pago.** Cobrado sin
  pedido, o pedido sin cobrar, por un webhook procesado dos veces o perdido.
- **Que la cocina no vea una personalización.** Un "sin cebolla" que se pierde
  entre el carrito y la comanda es una pizza devuelta.
- **Que el dueño tenga que pedirnos un deploy para cambiar un precio.**

## Restricciones

- **Presupuesto de infraestructura:** US$6–12/mes. Un VPS Linux (ej. Hetzner)
  corriendo backend + PostgreSQL en la misma máquina.
- **Sin puertos abiertos.** La API se publica detrás de Cloudflare Tunnel.
  PostgreSQL escucha solo en localhost.
- **Stack cerrado:** React Native + Expo (TypeScript), NestJS con adaptador
  Fastify, PostgreSQL 18 + PostGIS, Socket.IO, Next.js + TypeScript,
  Mercado Pago Checkout Pro, Google Maps Platform, Google OAuth.
- **Monolito modular.** Módulos: auth, catalog, pricing, promotions, orders,
  payments, delivery, inventory, finance, notifications.
- **Dinero:** `numeric(12,2)` o enteros en centavos. Nunca float.
- **Google Maps se factura aparte del VPS.** Places Autocomplete y el SDK de
  mapas se cobran por solicitud y pueden superar varias veces el costo del VPS
  con volumen real. Ver "Control de costo de Maps".

## Enfoques considerados

El stack y la arquitectura los definió el dueño del proyecto por adelantado y
quedaron explícitamente fuera de reevaluación (regla 1 del pedido original). No
se consideraron alternativas de tecnología ni de arquitectura: ni
microservicios, ni otra base de datos, ni otro proveedor de pagos.

Las decisiones que sí quedaban abiertas y se resolvieron en conversación:

### Autenticación del personal interno (dashboard y repartidores)

El documento original definía Google OAuth, pero en el contexto del flujo del
cliente. Para personal interno quedaban dos caminos:

| Enfoque | A favor | En contra |
|---|---|---|
| **Google OAuth + lista blanca de emails** (elegido) | Un solo sistema de auth en todo el proyecto; cero gestión de contraseñas de empleados; alta/baja desde el dashboard | Depende de que cada empleado tenga cuenta de Google |
| Email + contraseña propio para staff | Control total (reseteo, bloqueo) | Segundo sistema de auth a mantener; hashing, reseteo por mail, política de contraseñas |

**Elegido:** lista blanca. El admin da de alta el email de cada empleado o
repartidor; si el email que llega del callback de Google no está en
`staff_allowed_emails` con rol activo, no entra. El login de clientes queda
abierto (sin lista blanca).

### Canal de venta al cliente

| Enfoque | A favor | En contra |
|---|---|---|
| **Solo app móvil en las tiendas** (elegido) | Un solo frontend de cliente; es lo que definía el pedido original | Cada cliente tiene que instalar para poder pedir; riesgo de revisión de Apple en apps de un único comercio (guideline 4.2.6) |
| App + web de cliente | Pedir sin instalar; link compartible por WhatsApp | Un frontend más en la fase 1 |
| Web/PWA primero, app después | Sale antes, sin revisión de tiendas ni cuota de Apple | Sin app nativa en el arranque |

**Elegido:** solo app móvil. Implica cuenta de Apple Developer (US$99/año) y de
Google Play, y semanas de calendario de revisión que no están en el presupuesto
de infraestructura. La dirección visual premium juega a favor en la revisión de
Apple: el riesgo de 4.2.6 crece cuando la app parece una plantilla.

### Devolución de un pedido ya pagado

| Enfoque | A favor | En contra |
|---|---|---|
| **Reembolso integrado en el dashboard** (elegido) | El dueño cancela y devuelve en un solo paso; queda registrado en el sistema | Integración con la API de reembolsos de MP; trabajo no trivial que hay que testear |
| A mano en el panel de Mercado Pago | Cero integración | Dos sistemas para una sola operación; se olvida |
| No permitir cancelar si está pago | Más simple | Deja al dueño sin salida cuando falta stock después del pago |

**Elegido:** integrado. `refunds` pasa a ser un flujo activo contra la API de
MP, con clave de idempotencia, no una tabla pasiva de registro. Entra en el MVP
porque cancelar un pedido pago va a pasar desde la primera semana.

### Pantallas de repartidor

| Enfoque | A favor | En contra |
|---|---|---|
| **Fase 2; en el MVP todo por dashboard** (elegido) | Menos superficie en la primera versión: menos pantallas, endpoints y reglas de asignación | El encargado marca entregado y cobrado en lugar del repartidor |
| Repartidor en el MVP | El repartidor opera desde su teléfono | Varias pantallas, endpoints y eventos de socket más |

**Elegido:** fase 2. En el MVP, cocina/caja asigna repartidor y marca retirado
y entregado desde el kanban. La tabla `deliveries` se llena igual, solo que
escrita desde el dashboard.

### Tres proyectos independientes o monorepo

**Elegido:** tres carpetas independientes (`mobile-app/`, `backend/`,
`dashboard/`), sin tooling de monorepo. Los tipos se duplican entre backend y
los dos frontends. Si esa duplicación empieza a doler, se agrega un paquete
compartido o generación desde OpenAPI en la fase 2 — no antes, porque el costo
de npm/pnpm workspaces no se paga en un MVP de tres proyectos.

### Una app móvil o dos

**Elegido:** una sola app Expo con secciones por rol tras el login, como decía
el pedido original. Si más adelante hace falta listar la app de repartidor
aparte en las tiendas, separarla es mecánico.

## Decisiones de implementación ya tomadas

### Flujo del cliente (13 pasos, orden fijo)

1. Abrir app
2. Detectar o pedir zona; mostrar si el local está abierto **y el costo de
   envío de esa zona**
3. Promos y destacados
4. Explorar catálogo
5. Personalizar producto (pizza: tamaño → masa → ingredientes)
6. Agregar al carrito
7. Venta cruzada: **una sola** sugerencia, descartable
8. Revisar carrito (el envío ya se mostró en el paso 2)
9. Identificarse con Google — recién acá, no antes
10. Confirmar dirección (autocompletado Google + pin en mapa + referencia)
11. Elegir pago (Mercado Pago o efectivo) y confirmar
12. Seguimiento por estados + ETA en rango
13. Confirmación de entrega + calificación rápida

El orden no cambia. Pedir login antes del paso 9 es la causa clásica de
abandono: el cliente ya invirtió tiempo armando el carrito, así que a esa
altura identificarse se siente como un trámite y no como un peaje.

### Ciclo de vida del pedido y su relación con el pago

El punto más delicado del sistema. Decisiones (mías, salvo el reembolso):

- **El pedido se crea antes de redirigir a Checkout Pro**, con estado
  `pending_payment`. Checkout Pro necesita una preferencia asociada a algo, y
  además así un pago que llega sin pedido es un bug detectable, no un misterio.
- **A la cocina solo llegan pedidos con plata asegurada:** pago de MP
  confirmado contra la API, o pedido en efectivo. Un `pending_payment` no
  aparece en el kanban ni suena la alerta.
- **Un `pending_payment` expira a los 30 minutos** por un job programado. Nada
  queda colgado para siempre.
- **El cliente que vuelve de MP sin saber si pagó** cae en la pantalla de
  seguimiento en estado "verificando pago", que se resuelve sola cuando el
  backend confirma contra la API de MP. Nunca se le dice "pagado" por confiar
  en el redirect.
- **La cocina acepta o rechaza explícitamente.** No hay autoaceptación: estaba
  en el pedido original ("aceptar/rechazar").
- **Cancelar un pedido ya pagado dispara el reembolso** contra la API de MP
  desde el dashboard, con clave de idempotencia, y queda registrado en
  `refunds`. Solo el rol admin puede hacerlo.

### Precio: el servidor manda

El cliente calcula precio en vivo para que la personalización se sienta
instantánea, pero ese número es **solo visual**. El cliente nunca envía un
precio final: envía la composición (producto, tamaño, masa, ingredientes
quitados, extras elegidos, mitades) y el módulo `pricing` del backend recalcula
todo antes de confirmar. Si el total recalculado difiere del que el cliente
mostraba, manda el del servidor.

**Mitad y mitad:** se cobra el precio de la mitad más cara, no el promedio.
Los extras de cada mitad se suman por separado. Las dos mitades comparten
tamaño y masa, porque son una sola pizza física. Qué productos admiten mitades
lo define `products.allows_halves`.

**Ingredientes base vs extras:** los ingredientes base vienen de la receta
(`product_ingredients`) y son quitables sin cambio de precio. Los extras son
`modifier_options` con precio propio por tamaño.

### Pedidos: snapshot, nunca referencia

`order_items`, `order_item_halves` y `order_item_modifiers` guardan nombre y
precio como texto y número al momento del pedido (`*_snapshot`). Un pedido
nunca hace join al catálogo vivo para mostrar qué se vendió ni a cuánto. El
catálogo usa borrado lógico (`deleted_at`) para que nada se rompa hacia atrás.

La forma del snapshot tuvo que cambiar respecto de la versión revisada
(decisión mía, corrige dos huecos reales):

- **Una pizza física = una fila de `order_items`** (tamaño, masa, cantidad).
  Las mitades viven en `order_item_halves`, hijas de esa fila. Antes las
  mitades eran filas hermanas de `order_items` sin nada que las agrupara: con
  dos pizzas mitad y mitad en un pedido no había forma de saber qué izquierda
  iba con qué derecha.
- **`order_item_modifiers` lleva `kind` ('add' | 'remove')** y cuelga de la
  mitad, no del ítem. Antes solo podían guardarse modificadores con precio, así
  que un "sin cebolla" no quedaba registrado en ninguna parte y la cocina no lo
  veía en la comanda.

### Configuración del local

El paso 2 muestra si el local está abierto, y el objetivo 5 dice que el dueño
cambia cosas sin deploy. Eso necesita tablas que el esquema revisado no tenía
(decisión mía):

- **`store_settings`** (fila única): interruptor manual de abierto/cerrado para
  pausar pedidos cuando la cocina se saturó, monto mínimo de pedido (por
  defecto 0, apagado), hora de corte del día para reportes (por defecto 06:00)
  y zona horaria.
- **`business_hours`**: horario de apertura por día de la semana, con cruce de
  medianoche permitido.

El servidor valida que el local esté abierto al confirmar el pedido, no solo al
abrir la app: si cierra con el carrito armado, el checkout se bloquea con un
mensaje claro en lugar de aceptar un pedido que nadie va a cocinar.

### Tiempo real y notificaciones

Socket.IO con dos tipos de sala:
- **Sala por pedido:** el cliente se suscribe al suyo y recibe cambios de
  estado y ETA.
- **Sala "cocina":** el dashboard se suscribe y recibe pedidos nuevos (con
  alerta sonora) y cambios.

**Notificaciones push entran en el MVP** (decisión mía). Socket.IO solo
funciona con la app abierta, y el objetivo 4 promete que el cliente se entera
sin llamar: un cliente que minimiza la app se quedaría sin saber nada. Se usa
Expo Notifications con una tabla `device_tokens`. Implica credenciales APNs y
FCM y builds con EAS, que ya hacían falta de todos modos por publicar en las
tiendas.

Al dashboard le alcanza la alerta sonora del navegador: es una pantalla que
está siempre abierta en el local.

### Zonas de entrega y detección de zona

`delivery_zones` guarda un polígono PostGIS, su costo de envío y un rango de
ETA (`eta_min_minutes`, `eta_max_minutes`) configurado a mano por zona. La ETA
que ve el cliente es siempre un rango, no un número exacto: un rango que se
cumple genera más confianza que un minuto exacto que se incumple.

**Cómo se detecta la zona en el paso 2** (decisión mía): un selector manual de
barrio/zona, con un botón opcional de "usar mi ubicación". No se pide permiso
de ubicación al abrir la app por primera vez — es un conocido asesino de
conversión y acá sucede antes de que el cliente haya visto un solo producto.

**Si la zona del paso 2 no coincide con la de la dirección del paso 10**
(decisión mía): se recalcula, y si el envío resultó **más caro** que el que se
mostró, se respeta el precio que vio el cliente en este pedido. El anti-objetivo
es explícito: el envío no sorprende al final. Si subió, lo absorbe el local;
si bajó, el cliente paga menos. Una dirección fuera de todos los polígonos no
se puede pedir: se le dice que está fuera del área de reparto.

### Pago en efectivo

- **`payments.cash_change_for`** ("paga con $X") para que el repartidor lleve
  cambio. Es lo primero que pregunta cualquier pizzería y no estaba en el
  esquema (decisión mía).
- **Quién marca el efectivo como cobrado:** el dashboard, en el MVP, porque las
  pantallas de repartidor son de fase 2.
- **Sin límite de monto ni verificación extra para efectivo en el MVP**
  (decisión mía): el local acepta o rechaza cada pedido explícitamente, que es
  el control que importa. Si aparecen pedidos falsos, un tope o un requisito de
  "cliente con entregas previas" se agrega como configuración.

### Permisos por rol

Matriz propuesta (decisión mía; el dueño la ajusta cuando la vea en uso):

| Acción | admin | staff (cocina/caja) | rider (fase 2) |
|---|---|---|---|
| Ver y mover pedidos en el kanban | sí | sí | solo los propios |
| Aceptar / rechazar pedido | sí | sí | no |
| Asignar repartidor | sí | sí | no |
| Marcar retirado / entregado | sí | sí | solo los propios |
| Marcar efectivo cobrado | sí | sí | solo los propios |
| Activar/desactivar productos | sí | sí | no |
| Cambiar precios y catálogo | sí | no | no |
| Pausar pedidos / cambiar horarios | sí | no | no |
| Ver finanzas y márgenes | sí | no | no |
| Cancelar pedido pago / reembolsar | sí | no | no |
| Alta/baja en `staff_allowed_emails` | sí | no | no |

El caso que esto evita: que un empleado de mostrador vea la rentabilidad del
local o devuelva plata.

### Control de costo de Maps

Decisiones mías, porque el presupuesto declarado es de US$6–12/mes y Maps se
factura por solicitud:

- Places Autocomplete con **session tokens** (se cobra la sesión, no cada
  tecla).
- Clave de API **restringida** por aplicación y por API habilitada.
- **Presupuesto y alerta de gasto en Google Cloud** desde el día uno.
- El pin en el mapa con geocodificación inversa es el camino principal; el
  autocompletado es ayuda, no requisito.

### Fotos de producto

Toda la dirección visual se apoya en "foto grande protagonista", así que las
fotos son parte del producto, no un detalle (decisiones mías):

- **Subida de imágenes desde el dashboard entra en el MVP.**
- Al subir, se redimensiona a dos tamaños (tarjeta y detalle) en WebP.
- Se guardan en disco del VPS y se sirven por Cloudflare Tunnel con cabeceras
  de cache. Si el disco o el ancho de banda aprietan, se mueve a
  almacenamiento de objetos — no antes, para no sumar un servicio al stack.
- Placeholder de marca cuando un producto no tiene foto todavía.
- **Dependencia operativa, no de código:** alguien tiene que producir fotos
  buenas. Sin eso, el anti-objetivo "que se vea genérico" se cumple solo, por
  más prolijo que esté el código.

### Tiempo, zona horaria y respaldos

Decisiones mías:

- Todas las marcas de tiempo en `timestamptz`; la lógica de negocio corre en
  `America/Argentina/Buenos_Aires`.
- Las ventanas de promoción se guardan como `time` y se evalúan **con cruce de
  medianoche** (una promo de 23:00 a 01:00 es válida). Definirlo ahora evita
  una migración después, aunque la feature sea de fase 2.
- El "día" de los reportes corta a las 06:00 locales, configurable en
  `store_settings`: un local que cierra a la madrugada necesita que la venta de
  las 02:00 cuente al día anterior.
- **Respaldo:** `pg_dump` nocturno a almacenamiento fuera del VPS. PostgreSQL
  corre en la misma máquina que el backend y guarda pedidos y pagos; perder esa
  máquina sin respaldo externo es perder el negocio, no solo el servidor.

### Dirección visual (aprobada)

**Paleta:**

| Color | Hex | Rol |
|---|---|---|
| Terracota | `#A01005` | Marca, botones principales, CTA |
| Ámbar | `#F99F24` | Acentos, badges ("promo", "nuevo") |
| Oliva | `#2F4B0E` | Texto sobre fondos claros, iconografía, confirmaciones |
| Crema | `#F4DCAE` | Fondo base |
| Dorado tostado | `#EEBF79` | Superficies secundarias, tarjetas, separadores |

Lenguaje cálido y artesanal — horno de leña, masa, aceite de oliva, albahaca.
Deliberadamente lejos del rojo+amarillo de comida rápida y del magenta de
PedidosYa.

**Restricción de contraste:** ámbar y dorado tostado son tonos medios. No se
usan para texto chico. Texto importante va en terracota u oliva sobre crema.
Todo par texto/fondo tiene que llegar a 4.5:1 (WCAG AA).

**Tipografía:** Cormorant Garamond (serif, con carácter, cursiva para nombres
de producto y títulos) emparejada con una sans limpia para UI, precios y texto
corrido — Manrope en el boceto aprobado. Cormorant es una serif de display:
no se usa para texto chico ni para labels de interfaz, donde su x-height baja y
sus trazos finos se vuelven ilegibles en pantalla de teléfono. Precios y
cualquier columna de números usan cifras tabulares para que no salten.

**Tarjetas de producto:** foto grande protagonista, poco texto encima. Nombre
en Cormorant cursiva, descripción corta e ingredientes en sans, precio
destacado en terracota.

**Movimiento:** suave con rebote. Curvas tipo resorte (spring), no lineales.
Micro-interacciones de 150–300ms; escala de 0.95–1.05 al presionar tarjetas y
botones. Salidas más rápidas que entradas (~60–70%). Toda animación respeta
`prefers-reduced-motion` / Reduce Motion del sistema.

**Iconografía:** una sola familia de iconos vectoriales (ej. Lucide), stroke
consistente. Nunca emojis como iconos estructurales.

### Estructura de carpetas (aprobada)

```
mobile-app/                        (Expo + TS, expo-router)
├── app/
│   ├── (auth)/login.tsx           # Google OAuth; staff/rider contra whitelist
│   ├── (customer)/
│   │   ├── index.tsx              # zona + ¿local abierto? + costo de envío
│   │   ├── catalog/
│   │   ├── product/[id]/customize.tsx
│   │   ├── cart.tsx
│   │   ├── checkout/
│   │   └── order/[id]/tracking.tsx
│   └── (rider)/                   # fase 2
│       ├── deliveries.tsx
│       └── delivery/[id].tsx
├── components/
├── hooks/
├── lib/ (api-client.ts, socket-client.ts, pricing.ts ← estimado, no final)
├── store/
└── types/

backend/                           (NestJS + Fastify)
├── src/
│   ├── modules/
│   │   ├── auth/          catalog/      pricing/
│   │   ├── promotions/    orders/       payments/
│   │   ├── delivery/      inventory/    finance/
│   │   └── notifications/
│   ├── realtime/                  # Socket.IO: salas por pedido + "cocina"
│   ├── database/migrations/
│   ├── common/
│   └── config/
└── test/

dashboard/                         (Next.js + TS)
├── app/
│   ├── (auth)/login/
│   └── (admin)/
│       ├── orders/                # kanban
│       ├── products/
│       ├── inventory/
│       ├── finance/
│       ├── marketing/
│       └── settings/              # horarios, zonas, pausar pedidos, staff
├── components/
├── lib/ (api-client.ts, socket-client.ts)
└── middleware.ts                  # guard por rol
```

### Esquema de base de datos

Cambios respecto de la versión revisada, todos marcados **(nuevo)** o
**(cambiado)**.

**Identidad y acceso**
- `users` — id, role (customer | admin | staff | rider), email, google_id,
  name, created_at
- `staff_allowed_emails` — email (unique), role, active, invited_by, created_at
- `addresses` — id, user_id, label, lat, lng, formatted_address,
  reference_note, delivery_zone_id
- `device_tokens` **(nuevo)** — id, user_id, expo_push_token, platform, active,
  created_at

**Configuración del local**
- `store_settings` **(nuevo)** — fila única: accepting_orders (interruptor de
  pausa), min_order_amount, report_day_cutoff_hour, timezone
- `business_hours` **(nuevo)** — id, day_of_week, open_time, close_time

**Zonas**
- `delivery_zones` — id, name, polygon (PostGIS), delivery_fee,
  eta_min_minutes, eta_max_minutes, active

**Catálogo** (borrado lógico donde aplique)
- `categories` — id, name, sort_order, active
- `products` — id, category_id, name, description, image_url,
  image_thumb_url **(nuevo)**, allows_halves **(nuevo)**, active, deleted_at
- `sizes` — id, name, sort_order
- `product_sizes` — product_id, size_id, base_price, active
- `crusts` — id, name
- `crust_prices` — crust_id, size_id, extra_price
- `ingredients` — id, name, unit, stock_quantity, min_stock, cost_per_unit
- `product_ingredients` — product_id, size_id (nullable = todos los tamaños),
  ingredient_id, quantity, removable
- `modifier_groups` — id, product_id (nullable = global), name, min_select,
  max_select
- `modifier_options` — id, modifier_group_id, name
- `modifier_option_prices` — modifier_option_id, size_id, price
- `option_rules` — id, modifier_option_id, conflicts_with_option_id,
  requires_option_id
- `combos` — id, name, price, active
- `combo_items` — combo_id, product_id, size_id, quantity

**Promos y marketing** (tablas desde el día uno; features en fase 2)
- `promotions` — id, name, discount_type, discount_value, days_of_week,
  start_time, end_time (cruce de medianoche permitido), active
- `coupons` — id, code, discount_type (percent | fixed), discount_value,
  max_discount_amount, min_order_amount, usage_limit_per_user,
  usage_limit_total, valid_from, valid_to, active
- `coupon_redemptions` — coupon_id, user_id, order_id, redeemed_at
- `loyalty_stamp_events` — user_id, order_id, created_at
- `loyalty_rewards` — id, stamps_required, description
- `loyalty_redemptions` — user_id, loyalty_reward_id, redeemed_at

**Pedidos** (todo snapshot)
- `orders` — id, user_id, address_id, snapshot de dirección embebido,
  delivery_zone_id, status, subtotal, delivery_fee, discount_total, total,
  payment_method, idempotency_key, rider_id, expires_at **(nuevo:** corte del
  `pending_payment`**)**, created_at
- `order_items` **(cambiado)** — id, order_id, size_name_snapshot,
  crust_name_snapshot, unit_price_snapshot, quantity. Una fila = una pizza
  física. Ya no lleva `half` ni el nombre del producto: eso vive en las mitades.
- `order_item_halves` **(nuevo)** — id, order_item_id, half (full | left |
  right), product_name_snapshot, price_snapshot
- `order_item_modifiers` **(cambiado)** — id, order_item_half_id (antes
  colgaba del ítem), kind (add | remove) **(nuevo)**, name_snapshot,
  price_snapshot. Un `remove` va con precio 0 y es lo que hace que la cocina
  vea el "sin cebolla".
- `order_status_history` — order_id, status, changed_by_user_id, created_at

**Pagos**
- `payments` — id, order_id, provider (mercadopago | cash), mp_payment_id,
  status, amount, cash_change_for **(nuevo)**, idempotency_key
- `payment_events` — id, payment_id, raw_payload, processed, received_at
- `refunds` **(cambiado:** flujo activo, no registro pasivo**)** — id,
  payment_id, mp_refund_id, amount, reason, status, idempotency_key, created_by,
  created_at

**Logística**
- `riders` — user_id, vehicle_type, available
- `deliveries` — order_id, rider_id, assigned_at, picked_up_at, delivered_at
  (en el MVP lo escribe el dashboard)

**Stock y finanzas**
- `stock_movements` — id, ingredient_id, type (purchase | waste | adjustment |
  consumption), quantity, order_id (nullable), created_by, created_at
- `expenses` — id, category, amount, description, date

### Supuestos tomados (decisiones mías, no del dueño)

Quedaron planteados en conversación y no fueron corregidos. Son fáciles de
cambiar si resultan equivocados:

1. **Un solo local físico.** Nada tiene `store_id`. Agregar multi-sucursal
   después significa migración.
2. **Un sello de fidelización por pedido entregado**, no por monto gastado.
3. **Cupones configurables, valores no hardcodeados.** El esquema soporta tope
   de descuento, mínimo de compra y límite de usos por usuario y total; los
   valores concretos los carga el dueño desde el dashboard.
4. **Envío gratis como promoción, no como campo de zona.** Un umbral de "envío
   gratis desde $X" se modela como promoción/cupón que anula el `delivery_fee`,
   no como columna en `delivery_zones` — así el dueño lo prende y apaga sin
   deploy.
5. **Monto mínimo de pedido en `store_settings`, apagado por defecto.**

## Fases

### MVP

- Auth: clientes por Google; staff y repartidores por lista blanca.
- Catálogo con ABM desde el dashboard, incluida subida de fotos.
- Personalización completa: tamaño, masa, ingredientes quitables, extras por
  tamaño, mitad y mitad.
- Carrito y venta cruzada.
- Checkout: Mercado Pago Checkout Pro y efectivo, con el ciclo de vida de pago
  descrito arriba (incluido reembolso integrado al cancelar un pedido pago).
- Pedidos en tiempo real: kanban con alerta sonora, estados, asignación de
  repartidor desde el dashboard.
- Seguimiento del cliente por estados + ETA, con notificaciones push.
- Configuración del local: horarios, pausa de pedidos, zonas de entrega.

### Fase 2

- Pantallas de repartidor en la app móvil.
- Descuento automático de stock por receta, alertas de stock mínimo y registro
  de movimientos.
- Reportes financieros completos: ventas, comisión de pasarela, costo de
  ingredientes, gastos, reportes diario/semanal/mensual.
- Marketing: promociones por horario, combos, cupones y sellos de fidelización.

Las tablas de stock, finanzas y marketing se crean desde el día uno para no
migrar después; lo que se posterga son las features que las consumen.

## Prerrequisitos de acceso

No son decisiones de diseño, pero bloquean la construcción y conviene
conseguirlos en este orden:

1. Credenciales de aplicación de Mercado Pago (del dueño) y URL de webhook.
2. Proyecto de Google Cloud con facturación, para Maps y OAuth, con
   presupuesto y alerta configurados.
3. VPS y dominio detrás de Cloudflare.
4. Cuenta de Apple Developer y de Google Play (ahora obligatorias, porque el
   canal es solo app).
5. Credenciales APNs y FCM para push.

## Qué queda a criterio de quien construya

- Librería de acceso a datos (TypeORM, Prisma, Drizzle, SQL a mano) y
  estrategia de migraciones, siempre que las migraciones sean versionadas y
  reproducibles.
- Manejo de estado en la app móvil y en el dashboard.
- Estrategia de tests, con tres excepciones no negociables: el motor de
  `pricing` (mitad y mitad, extras por tamaño, reglas de mínimos/máximos), el
  procesamiento idempotente de webhooks de pago, y el flujo de reembolso. Son
  los lugares donde un bug se traduce directo en plata perdida o cobrada de más.
- Librería de iconos concreta, dentro de la restricción de una sola familia
  vectorial consistente.
- Librería de animación en React Native (Reanimated, Moti) y en el dashboard,
  dentro del tono spring definido.
- Forma concreta de la máquina de estados de pedido más allá de su relación con
  el pago, siempre que cada transición quede en `order_status_history`.
- Estructura interna de cada módulo de NestJS.
- Estrategia de tokens y sesión de la auth con Google.
- Pipeline de deploy al VPS y job de respaldo.
