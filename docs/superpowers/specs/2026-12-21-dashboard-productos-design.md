# Pantalla de Productos del dashboard — documento de diseño

**Fecha:** 2026-12-21
**Alcance:** dashboard (`/productos`) + cuatro endpoints de lectura nuevos en el backend
**Estado:** aprobado por el usuario tras la conversación de brainstorming del 2026-12-21

---

## 1. Intención y por qué

La sección **Operación** del sidebar tiene tres destinos: Pedidos, Productos y Stock.
Pedidos ya existe (tablero de arrastre, tema claro), Cocina existe como pantalla
aparte en `/cocina`, y **Productos es un link que hoy no lleva a ninguna página**.

La pantalla tiene que resolver dos trabajos muy distintos sobre el mismo catálogo:

1. **El del personal, en medio del servicio:** "se acabó la muzzarella, sacala de
   la carta ya". Tiene que ser un toque, sin abrir formularios, sin pensar.
2. **El del dueño, fuera del servicio:** mantener el menú — dar de alta un
   producto, corregir precios cuando aumentan, subir la foto, bajar algo que no
   se vende más.

El backend del catálogo ya está construido entero (productos, tamaños, masas,
ingredientes, modificadores, combos). Lo que falta es la pantalla, y cuatro
endpoints de lectura que nunca se necesitaron porque hasta ahora el único
consumidor del catálogo era la app del cliente.

## 2. Objetivos

- El personal prende y apaga la disponibilidad de un producto con **un solo
  toque desde la grilla**, sin abrir nada.
- El dueño puede **dar de alta, editar y sacar de circulación** productos:
  nombre, descripción, categoría, foto, precios por tamaño, mitad y mitad.
- La pantalla **se siente parte del mismo sistema** que Cocina y Pedidos: mismo
  tema claro, mismas tarjetas, mismas sombras, mismo lenguaje de botones.
- Un producto **sin foto se ve intencional, no roto** — hoy ningún producto de
  la base tiene imagen, así que ese es el estado inicial de toda la grilla.

## 3. No-objetivos (quedan para después, no se construyen ahora)

Todos tienen backend funcionando; simplemente no tienen pantalla en esta vuelta.

- **Masas** (`crusts`) y sus precios por tamaño.
- **Ingredientes** y las recetas que alimentan el descuento de stock.
- **Grupos de modificadores** y sus opciones ("Extras: muzzarella extra…").
- **Combos.**
- **Crear, renombrar, reordenar o desactivar categorías.** El editor elige entre
  las categorías que ya existen.
- **Crear o renombrar tamaños.** Igual que categorías: se eligen, no se crean.
- **Reordenar productos** dentro de una categoría.
- **Recuperar un producto borrado.** El backend no tiene endpoint de restore y no
  se agrega acá.

## 4. Anti-objetivos (esto estaría fallado aunque funcione)

- Que marcar "se acabó" obligue a abrir un formulario, o tarde más de un toque.
- Que un precio mal cargado se guarde en silencio. La plata va en centavos
  enteros y un error acá se cobra mal a un cliente real.
- Que la grilla recién estrenada parezca rota por no tener fotos todavía.
- Que el personal vea botones de edición que el backend le va a rechazar con 403.

## 5. Restricciones

**Del repo (no negociables, ver memoria del proyecto):**

- Plata **siempre en centavos enteros**, nunca float. Las columnas terminan en
  `_cents`.
- Lógica de negocio con **SQL parametrizado crudo** (`manager.query` /
  `dataSource.query`), nunca repositorios de TypeORM.
- Borrado **lógico** (`deleted_at`), nunca `DELETE` físico: los pedidos viejos
  referencian productos por snapshot.
- Los tests del backend sólo corren si el archivo termina en `*.e2e-spec.ts`, y
  la suite completa necesita `--maxWorkers=2`.

**Del backend de catálogo tal como está hoy:**

- `GET /admin/products` (admin + staff) ya devuelve lo justo para la grilla:
  `id, categoryId, categoryName, name, imageThumbUrl, active, deletedAt,
  fromPriceCents`. `fromPriceCents` es el mínimo de los tamaños activos, y es
  `null` (nunca `0`) cuando el producto no tiene ningún tamaño activo con precio.
- `PATCH /admin/products/:id/availability` es **el único endpoint de catálogo que
  staff puede tocar**. Todo el resto es admin-only.
- `POST /admin/products/:id/image`: multipart, campo `file`, límite 8 MB, genera
  dos WebP (1200 px detalle, 600 px tarjeta). **Exige que el producto ya exista.**
- `PATCH /admin/products/:id` acepta `sizes: {sizeId, basePriceCents, active?}[]`
  y hace **upsert, no borrado**: se puede sacar un tamaño de la venta mandando
  `active: false`, pero no se puede eliminar la fila.
- `AdminProductDto` (lo que devuelven create/update) **no incluye los tamaños**.

**Del dashboard tal como está hoy:**

- Next.js 16.5 / React 19.3 / Tailwind v4 / TanStack Query v5 / Vitest + RTL + MSW.
- Tema claro de piso: clase `.theme-ops-light` sobre el contenedor raíz opaco de
  la pantalla, más `bg-[color:var(--color-bg)]` explícito porque el `<main>` del
  shell no trae fondo propio. Todo componente que consume tokens por variable CSS
  hereda el tema sin tocar su código.
- El patrón de diálogo existente es **modal centrado** (`OrderDetail`):
  `fixed inset-0 z-50 flex items-center justify-center`, telón
  `bg-[color:var(--surface-scrim)]`, panel `SURFACE_RAISED` con `max-w-2xl`.

## 6. Los huecos del backend

Cuatro cosas que la pantalla necesita y que la API no ofrece hoy. Las cuatro son
de **sólo lectura**; no se toca nada de escritura.

| Falta | Por qué la pantalla lo necesita |
|---|---|
| Leer un producto con sus tamaños y precios | Para editar precios hay que mostrarlos primero. La lista sólo trae el mínimo (`fromPriceCents`) y `AdminProductDto` no trae tamaños. |
| Listar **categorías** | El selector de categoría del editor. No hay ningún `GET` de categorías en el admin. |
| Listar **tamaños** | La fila "+ agregar tamaño" del editor. Tampoco hay `GET` de tamaños en el admin. |
| Ver tamaños **desactivados** | El endpoint público de detalle filtra `ps.active = true`, así que esconde justo el tamaño que el admin quiere reactivar. |
| Saber **cuántos** tamaños activos tiene un producto | La tarjeta dice `desde $4.500` con varios tamaños y `$1.500` con uno solo. `fromPriceCents` no alcanza para distinguir los dos casos. |

**Decisión:** se agregan tres endpoints admin de lectura y un campo a uno que ya
existe.

- `GET /admin/products/:id` → `AdminProductDetailDto`: todo `AdminProductDto` más
  `sizes: { sizeId, sizeName, basePriceCents, active }[]`, **sin filtrar por
  `active`** y ordenados por `sizes.sort_order`. Roles: admin.
- `GET /admin/categories` → `{ id, name, sortOrder, active }[]`, todas. Roles: admin.
- `GET /admin/sizes` → `{ id, name, sortOrder }[]`, todos. Roles: admin.
- `GET /admin/products` suma **`activeSizeCount`** a `AdminProductListItem`. Sale
  de la misma subconsulta que ya calcula `fromPriceCents` (agregarle un
  `count(*)` al `group by` que ya está), así que no cuesta una consulta más. Se
  descartó resolverlo diciendo siempre "desde": leer `desde $1.500` en una
  Coca-Cola, que tiene un solo precio, es simplemente incorrecto.

Ningún endpoint de **escritura** se modifica. El alta, la edición, la foto y la
disponibilidad usan los que ya existen, tal como están.

Se descartó reusar el endpoint público `GET /catalog/products/:id`: esconde los
tamaños desactivados y arrastra masas, ingredientes y modificadores que esta
pantalla no usa. Se descartó engordar `GET /admin/products` con los tamaños de
todos los productos: manda en cada carga de pantalla datos que sólo se usan al
abrir un producto puntual.

Se eligieron tres endpoints convencionales en lugar de uno solo
(`GET /admin/catalog-options`) porque categorías y tamaños van a tener su propio
ABM cuando lleguen los no-objetivos, y estos `GET` se reusan tal cual.

## 7. La pantalla

### 7.1 Grilla

Ruta `/productos`, dentro del shell (sidebar + topbar), con
`.theme-ops-light` y fondo opaco propio, igual que `/pedidos`.

De arriba hacia abajo:

- **Barra de herramientas:** buscador por nombre, chips de filtro por categoría
  (`Todas` + una por categoría), y el botón **Nuevo producto** (sólo admin).
- **Una sección por categoría**, con el nombre de la categoría como encabezado, y
  debajo una grilla de tarjetas.
- **Tarjeta:** foto (relación fija, esquinas redondeadas), nombre, precio y, en el
  pie, el estado en texto más el interruptor de disponibilidad.

**De dónde salen las categorías de la grilla:** de los propios productos
(`categoryId` + `categoryName`, que `GET /admin/products` ya trae), **no** de
`GET /admin/categories`. El endpoint de categorías es admin-only, y la grilla la
mira también el personal: pedirlo desde acá le daría 403. Como efecto buscado,
una categoría sin ningún producto no genera una sección vacía. `GET
/admin/categories` se usa únicamente dentro del editor, que ya es admin-only.

**Precio en la tarjeta** (usa `activeSizeCount`, ver §6):
- `activeSizeCount > 1` → `desde $4.500` (el `fromPriceCents`).
- `activeSizeCount === 1` → `$1.500`, sin "desde".
- `fromPriceCents === null` → `Sin precio`, en el color de advertencia, porque es
  un producto que no se puede vender.

**Producto sin foto:** recuadro con el fondo hundido del tema y la inicial del
producto en grande, centrada. No un ícono de imagen rota ni un cuadro vacío.

**Producto inactivo:** la tarjeta se muestra **atenuada** (no se esconde — ese es
el punto del interruptor) con el texto `Agotado` y el interruptor apagado.

**Producto borrado (`deletedAt`):** no se pide con `includeDeleted`, así que no
aparece. Eliminar un producto lo saca de la pantalla y no hay vuelta atrás desde
acá.

### 7.2 El interruptor

Es la acción más importante de la pantalla y la única que puede hacer el personal.

- Un toque llama a `PATCH /admin/products/:id/availability`.
- Es **optimista**: la tarjeta cambia de estado en el acto y se revierte sola si
  la llamada falla, mostrando el error.
- Mientras la llamada está en vuelo, ese interruptor queda deshabilitado; el resto
  de la grilla sigue usable.
- Tocar el interruptor **no** abre el editor.

### 7.3 El editor

Modal centrado, mismo patrón que `OrderDetail`. Se abre al tocar el cuerpo de una
tarjeta (sólo admin) o con **Nuevo producto**.

Contenido, en orden:

- **Foto:** zona de arrastrar-y-soltar con vista previa, más "Cambiar" y "Quitar".
- **Nombre** (requerido), **Categoría** (selector), **Descripción** (opcional).
  El selector ofrece las categorías **activas**, más la categoría actual del
  producto aunque esté inactiva: si no, abrir y guardar un producto de una
  categoría dada de baja lo reasignaría a otra sin que nadie lo pida. La
  categoría inactiva se muestra marcada como tal. En la grilla, los productos de
  una categoría inactiva aparecen normalmente, en su sección: esconderlos haría
  desaparecer productos sin explicación.
- **Precios por tamaño:** una fila por tamaño que el producto ya tiene, con el
  precio editable y una casilla "a la venta" (que escribe `active` del tamaño).
  Abajo, "+ agregar tamaño", que ofrece los tamaños que al producto le faltan.
- Casilla **Permite mitad y mitad**.
- Casilla **Disponible para la venta**.
- Pie: **Eliminar** a la izquierda, **Cancelar** y **Guardar** a la derecha.

**El campo de precio** se escribe en pesos, con centavos opcionales
(`4500` y `4500,50` son los dos válidos), y se convierte a centavos enteros al
enviar. Acepta centavos a propósito: `formatMoneyFromCents` ya los muestra cuando
no son cero, así que un campo de pesos redondos convertiría en silencio el precio
de un producto que los tuviera — justo el anti-objetivo de §4. Se valida que el
resultado sea un entero mayor a cero; un precio inválido se marca en su fila y
bloquea el guardado.

**Qué se exige para guardar:**
- Nombre no vacío.
- Todos los precios cargados, válidos.
- **Al menos una fila de tamaño con precio válido.** No se exige que alguna esté
  "a la venta": un producto con todos los tamaños despausados es legítimo (es un
  producto pausado por tamaño) y la grilla ya lo muestra como `Sin precio`.

**Disponible para la venta** se guarda con el mismo `PATCH /admin/products/:id`
que el resto del formulario, no con el endpoint de disponibilidad. El de
disponibilidad queda reservado para el interruptor de la grilla, que es el único
camino que tiene el personal. Las dos rutas invalidan la misma clave de caché de
productos, así que no pueden quedar peleadas.

**Eliminar** pide confirmación, diciendo que no se puede deshacer.

### 7.4 La foto

**La foto elegida no se sube hasta que se aprieta Guardar**, ni al crear ni al
editar. El modal la retiene en memoria y muestra la vista previa desde el
archivo local. Esto importa porque `POST /admin/products/:id/image` **no es
reversible**: por dentro persiste las URLs en el producto apenas termina. Si se
subiera al elegir el archivo, "Cancelar" dejaría la foto nueva ya guardada, que
es exactamente lo contrario de lo que esa palabra promete.

**Al crear**, la API exige que el producto exista antes de aceptarle una imagen.
Eso **no se le traslada al usuario**: elige la foto, aprieta Guardar, y el modal
hace por dentro `POST /admin/products` y después `POST /admin/products/:id/image`.

- Si la creación falla, no se sube nada y el modal queda abierto con el error.
- Si la creación sale bien pero **la imagen falla**, el producto queda creado: el
  modal se cierra, la grilla se refresca y se avisa que la foto no se pudo subir
  y que se puede reintentar editando el producto. Nunca se borra un producto
  recién creado por un fallo de imagen.

**Al editar**, la misma secuencia: primero `PATCH /admin/products/:id` con el
formulario, después la imagen si se eligió una nueva. Mismo criterio ante fallo
parcial — los datos quedan guardados y se avisa que la foto no.

**Quitar la foto** no tiene endpoint propio: se hace con
`PATCH /admin/products/:id` mandando `imageUrl: null` e `imageThumbUrl: null`.
Los dos WebP quedan huérfanos en disco. Se acepta el costo: es un local único con
decenas de productos, y construir borrado de archivos (con el riesgo de borrar
una imagen que todavía referencia un pedido viejo) es más trabajo y más peligro
del que justifica el espacio que se ahorra.

### 7.5 Permisos en la interfaz

El backend es la autoridad real; la interfaz sólo evita ofrecer lo que va a ser
rechazado, igual que hace `nav-items.ts`.

| | Personal (staff) | Dueño (admin) |
|---|---|---|
| Ver la grilla | sí | sí |
| Interruptor de disponibilidad | sí | sí |
| Abrir el editor | no | sí |
| Nuevo producto | no | sí |
| Eliminar | no | sí |

## 8. Enfoques considerados

**Forma de la lista** — se eligió **grilla de tarjetas con foto**.
Se descartó una **tabla densa** (entra todo de un saque y es cómoda para comparar
precios desde la compu, pero los objetivos táctiles quedan chicos para el uso en
servicio y la foto no cuenta) y **filas grandes por categoría** (buen punto medio,
pero el usuario prefirió el peso visual de la foto y la continuidad con el tablero
de cocina).

**Dónde se edita** — se eligió **modal centrado**.
Se descartó el **panel lateral** deslizante: es más cómodo para cargar muchos
productos seguidos, pero es un patrón nuevo para este dashboard, y esa carga
masiva pasa una vez al principio. El modal ya existe construido y probado en
`OrderDetail`.

**Cómo se leen los precios para editarlos** — se eligió **endpoints admin nuevos**.
Alternativas descartadas en §6.

**Dónde cae el trabajo** — **un solo diseño y un solo plan**, con los endpoints de
backend como primeras tareas. Darle su propio ciclo de diseño y PR a tres `GET`
de lectura sería más ceremonia que trabajo.

## 9. Lo que queda a criterio de quien lo construya

- Nombres de archivos y de componentes, y cómo se parte la pantalla en piezas.
- Estructura concreta de las queries y mutaciones de React Query, claves de caché
  e invalidaciones.
- Cómo se muestran los estados de carga de la grilla (esqueleto, spinner) y el
  estado vacío.
- Debounce del buscador y si el filtro por categoría vive en la URL.
- Diseño exacto de la zona de arrastrar-y-soltar de la foto y su recorte previo.
- Organización de los tests, siempre que cubran: el toque del interruptor
  (incluida la reversión ante fallo), la validación de precios (incluido un
  precio con centavos), el alta con foto en dos pasos, el caso de imagen fallida
  tras creación exitosa, y que **Cancelar no deje ninguna foto subida**.
- En el backend: si los tres `GET` nuevos viven en `CatalogService` o directo en
  el controller, siguiendo lo que ya hace el módulo.
