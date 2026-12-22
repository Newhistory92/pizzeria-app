# Receta de producto (ingredientes por tamaño + visibilidad al cliente) — Design

## Intención y por qué

Hoy el editor de `/productos` carga nombre, categoría, foto y precio por
tamaño, pero no toca la receta del producto. El modelo de datos para la
receta ya existe (`product_ingredients`: producto + insumo + cantidad +
tamaño opcional) y ya está cableado al descuento de stock por venta
(`order_ingredient_consumptions`/`stock_movements`, en `inventory.service.ts`).
Lo que falta es la interfaz para cargarla, y un control de visibilidad: el
endpoint público que arma la lista de ingredientes para el cliente
(`GET /products/:id`, usado por `loadIngredients`) hoy devuelve **todas**
las filas de la receta (sin cantidad, pero con el nombre), así que un
ingrediente puramente interno como "masa" ya se vería en la lista del
cliente. El objetivo final del dueño es que el cliente vea qué lleva la
pizza (muzzarella, jamón, aceitunas) sin ver pesos ni los insumos
estructurales (masa, aceite, sal).

## Goals

- El admin arma la receta de un producto eligiendo insumos del catálogo
  existente (`ingredients`), con una cantidad por cada tamaño activo del
  producto (no una cantidad única para todos los tamaños).
- Cada fila de la receta tiene un check "visible para el cliente", que el
  admin decide fila por fila.
- El endpoint público de ingredientes sólo devuelve las filas marcadas
  como visibles (sigue sin devolver cantidades, como ya pasa hoy).
- El descuento de stock al vender sigue funcionando exactamente igual que
  hoy (ya está armado sobre `product_ingredients`): esta tarea sólo carga
  datos reales en una tabla que hoy está vacía desde el dashboard.

## Non-goals / anti-goals

- **No se administra `removable`** (el "sin cebolla" del pedido) desde
  esta UI. El valor que ya tenga cada fila se preserva al guardar, nunca
  se resetea a `false` por el solo hecho de tocar la receta.
- **No se crean insumos nuevos** desde este modal. El picker sólo elige
  entre los insumos que ya existen en el catálogo (`ingredients`); crear
  un insumo nuevo (ej. "jamón crudo") queda para la futura pantalla
  "Stock" (ya hay un link en el sidebar, sin pantalla construida todavía).
- **No se valida ni se muestra stock disponible** desde este modal (eso
  es la pantalla de Stock). Acá sólo se carga la receta.

## Constraints

- Mismas convenciones del repo: SQL crudo parametrizado (nunca
  repositorios TypeORM), sin introducir dinero de por medio en esta
  tarea (las cantidades ya son `numeric(10,3)`, existente).
- `product_ingredients` no lleva borrado lógico: son filas de receta, se
  reemplazan enteras al guardar (ver Decisión 3), no se les agrega
  `deleted_at`.

## Approach elegido

Ya charlado con el dueño: cantidad **por tamaño**, no una cantidad única
para todo el producto — si el stock tiene que descontar bien en cada
tamaño, una cantidad fija por ingrediente lo rompe desde el día uno (una
pizza grande lleva más queso que una chica).

## Decisiones (mías, con la razón — para que las revises, no para que las apruebes una por una)

1. **Columna nueva** `product_ingredients.visible_to_customer boolean not
   null default true`. Default `true` porque la mayoría de los
   ingredientes (muzzarella, jamón, aceitunas) sí se muestran; el admin
   destilda la minoría que no (masa, aceite, sal).
2. **Una fila por (producto, ingrediente, tamaño activo)** para todo lo
   que se cargue desde este editor — nunca `size_id` nulo para filas
   nuevas. Las filas legacy con `size_id` nulo que ya existan (p. ej. del
   seed de desarrollo) **no se borran**: siguen sirviendo de fallback
   para los tamaños que el editor no administra. Esto es seguro porque
   `recipeFor` (`inventory.service.ts`) resuelve por **override**, no por
   suma: carga primero las filas con `size_id` nulo y después las pisa
   con las del tamaño puntual, así que una fila explícita reemplaza a la
   genérica para ese tamaño y nunca se descuenta dos veces.
3. **Reemplazo acotado a los tamaños activos**: a diferencia de los
   tamaños (que nunca se borran del todo, sólo se desactivan), sacar una
   fila de ingrediente en la UI tiene que sacarla de verdad. Pero el
   `DELETE` se acota a los tamaños que el editor mostró (los activos):
   las filas de tamaños inactivos y las de `size_id` nulo quedan
   intactas. Si no, desactivar un tamaño y guardar la receta borraría en
   silencio su receta, y al reactivarlo descontaría cero stock sin dar
   ningún error. El editor manda la receta completa de los tamaños
   activos y el backend borra+reinserta sólo esas filas, en la misma
   transacción que ya usa `updateProduct`.
4. **`removable` se preserva, resuelto como lo resuelve el resto del
   código**: antes de borrar, el backend lee las filas existentes y para
   cada fila nueva copia el `removable` de la fila que matchee ese mismo
   `(ingredientId, sizeId)`; si no hay, el de la fila con `size_id` nulo
   de ese ingrediente; si tampoco, `false`. Es la misma resolución de
   override que ya usan `recipeFor` y `pricing.service.ts`, así que
   tocar la receta nunca prende ni apaga un "sin cebolla" de un tamaño
   por accidente. Un ingrediente puede quedar a la vez `removable` y
   oculto al cliente: esta UI no administra `removable`, así que no lo
   bloquea.
5. **Forma de la API por ingrediente, no por fila**: el checkbox es uno
   por ingrediente, así que `visibleToCustomer` viaja una sola vez por
   ingrediente, con las cantidades anidadas por tamaño (ver API). Si
   viajara por fila `(ingrediente, tamaño)`, el modelo permitiría un
   estado sin sentido (muzzarella visible en mediana y oculta en
   familiar) y habría que inventar una regla para leerlo. Anidado, ese
   estado no se puede representar.
6. **Celda vacía bloquea el guardado**: si un ingrediente está en la
   receta, tiene que tener cantidad en cada tamaño activo — incluido un
   tamaño recién agregado en ese mismo guardado. Una celda vacía o
   inválida marca el error ahí mismo y bloquea, igual que una celda de
   precio inválida. El motivo es el objetivo de la función: un tamaño sin
   receta descuenta cero stock y no avisa.
7. **Validación en el servidor, 400 y no 500**: se rechaza con 400 un
   `ingredientId` que no existe, un `sizeId` que no es del producto, y
   pares `(ingrediente, tamaño)` duplicados en el body. Sin eso, la
   constraint `UNIQUE` y las foreign keys salen como 500 desde adentro
   de la transacción.
8. **La respuesta pública colapsa a un ingrediente por entrada**: con
   filas densas por tamaño, `GET /products/:id` devolvería "muzzarella"
   una vez por tamaño. Colapsa a una entrada por ingrediente visible,
   con `sizeId: null` (que en este código ya significa "aplica a todos
   los tamaños") y `removable` en `true` sólo si lo es en todas sus
   filas. Hoy **todas** las filas de receta del seed tienen `size_id`
   nulo, así que esto devuelve exactamente lo mismo que la app del
   cliente recibe hoy, para todos los productos: ningún cambio de
   contrato en la práctica. La app del cliente vive fuera de este repo
   y no se puede probar desde acá — por eso la opción conservadora.
9. **Selector de insumos**: nuevo `GET /admin/ingredients` (no existía
   ningún listado, sólo alta/baja/edición) que devuelve `{ id, name, unit
   }[]` — lo mínimo que necesita el dropdown "+ agregar ingrediente". No
   expone stock ni costo acá (eso es la pantalla de Stock).
10. **La unidad no se edita por receta**: `unit` (g, kg, unidad, etc.) es
    del insumo, no de la fila de receta; se muestra de sólo lectura al
    lado de cada cantidad, igual para todos los tamaños de esa fila.
11. **Visibilidad filtrada de verdad**: `loadIngredients` (la que arma
    `GET /products/:id` para el cliente) agrega `and
    pi.visible_to_customer = true` a su `where`. Hoy no filtra nada —
    este es el cambio que cierra el hueco que el dueño encontró.

## API

- `GET /admin/products/:id` → agrega `ingredients:
  AdminProductIngredientDto[]`, una entrada por ingrediente de la receta:
  `{ ingredientId, ingredientName, unit, visibleToCustomer, quantities:
  [{ sizeId, quantityThousandths }] }`. Las filas legacy con `size_id` nulo se leen
  expandidas a una cantidad por cada tamaño activo, para que el editor
  siempre vea la grilla completa sin tener que saber cómo está guardado.
- `PATCH /admin/products/:id` → agrega `ingredients?:
  AdminProductIngredientInput[]` al body existente (mismo patrón que
  `sizes`, que ya convive en el mismo PATCH): `{ ingredientId,
  visibleToCustomer, quantities: [{ sizeId, quantityThousandths }] }[]`. Si la clave
  está presente, reemplaza la receta de los tamaños activos (ver
  Decisión 3); si está ausente (`undefined`), la receta no se toca —
  mismo contrato que ya tienen `sizes` y el resto de los campos
  opcionales de `UpdateProductInput`.
- `GET /admin/ingredients` → nuevo endpoint, admin-only, devuelve `{ id,
  name, unit }[]` ordenado por nombre.
- Cambio en `catalog.service.ts` (método privado `loadIngredients`,
  consumido por `GET /products/:id` público): agrega el filtro
  `visible_to_customer = true` y colapsa a una entrada por ingrediente
  (Decisión 11). La forma de `ProductCustomizationIngredientDto` no
  cambia: siguen siendo `{ id, name, sizeId, removable }`, con `sizeId`
  en `null`.

## UI (editor de producto, `product-editor.tsx`)

- Nueva sección "Ingredientes", mismo patrón visual que "Precios por
  tamaño" (un `fieldset` con una fila por ingrediente agregado).
- Por cada fila: nombre del ingrediente (de sólo lectura, ya elegido), un
  input de cantidad por cada tamaño activo del producto con la unidad al
  lado (ej. "200 g", "0,200 kg"), un checkbox "Visible para el cliente", y
  un botón para sacar la fila entera de la receta.
- "+ agregar ingrediente": select con los insumos que todavía no están en
  la receta (mismo patrón que "+ agregar tamaño" ya tiene para tamaños).
- Receta **vacía** es válida y no bloquea guardar: no todos los productos
  tienen receta (ej. una gaseosa). Lo que sí bloquea es un ingrediente
  **que está en la receta** con alguna celda vacía o inválida (Decisión
  6).
- Validación de cantidad: número mayor a 0, hasta 3 decimales, con **coma
  decimal y punto de miles**, exactamente la misma convención es-AR que ya
  usa `price.ts` (el punto NO es separador decimal: "0.200" se rechaza, no
  se interpreta como 0,2 ni como 200). El punto no puede significar dos
  cosas distintas en el mismo modal — ese es justo el bug que la revisión
  final del editor ya corrigió en los precios. A diferencia del precio,
  acá sí hacen falta decimales reales: 0,200 kg es un quinto de kilo. Una
  celda inválida bloquea el guardado y marca el error ahí mismo, mismo
  patrón que ya existe para errores de precio por tamaño.
- La cantidad viaja por la API como **entero en milésimas**
  (`quantityThousandths`), igual que la plata viaja en centavos
  (`basePriceCents`): sin floats en el JSON y sin ambigüedad de locale. El
  backend ya trabaja internamente en milésimas enteras
  (`toThousandths` en `inventory.service.ts`), así que es la misma unidad
  de punta a punta.
- Al agregar o reactivar un tamaño con la receta ya cargada, aparece una
  celda vacía por cada ingrediente, y hay que completarlas para poder
  guardar (Decisión 6).

## Qué queda para el implementador

- La migración exacta de la columna nueva.
- El texto exacto de los estados vacíos y de error (sigue el patrón ya
  usado en "Precios por tamaño").
- Nombres exactos de los tipos/DTOs nuevos en el dashboard
  (`dashboard/lib/products/types.ts`, `api.ts`) y el parser de cantidad
  (`dashboard/lib/products/quantity.ts` o similar, análogo a `price.ts`).
