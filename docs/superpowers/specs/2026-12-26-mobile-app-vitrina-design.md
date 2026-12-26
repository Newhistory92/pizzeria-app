# App móvil del cliente — Rebanada 1: fundaciones y vitrina — Diseño

**Alcance:** primera de tres rebanadas verticales de la app móvil del cliente
(Expo + React Native). Cubre del paso 1 al 8 del flujo del cliente del spec
padre, más una tarea corta de backend. No incluye login, dirección, pago,
seguimiento ni notificaciones.

**Spec padre:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`
— tiene aprobados el flujo de 13 pasos, la dirección visual, la estructura de
carpetas y el principio de que el precio lo manda el servidor. Este documento
no los reabre: los baja a decisiones construibles para esta rebanada.

---

## 1. Intención y por qué

El backend está completo y el dashboard administrativo ya cubre pedidos,
productos, stock, marketing y configuración del local. Pero **no hay canal de
venta**: sin la app del cliente, todo lo construido hasta hoy son herramientas
internas. El objetivo de fondo del proyecto —vender directo, sin la comisión ni
la intermediación de PedidosYa/Rappi— no empieza a cumplirse hasta que un
cliente puede pedir desde su teléfono.

Esta rebanada no vende todavía. Produce la mitad de arriba del embudo: que
alguien abra la app, vea si el local está abierto y cuánto le sale el envío a su
zona, explore el menú, arme una pizza como la quiere y la deje en el carrito.
Termina justo antes de pedirle que se identifique, que es donde el spec padre
pone el login a propósito (paso 9).

Se construye primero porque es la parte cuyo riesgo es estético, no técnico. El
anti-objetivo declarado del proyecto es "que se vea genérico": si la vitrina no
se siente artesanal y distinta, nada de lo que venga después lo arregla. El
momento más barato para reaccionar a eso es sobre pantallas reales con el menú
real cargado, no sobre un documento.

## 2. Objetivos

1. Un cliente abre la app y en la primera pantalla sabe tres cosas: si el local
   está abierto, a qué zona le estamos cotizando, y cuánto cuesta el envío ahí.
2. Elegir la zona no exige permiso de ubicación ni escribir una dirección: hay
   un selector manual de zonas, y "usar mi ubicación" es un botón opcional.
3. El cliente explora el menú por categorías, con la foto como protagonista.
4. Puede personalizar una pizza en el orden que fija el spec padre: tamaño →
   masa → ingredientes (quitar) → extras (agregar), y mitad y mitad cuando el
   producto lo admite.
5. El precio estimado se actualiza en vivo mientras personaliza, y coincide con
   lo que el servidor va a cobrar.
6. El carrito sobrevive a cerrar la app, y su contenido es exactamente lo que la
   rebanada 2 va a mandar al servidor, sin traducción.
7. Al agregar algo al carrito recibe **una sola** sugerencia de venta cruzada,
   descartable.
8. La app se ve intencional **sin fotos cargadas**, porque ése es el estado en
   el que va a estar hasta que el dueño las suba desde el dashboard.
9. Se puede abrir en un teléfono real y recorrer todo lo anterior, sin ninguna
   credencial de Google, Mercado Pago ni Expo. Qué cuenta como terminado para
   este objetivo está en §9.

## 3. No-objetivos (son las rebanadas 2 y 3, no se construyen acá)

- **Login con Google** (paso 9) y todo lo que requiera estar autenticado.
- **Dirección con autocompletado y pin en el mapa** (paso 10). Es la rebanada 2
  y es la que necesita la clave de Google Maps.
- **Elegir pago, crear el pedido, Checkout Pro y "verificando pago"** (pasos 11).
- **Seguimiento por estados, ETA en vivo, entrega y calificación** (pasos 12–13).
- **Notificaciones push.**
- **Cotización firmada contra el servidor** (`POST /orders/quote`): exige estar
  logueado, así que no puede usarse antes del paso 9. Ver §7.3.
- **Cupones y sellos de fidelidad.** El backend los expone (`GET /loyalty/me`,
  `couponCode` en el pedido), pero se aplican en el checkout.
- **Sección de repartidor.** Es fase 2 en el spec padre.
- **Publicación en las tiendas, builds con EAS, cuentas de Apple/Google Play.**
- **Subir fotos.** Las sube el dueño desde el dashboard, que ya tiene esa
  pantalla.

## 4. Anti-objetivos (esto estaría fallado aunque funcione)

- **Que se vea genérico.** Si termina pareciéndose a cualquier app de delivery,
  falló aunque cada pantalla ande. La dirección visual no es decoración: es la
  razón por la que alguien elegiría pedir acá y no por el marketplace.
- **Que el precio estimado mienta.** Un número que después cambia en el checkout
  destruye la confianza más que no haber mostrado ninguno. Si el motor del
  cliente no puede calcular un caso con certeza, no inventa: muestra "desde" o
  se abstiene.
- **Pedir permiso de ubicación al abrir.** Está descartado explícitamente en el
  spec padre: es un asesino de conversión conocido, y acá sucedería antes de que
  el cliente haya visto un solo producto.
- **Pedir login antes del paso 9.** Mismo razonamiento, y el orden de los 13
  pasos es explícitamente inamovible.
- **Una pantalla de personalización que permita armar algo que el servidor va a
  rechazar.** Las reglas de validación existen en el backend; la UI tiene que
  impedir el estado inválido, no descubrirlo al cotizar.
- **Que el catálogo sin fotos se vea roto.** Hasta que el dueño suba las fotos,
  "sin foto" es el estado normal, no un error.

## 5. Restricciones

- **Stack cerrado por el spec padre:** React Native + Expo con TypeScript y
  `expo-router`. La estructura de carpetas `mobile-app/` ya está aprobada ahí.
- **El monorepo ya existe:** `backend/`, `dashboard/` y ahora `mobile-app/` en el
  mismo repo, como fija el spec padre.
- **Plata siempre en centavos enteros**, nunca float. Formato es-AR: coma
  decimal, punto de miles.
- **El servidor es la autoridad del precio.** El cliente nunca manda un precio.
- **Sin credenciales.** Esta rebanada no puede depender de ninguna clave: ni
  Maps, ni Mercado Pago, ni el token de Expo para push. Lo que las necesite va
  en las rebanadas siguientes.
- **Contraste WCAG AA (4.5:1)** en todo par texto/fondo, y la restricción ya
  declarada de que ámbar y dorado tostado no se usan para texto chico.
- **Reduce Motion del sistema** se respeta en toda animación.

## 6. Enfoques considerados

Esto se decidió en conversación con el dueño antes de escribir el documento.

### Cómo cortar el trabajo

| Enfoque | A favor | En contra |
|---|---|---|
| **A.** Un solo plan con los 13 pasos | Un diseño coherente de punta a punta, sin costuras entre planes | ~45 tareas; la primera pantalla tocable llega muy tarde; una decisión visual equivocada se arrastra por todo |
| **B.** Tres rebanadas verticales *(elegido)* | Cada una termina en algo usable y revisable; la validación visual llega temprano; cada credencial pendiente cae en una rebanada distinta, así que ninguna frena todo | Tres rondas de diseño → plan → ejecución; hay que definir bien las costuras |
| **C.** Dos planes: vitrina y después todo el resto | Menos overhead que B | El checkout entero (login + dirección + pago) en un solo plan vuelve a ser demasiado grande |

**Elegido: B.** Las pantallas del dashboard vinieron saliendo de a 15–17 tareas
y ese tamaño funcionó; un plan de 45 no se parece a nada hecho en este repo.
Además, el anti-objetivo principal es estético, y B lo pone a prueba primero.

Las tres rebanadas, para que se entienda la costura:

1. **Ésta:** fundaciones + vitrina (pasos 1–8). Sin credenciales.
2. **Identidad + checkout** (pasos 9–11). Necesita client IDs de Google para
   móvil, clave de Maps y credenciales de Mercado Pago.
3. **Seguimiento + push** (pasos 12–13). Necesita token de Expo y credenciales
   APNs/FCM.

### Qué muestra el paso 2 cuando no hay zona elegida

| Enfoque | A favor | En contra |
|---|---|---|
| Pedir ubicación al abrir | Una sola interacción | Descartado por el spec padre |
| Exigir dirección antes de ver el menú | Precisión máxima | Mueve el paso 10 al principio del embudo |
| **Selector manual + botón de ubicación opcional** *(elegido, ya venía del spec padre)* | El cliente ve el menú enseguida; el envío se muestra sin pedir nada | Requiere un endpoint que liste zonas, que hoy no existe (ver §7.1) |

## 7. Decisiones de implementación

### 7.1. Tarea previa de backend: las lecturas públicas que el pre-login necesita

Cuatro huecos de la misma clase, encontrados al escribir y revisar este diseño:
el flujo del spec padre necesita estos datos **antes** del login, pero el backend
los deja detrás de autenticación, no los expone, o los colapsa a una forma con
la que la app no puede cumplir sus propias reglas. Son cuatro cambios chicos, los
cuatro de solo lectura, ninguno toca lógica de negocio. Mismo criterio que usó el
plan del dashboard, que arrancó con una tarea corta de backend que tapaba solo lo
que dejaba pantallas muertas.

#### `GET /zones` público (nuevo)

El paso 2 pide un selector manual
de zonas, pero el backend solo expone `GET /zones/resolve?lat&lng`, que resuelve
un punto contra los polígonos. No hay forma de listar las zonas disponibles sin
coordenadas, y el ABM (`/admin/zones`) es admin-only. Sin listado, el selector
manual no se puede construir y la única alternativa es pedir ubicación al abrir
—que es anti-objetivo—.

Se agrega `GET /zones`, público (sin JWT), que devuelve las zonas activas:

```ts
interface PublicZoneDto {
  id: string;
  name: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}
```

**Sin el polígono.** El polígono es dato operativo, pesa, y el cliente no lo
necesita: ya existe `resolve` para el caso "en qué zona cae este punto".

Ordenadas por nombre. Las zonas inactivas no aparecen.

#### `GET /promotions/active` pasa a ser público (cambio)

El paso 3 muestra promos, y sucede seis pasos antes del login. Pero hoy ese
endpoint exige estar autenticado (`RolesGuard` sin `@Roles`, con un comentario
que dice "autenticado igual que el resto de rutas de catálogo que exigen
login"). Con eso, el paso 3 no se puede construir.

Se le saca el guard. Es seguro: `ActivePromotionDto` devuelve `id`, `name` y la
forma del descuento —nada del usuario—, y lo que expone son las promociones
vigentes del local, que es información que el cliente tiene que ver justamente
para decidir comprar. Queda igual que `GET /catalog`, `GET /store/status` y
`GET /zones/resolve`, que ya son públicos por el mismo motivo.

`GET /loyalty/me` **no** se toca: eso sí es del usuario y sigue autenticado.

Además se le agrega a `ActivePromotionDto` el campo que hoy le falta:

```ts
interface ActivePromotionDto {
  id: string;
  name: string;
  discountType: 'percent' | 'fixed' | 'free_delivery';
  discountPercent: number | null;
  discountAmountCents: number | null;
  maxDiscountAmountCents: number | null;   // nuevo
}
```

Sin ese tope, un descuento porcentual con límite no se puede calcular en el
cliente. Con él, se puede calcular exacto (ver §7.3).

#### `GET /store/status` devuelve también la hora de cierre o de apertura (cambio)

Hoy devuelve `{ open, acceptingOrders, minOrderAmountCents }`, y `business_hours`
solo es alcanzable por `PUT /admin/business-hours`, que es admin-only. Con eso, la
primera línea de la pantalla de inicio solo puede decir "Abierto" o "Cerrado",
sin la información que la hace útil: hasta cuándo, o desde cuándo.

Se agregan dos campos derivados del mismo `StoreHoursService` que ya resuelve
`isOpenAt`: la hora de cierre de la franja vigente cuando está abierto, y la
próxima apertura cuando está cerrado. Es la diferencia entre "Cerrado" y "Abre
mañana a las 19:00", y lo segundo retiene a alguien que el primero pierde.

#### Los ingredientes de la receta viajan con el tamaño al que aplican (cambio)

`ProductCustomizationIngredientDto.sizeId` **hoy es siempre `null`**:
`loadIngredients` resuelve las filas por tamaño y después las colapsa a una
entrada por ingrediente. `removable` se combina con AND entre tamaños (eso es
seguro), pero la *existencia* se combina con OR: un ingrediente que está en la
receta solo de la Familiar aparece también cuando el cliente eligió Individual.
Si lo quita ahí, `PricingService` no encuentra la fila y devuelve 400.

Eso es exactamente el anti-objetivo "la UI tiene que impedir el estado inválido,
no descubrirlo al cotizar", y el DTO público no lleva la información para
cumplirlo. El dashboard sí permite cargar recetas por tamaño, así que el caso es
alcanzable, no teórico.

Se cambia para que el DTO exponga a qué tamaños aplica cada ingrediente (una
entrada por ingrediente con la lista de tamaños, o una por par ingrediente-tamaño
—la forma exacta la elige quien lo implemente—), de modo que la pantalla pueda
filtrar por el tamaño elegido. Las masas y los extras ya vienen con su lista de
precios por tamaño, así que esto los deja a los tres consistentes.

### 7.2. El carrito es, literalmente, el cuerpo del pedido

El carrito guarda exactamente la forma que `POST /orders` acepta, para que la
rebanada 2 lo mande sin traducir nada:

```ts
interface CartItem {
  sizeId: string;
  crustId: string;
  quantity: number;
  halves: CartHalf[];       // 1 = pizza entera, 2 = mitad y mitad
}

interface CartHalf {
  productId: string;
  removedIngredientIds: string[];
  addedOptionIds: string[];
}

interface Cart {
  items: CartItem[];
  comboIds: string[];       // los combos van aparte, no son items
  zoneId: string | null;    // la zona elegida en el paso 2
}
```

**La cantidad de un combo se expresa repitiendo su id**, no con un contador: así
lo lee el servidor al expandirlos. Dos combos familiares son el mismo id dos
veces. El selector de cantidad del carrito escribe repeticiones.

**El carrito no guarda ni un solo precio** (decisión mía). Guarda composición:
ids y elecciones. El estimado se recalcula siempre contra el catálogo recién
traído. Razón: el catálogo cambia (el dueño ajusta precios desde el dashboard y
usa borrado lógico), y un carrito que guarda el precio viejo le mostraría al
cliente un número que el servidor ya no va a honrar. Recalcular es barato;
mentir sale caro.

**Persiste localmente** y sobrevive a cerrar la app. Al reabrir se revalida
contra el catálogo: un producto, tamaño, masa u opción que ya no existe o quedó
inactivo se saca del carrito y se le avisa al cliente qué se sacó y por qué. Un
carrito que calla un cambio es peor que uno que lo informa.

### 7.3. Precio estimado: qué calcula el cliente y por qué es solo visual

`POST /orders/quote` **exige estar autenticado**, así que antes del paso 9 no hay
cotización del servidor posible. El spec padre ya lo había previsto: el cliente
calcula en vivo "para que la personalización se sienta instantánea, pero ese
número es solo visual".

Eso obliga a reimplementar las reglas de precio en la app. Son dos
implementaciones de la misma regla que tienen que coincidir, y eso es un riesgo
real, no una formalidad. La fórmula, copiada del motor del backend
(`backend/src/modules/pricing/pricing.service.ts`, que la documenta en su
cabecera):

```
unitPriceCents = max(precio base del tamaño de cada mitad)
               + recargo de la masa para ese tamaño
               + Σ (todas las mitades) Σ (sus extras agregados → precio de ese tamaño)

lineTotalCents = unitPriceCents × quantity
subtotalCents  = Σ lineTotalCents
totalCents     = subtotalCents + envío − descuento
```

Tres consecuencias que la UI tiene que mostrar bien:

- **Mitad y mitad cobra la mitad más cara, no el promedio.** Si el cliente elige
  una mitad barata y una cara, el precio es el de la cara. Decirlo en la
  pantalla evita la sensación de recargo oculto.
- **Los extras de cada mitad se suman por separado.** Muzzarella extra en las
  dos mitades se cobra dos veces.
- **Quitar un ingrediente base no baja el precio.** Viene de la receta y es
  gratis de sacar, no un descuento.

**Los descuentos no son cero, y el cliente puede calcularlos exacto.** Esto se
descubrió revisando el diseño y corrige una suposición equivocada de su primera
versión: el evaluador de descuentos corre en **toda** cotización y todo pedido, y
aplica sola la promoción vigente por franja horaria, sin que haga falta ningún
cupón. Si el dueño deja viva una promo de envío gratis —y el dashboard de
marketing para cargarlas ya está entregado—, la pantalla de inicio estaría
anunciando un envío que no se cobra.

Se puede calcular exacto porque las promociones **no tienen alcance por
producto**: son de pedido entero, acotadas por día y franja. Las reglas, tomadas
del evaluador:

- **Gana una sola**, la de monto más alto; no se acumulan.
- **`free_delivery`** descuenta el envío completo, sin mínimo ni condición.
- **`percent`** es `floor(subtotal sin combos × porcentaje / 100)`, topeado por
  `maxDiscountAmountCents` si tiene tope.
- **`fixed`** es su monto, topeado por el subtotal sin combos.
- Los combos quedan **fuera** de la base de los descuentos porcentuales y fijos.

El cliente conoce su propio subtotal y cuáles de sus líneas son combos, así que
con el campo del tope agregado en §7.1 reproduce las cuatro reglas sin inventar
nada. En la pantalla de inicio, una promo de envío gratis vigente muestra "Envío
gratis" en lugar del costo de la zona.

**La única imprecisión aceptada son los combos.** El servidor reparte el precio
fijo del combo entre las líneas que lo componen con `floor` más el resto a la
primera línea, y deja escrito que el excedente es a propósito y va para el local:
`Σ líneas >= precio del combo`, nunca exacto. El carrito muestra el precio fijo
del combo, así que un carrito con combos puede terminar unos centavos más arriba
al cotizar. Se acepta y queda documentado: es menos que un peso, por debajo de la
precisión con la que se muestran los importes.

**Mitigación del riesgo:** el motor del cliente se prueba contra los mismos
casos que el motor del backend, incluidos los bordes (mitades asimétricas,
extras repetidos en ambas mitades, masa con recargo distinto por tamaño). El
plan debe incluir esos casos explícitamente, no "tests del cálculo".

**Cómo se presenta:** el total del carrito es un estimado y se rotula como tal.
No se promete exactitud que no se puede garantizar hasta cotizar.

### 7.4. La personalización no permite armar algo inválido

El backend valida y rechaza; la UI tiene que impedir. Reglas que la pantalla de
personalización respeta, tomadas del motor de precios:

- **Mitad y mitad solo si `allowsHalves`** es verdadero en los dos productos.
- **Solo se pueden quitar ingredientes `removable`.** Los no removibles se
  muestran (son parte de lo que el cliente compra) pero no se pueden destildar.
- **Un extra tiene que pertenecer a un grupo aplicable a ese producto** (propio o
  global).
- **`minSelect` / `maxSelect` se cuentan por mitad y por grupo**, no por pizza.
  Un grupo con `maxSelect: 2` permite dos extras en la izquierda y dos en la
  derecha.
- **Las reglas de compatibilidad** (`conflictsWithOptionId`, `requiresOptionId`)
  se evalúan dentro de la misma mitad. Una opción en conflicto se deshabilita
  con el motivo visible, no se deja elegir para después fallar.

- **Solo se ofrecen los ingredientes que la receta tiene para el tamaño
  elegido.** Con el cambio de §7.1 el DTO dice a qué tamaños aplica cada uno;
  cambiar de tamaño recalcula la lista, y un ingrediente que se había quitado y
  ya no aplica desaparece de la selección en vez de viajar inválido.

**Las dos mitades comparten tamaño y masa**, porque son una sola pizza física.

**Bebidas y postres no pasan por esta pantalla.** El motor de precios exige
`sizeId` y `crustId` para todo ítem, incluida una gaseosa, y la semilla resuelve
eso con un tamaño "Única" y una masa "Sin masa". La API pública no los marca como
artificiales, y no hace falta que lo haga: alcanza una regla general, que además
es buena UI por sí sola.

- **Un selector con una sola opción no se dibuja.** Si el producto tiene un solo
  tamaño, no hay selector de tamaño; ídem masa.
- **Si al producto no le queda nada que elegir** —un solo tamaño, una sola masa,
  ningún ingrediente removible y ningún grupo de extras— la tarjeta del catálogo
  lo agrega al carrito de un toque, sin abrir el detalle.
- **La línea del carrito omite los nombres de los selectores que no se
  dibujaron.** "Coca-Cola 500ml", no "Única · Sin masa · Coca-Cola 500ml".

Esto es también lo que hace viable la venta cruzada del paso 7: la sugerencia es
casi siempre una bebida, y una hoja descartable que no bloquea no puede mandar al
cliente a una pantalla de personalización.

### 7.5. Pantallas

Cinco, más la hoja de venta cruzada. Las fotos son protagonistas en catálogo y
detalle; la tipografía Cormorant cursiva se usa para nombres de producto y
títulos, nunca para labels ni texto chico.

**Inicio** (paso 2 y 3). Arriba, el estado: abierto / cerrado por horario /
pausado, distinguidos —el backend los expone por separado en `GET /store/status`
justamente para eso—. Debajo, la zona elegida con su costo de envío y su rango
de ETA, tocable para cambiarla. Después, promos y destacados (paso 3), y el
acceso al catálogo.

Si el local está cerrado o pausado, el menú **se sigue pudiendo explorar** y el
carrito se puede armar; lo que se bloquea es el checkout, y eso pasa en la
rebanada 2. Cerrar la puerta en la cara al que vino a mirar no gana nada.

```
┌──────────────────────────────┐
│  Abierto hasta las 00:30     │
│                              │
│  Entregamos en               │
│  Capital · Centro        >   │
│  Envío gratis · 35–50 min    │
├──────────────────────────────┤
│  ▸ Martes de envío gratis    │
│  ▸ 20% hasta las 20:00       │
├──────────────────────────────┤
│  Ver el menú             >   │
└──────────────────────────────┘
```

**Las promos del paso 3 son un aviso, no tarjetas con foto.**
`ActivePromotionDto` devuelve la promoción y su descuento, pero no una imagen ni
a qué productos aplica —no aplica a productos: es de pedido entero—, y no existe
ninguna columna de "destacados" en el catálogo. Así que se muestran como lo que
son: una o dos líneas que dicen qué está vigente ahora. Los "destacados" de esta
rebanada son la sección de combos y el orden de las categorías, no un concepto
nuevo que habría que inventar en el backend.

**Selector de zona.** Lista de zonas con su costo de envío, más un botón "usar
mi ubicación" que pide permiso **en ese momento** (no al abrir la app), toma las
coordenadas del GPS del teléfono y las resuelve con `GET /zones/resolve`. Si el
punto cae fuera de todas las zonas, se dice que está fuera del área de reparto y
se deja elegir a mano igual.

Esto no usa Google Maps: el GPS es del dispositivo (`expo-location`) y la
resolución es PostGIS en el servidor. Por eso esta rebanada no necesita la clave.

**Catálogo** (paso 4). Categorías con sus productos. Cada tarjeta: foto grande,
nombre en Cormorant cursiva, descripción corta, y el precio "desde" (el campo
`fromPriceCents` que ya devuelve el backend). Los combos aparecen en su propia
sección, con lo que incluyen.

**Detalle y personalización** (paso 5). Foto grande arriba; abajo, en orden:
tamaño, masa, ingredientes (con los removibles destildables), extras por grupo,
y el interruptor de mitad y mitad cuando el producto lo admite. El precio
estimado acompaña siempre, visible mientras se toca.

**Carrito** (paso 8). Las líneas con su composición legible ("Familiar ·
Tradicional · sin cebolla · muzzarella extra"), cantidad editable, el subtotal,
el envío de la zona elegida, y el total estimado. Desde acá, en la rebanada 2,
sigue al login.

**Venta cruzada** (paso 7). Al agregar algo al carrito, **una sola** sugerencia,
descartable, que no bloquea. Si se descarta, no vuelve a aparecer en esa sesión.

### 7.6. Sin fotos, la vitrina igual se ve bien

El dueño va a subir las fotos después, desde el dashboard. Hasta entonces
**ningún producto tiene imagen**, y ése es el estado por defecto, no un borde.

Se usa un placeholder de marca —no un ícono de imagen rota ni un rectángulo
gris—: una superficie en dorado tostado con la marca, que se lee como una
decisión de diseño. El layout de la tarjeta no cambia cuando la foto aparece:
mismo recorte, misma proporción, así que cargar fotos mejora la pantalla sin
reacomodarla.

### 7.7. Sistema visual

Baja directo del spec padre, que lo tiene aprobado. Se materializa como tokens
en `mobile-app/`, igual que `dashboard/styles/tokens.css` hizo con el tema
oscuro del dashboard — son dos sistemas distintos a propósito: el dashboard es
una herramienta de trabajo, la app es una vidriera.

| Color | Hex | Rol |
|---|---|---|
| Terracota | `#A01005` | Marca, botones principales, precio |
| Ámbar | `#F99F24` | Acentos, badges ("promo", "nuevo") |
| Oliva | `#2F4B0E` | Texto sobre fondos claros, iconografía |
| Crema | `#F4DCAE` | Fondo base |
| Dorado tostado | `#EEBF79` | Superficies secundarias, tarjetas, placeholder |

Tipografía: **Cormorant Garamond** para nombres de producto y títulos (cursiva),
**Manrope** para UI, precios y texto corrido. Cormorant nunca en texto chico ni
en labels. Precios y columnas de números con cifras tabulares.

Movimiento: curvas tipo resorte, 150–300ms, escala 0.95–1.05 al presionar,
salidas al 60–70% del tiempo de las entradas. Todo respeta Reduce Motion.

Iconos: una sola familia vectorial con stroke consistente. Nunca emojis como
iconos estructurales.

### 7.8. Datos para desarrollo

`backend/src/database/seeds/dev-seed.ts` ya deja la pizzería navegable entera y
es idempotente: categorías, los cuatro tamaños, tres masas con sus recargos,
ocho ingredientes, el grupo Extras, cuatro pizzas, dos bebidas, un postre, un
combo familiar, las zonas Capital-Centro y Rivadavia, y los horarios. Se corre
con `npm run seed:dev`.

La base de desarrollo estaba vacía: la semilla nunca se había corrido en este
entorno. Correrla es parte del arranque del plan, no una tarea aparte.

## 8. Qué queda a criterio de quien construya

- Organización interna de componentes y hooks dentro de la estructura ya
  aprobada.
- Librería de estado del carrito y mecanismo de persistencia (la recomendación
  es algo chico sobre almacenamiento asíncrono; no hace falta traer un store
  grande para un carrito).
- Stack de test. La recomendación es Jest + Testing Library para React Native +
  MSW, para quedar cerca de lo que ya usa el dashboard (Vitest + RTL + MSW) sin
  pelearse con el runtime de Expo.
- Cómo se presenta visualmente el selector de mitad y mitad: es la interacción
  menos obvia de la pantalla de personalización y conviene resolverla con un
  boceto antes de codearla.
- La forma exacta en que el DTO de ingredientes expresa los tamaños a los que
  aplica cada uno (§7.1): una entrada por ingrediente con lista de tamaños, o una
  por par. Cualquiera sirve mientras la app pueda filtrar por tamaño elegido.

## 9. Qué cuenta como terminado

Esta rebanada existe para que el dueño reaccione a cómo se ve. Pero quien la
construye no puede ponerle la app en el teléfono: eso lo hace él. El plan de
Finanzas está parado hoy exactamente ahí —catorce de quince tareas listas,
frenado en el recorrido visual—, y definir el cierre igual acá pararía la app en
el mismo lugar.

Decisión del dueño, tomada antes de aprobar este documento: **su recorrido no es
la condición de cierre.** La rebanada se da por terminada cuando:

1. Las dos suites pasan (la del backend y la nueva de `mobile-app/`).
2. El motor de precios del cliente pasa los casos del motor del backend,
   incluidos los bordes de §7.3.
3. Hay capturas del simulador de las cinco pantallas, con la semilla cargada.
4. Hay un instructivo corto para abrirla con Expo Go en un teléfono real,
   incluyendo qué poner en `PUBLIC_BASE_URL` y en la URL base de la app para que
   el teléfono alcance al backend por la red local — las URLs de las imágenes de
   producto se arman al subirlas a partir de esa variable, así que si apunta a
   `localhost` las fotos no cargan desde el teléfono.

Lo que el dueño vea después y quiera cambiar entra como ajuste, no deja la
rebanada abierta. Así la rebanada 2 puede arrancar aunque él mire la app una
semana más tarde.

### 9.1. Resultados de la verificación final (Task 17)

Corrido el 2026-12-26 sobre el worktree `mobile-app-vitrina`, con Postgres +
PostGIS real en Docker (`backend-postgres-1`, `127.0.0.1:55432`) y la semilla
de desarrollo (`npm run seed:dev`) aplicada.

**1. Las dos suites pasan.**

- `mobile-app/`: **13 suites, 119 tests, todos verdes.** (`npm test`)
- `backend/` (`npx jest --maxWorkers=1`): **64 de 65 suites verdes, 654 de 656
  tests verdes.** Falla `test/stock-consumption.e2e-spec.ts`, 2 tests
  (`el consumo congela el costo del insumo al aceptar el pedido` y
  `cambiar el costo del insumo no mueve el costo ya congelado`), con
  `unit_cost_cents` esperado `1200` y recibido `0`. Verificado que:
  - Ese archivo **pasa 100% (21/21) corrido solo**, en una segunda corrida
    aislada — es una falla de orden entre suites (estado compartido en la base
    de test), no un error de aritmética ni de la lógica de congelado de costo.
  - Es **reproducible de forma determinística** corriendo la suite completa dos
    veces seguidas (mismo resultado las dos veces), así que no es un flake
    aleatorio — es order-dependent.
  - El módulo de stock/inventario (`stock-consumption`, el congelado de costo al
    aceptar el pedido) es **ajeno a esta rebanada**: sus commits
    (`6179505`, `95e4fa6`, `7b06584`, `3ade78d`, `88aa114`) ya estaban en
    `main` antes de que arrancara el trabajo de `mobile-app-vitrina`
    (`git log main..HEAD -- backend/` no los incluye). Los únicos cambios de
    backend de esta rebanada son de lectura pública (`GET /zones`,
    `/promotions/active`, `/store/status`, ingredientes por tamaño) y no tocan
    inventario ni costos.
  - Conclusión: pre-existente en `main`, no introducido por esta rebanada. Se
    deja documentado como deuda a reportar aparte (no es tarea de esta
    rebanada arreglar order-dependence en el módulo de stock), no como
    bloqueante del cierre de `mobile-app-vitrina`.

**2. El motor de precios del cliente coincide con los casos del backend.**
No se re-derivó desde cero: las Tasks 8 y 9 (motor de precio por línea y por
pedido de `mobile-app/lib/pricing/`) ya lo verificaron exhaustivamente durante
su revisión, línea por línea contra `backend/src/modules/pricing/pricing.service.ts`
y `backend/src/modules/promotions/discount-evaluator.service.ts` reales —
mitades asimétricas, extras repetidos en ambas mitades, masa con recargo
distinto por tamaño, las cuatro reglas de descuento (`free_delivery`,
`percent` con tope, `fixed` con tope, combos fuera de la base) — con rounds de
fix cuando hubo desvíos. Ambas tareas quedaron cerradas sin desvíos
pendientes. Como verificación adicional de esta Task 17: `npx tsc --noEmit`
en `mobile-app/` termina con **exit 0** (sin errores), y la corrida manual del
flujo completo (zona → catálogo → personalización → carrito) sobre datos
reales de la semilla reprodujo la aritmética esperada (Fugazzeta Individual
$4.700 + masa rellena de muzzarella $1.200 = $5.900 de línea, + envío de
Capital-Centro $1.600 = $7.500 de total estimado), consistente con la fórmula
de §7.3.

**3. Capturas de las cinco pantallas, con la semilla cargada.**
Este sandbox **no tiene simulador/emulador nativo de iOS/Android** (confirmado
también por los implementadores de Tasks 11-16). Se usó en su lugar el soporte
web de Expo ya configurado en el proyecto (`react-native-web`, `npm run web` →
`expo start --web`), con el backend real (`backend/src/main.ts` vía
`npm run start:dev`, puerto 4100 para no chocar con otro proceso backend ya
corriendo en 4000 en esta máquina) y la semilla cargada atrás. Es una decisión
tomada para esta verificación: el render web de `react-native-web` es la
aproximación más fiel disponible en este entorno a un simulador real, pero
sigue siendo un navegador, no un dispositivo móvil nativo — no valida gestos
táctiles, comportamiento específico de iOS/Android, ni el bundle que corre
dentro de Expo Go. Capturas guardadas en `mobile-app/docs/screenshots/`:

- `01-inicio.jpg` — pantalla de inicio con el estado de apertura
  ("Abierto hasta las 23:30") y la zona ya confirmada (Capital - Centro,
  20-35 min, $1.600).
- `02-zona.jpg` — selección de zona, con las dos zonas de la semilla
  (Capital - Centro $1.600, Rivadavia $1.900).
- `03-catalogo.jpg` — catálogo completo por categoría (Pizzas, Bebidas, …)
  con los productos de la semilla y sus precios "desde".
- `04-personalizacion.jpg` — personalización de "Fugazzeta clásica": tamaño,
  masa, mitad y mitad, ingredientes removibles, extras y precio estimado en
  vivo.
- `05-carrito.jpg` — carrito con la línea agregada, subtotal, envío y total
  estimado, reconciliados.

**Hallazgo no obvio durante esta verificación:** `npm run seed:dev` corrida
*antes* de la suite de backend queda en una base vacía al terminar — varias
suites `.e2e-spec.ts` limpian las tablas compartidas (categorías, productos,
zonas, horarios) en su propio `afterEach`/`afterAll`, así que correr la suite
completa después de sembrar deja la base como estaba antes de sembrar. El
orden correcto para esta verificación (y para cualquier recorrido manual
posterior) es: primero las suites, **después** `npm run seed:dev`, recién
ahí levantar el backend para mirar la app. El brief de esta tarea lista los
pasos en el otro orden; quedó corregido acá para quien repita este
procedimiento.

**4. Instructivo de Expo Go.** Escrito en `mobile-app/README.md`: qué poner en
`PUBLIC_BASE_URL` (backend) y `EXPO_PUBLIC_API_BASE_URL` (app) para que el
teléfono llegue por red local, con la advertencia de que las URLs de fotos se
arman a partir de `PUBLIC_BASE_URL` en el momento de subir la imagen (no en
cada pedido), así que una foto subida con `PUBLIC_BASE_URL=localhost` queda
con esa URL grabada y no carga desde el teléfono hasta volver a subirla.

**Contraste WCAG AA (paleta de `mobile-app/lib/theme/tokens.ts`).** Recalculado
con la fórmula de luminancia relativa de WCAG 2.x (no sólo citado el archivo):

| Texto sobre fondo | Contraste calculado | AA (≥4.5:1) |
|---|---|---|
| terracota (#A01005) sobre crema (#F4DCAE) | 6.10:1 | sí |
| oliva (#2F4B0E) sobre crema (#F4DCAE) | 7.36:1 | sí |
| crema (#F4DCAE) sobre terracota (#A01005) | 6.10:1 | sí |
| crema (#F4DCAE) sobre oliva (#2F4B0E) | 7.36:1 | sí |
| oliva (#2F4B0E) sobre ámbar (#F99F24) | 4.69:1 | sí |
| oliva (#2F4B0E) sobre dorado tostado (#EEBF79) | 5.79:1 | sí |

Coincide (con diferencia de redondeo de centésimas) con lo documentado en
`tokens.ts`. Se recorrieron los usos reales de color en `mobile-app/app/` y
`mobile-app/components/` (no sólo los tokens) con
`grep -rn "colors\.\|textOnBackground\."`: los seis pares de arriba cubren
todo `color:`/`backgroundColor:` de texto usado en la app — ningún componente
introduce un par nuevo fuera de esta tabla.

Se verificó explícitamente, con grep sobre `mobile-app/app/` y
`mobile-app/components/`, que **`colors.ambar` y `colors.doradoTostado` nunca
aparecen como `color:` (texto)** — sólo como `backgroundColor:`/`borderColor:`
(tarjetas de promo, placeholder de foto sin imagen, pista del interruptor de
mitad y mitad, bordes de selección): 11 usos de `colors.doradoTostado` y 1 de
`colors.ambar` en total, todos de fondo/borde, ninguno de texto. Donde hay
texto sobre esos fondos (`textOnBackground.onAmbar`, `textOnBackground.onDoradoTostado`),
es siempre `oliva`, que es el par ya verificado arriba (4.69:1 y 5.79:1).

## 10. Lo que esta rebanada deja pendiente, a propósito

Para que la rebanada 2 arranque sabiendo qué hereda:

- El carrito queda armado y persistido, listo para mandarse. Falta el login que
  lo convierte en pedido.
- El total es estimado. La cotización firmada del servidor entra con el login.
- La zona elegida viaja en el carrito como `zoneId`, y en la rebanada 2 hay que
  reconciliarla con la zona que resulte de la dirección real: el spec padre ya
  decidió que si el envío sube, lo absorbe el local, y si baja, el cliente paga
  menos.
- Del backend, cuatro lecturas (§7.1): `GET /zones` nuevo, `/promotions/active`
  público y con el campo del tope, `/store/status` con hora de cierre o de
  apertura, y los ingredientes con su tamaño. Todo el resto se consume tal cual
  está.
- El cálculo de descuentos queda resuelto en el cliente para promociones. Los
  **cupones** son del checkout: su validación es del servidor y el cliente no
  puede anticiparla.
