# App móvil — Rebanada 1: fundaciones y vitrina — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que un cliente abra la app en su teléfono, vea si el local está abierto y cuánto sale el envío a su zona, explore el menú, arme una pizza como la quiere y la deje en el carrito — todo sin login y sin ninguna credencial externa.

**Architecture:** cuatro cambios de solo lectura en el backend que abren al público los datos que el flujo pre-login necesita, y después un proyecto Expo nuevo (`mobile-app/`) con expo-router. El carrito guarda exactamente el cuerpo que `POST /orders` acepta, y un motor de precio del lado del cliente replica las reglas del backend para mostrar un estimado en vivo; ese número es visual, el servidor sigue siendo la autoridad.

**Tech Stack:** React Native + Expo (TypeScript, expo-router), Jest + @testing-library/react-native + MSW. Backend NestJS 11 + Fastify ya existente.

**Spec:** `docs/superpowers/specs/2026-12-26-mobile-app-vitrina-design.md`

**Spec padre:** `docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`

## Global Constraints

- Plata siempre en **centavos enteros**, nunca float. Formato es-AR: coma decimal, punto de miles.
- El cliente **nunca manda un precio**. Todo lo que calcula es visual.
- Backend: lógica de negocio con **SQL parametrizado crudo** (`dataSource.query`), nunca repositorios de TypeORM.
- Backend: los tests solo corren si el archivo termina en **`*.e2e-spec.ts`**. Suite completa con `--maxWorkers=1`.
- Ninguna tarea puede depender de una credencial de Google, Mercado Pago ni Expo.
- Paleta: terracota `#A01005`, ámbar `#F99F24`, oliva `#2F4B0E`, crema `#F4DCAE`, dorado tostado `#EEBF79`.
- Tipografía: **Cormorant Garamond** (cursiva) para nombres de producto y títulos; **Manrope** para UI, precios y texto corrido. Cormorant nunca en texto chico ni labels. Cifras tabulares en precios.
- Contraste **4.5:1 (WCAG AA)** en todo par texto/fondo. Ámbar y dorado tostado nunca para texto chico.
- Movimiento: curvas resorte, 150–300ms, escala 0.95–1.05 al presionar, salidas al 60–70% de las entradas. **Todo respeta Reduce Motion.**
- Iconos: una sola familia vectorial con stroke consistente. Nunca emojis como iconos estructurales.
- `mobile-app/` es un proyecto independiente, como `backend/` y `dashboard/`: no hay workspaces en la raíz.

## Review Focus

1. **Promoción de envío gratis vigente:** la pantalla de inicio y el total del carrito tienen que mostrar envío 0, no el costo de la zona. Test en Task 9 y Task 12.
2. **Ingrediente que solo existe en la receta de un tamaño:** al cambiar el tamaño elegido tiene que desaparecer de la lista, y si estaba quitado no puede viajar en el carrito. Test en Task 4 y Task 14.
3. **`maxSelect`/`minSelect` se cuentan por mitad y por grupo, no por pizza:** un grupo con `maxSelect: 2` permite dos extras en cada mitad. Test en Task 14.
4. **Carrito persistido contra un catálogo que cambió:** producto desactivado o borrado, tamaño o masa que ya no existe — se saca del carrito y se avisa qué se sacó. Test en Task 10.
5. **Producto sin foto:** placeholder de marca con el mismo recorte que una foto, sin que el layout se mueva cuando la foto aparezca. Test en Task 13.

---

## Tasks 1–4: backend, las lecturas públicas que faltan

### Task 1: `GET /zones` público

**Files:**
- Modify: `backend/src/modules/delivery/zones.controller.ts`
- Test: `backend/test/zones-public.e2e-spec.ts` (crear)

**Interfaces:**
- Produces: `GET /zones` → `PublicZoneDto[]`, sin JWT.

```ts
export interface PublicZoneDto {
  id: string;
  name: string;
  deliveryFeeCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
}
```

- [ ] **Step 1: Escribir el test que falla**

En `backend/test/zones-public.e2e-spec.ts`, siguiendo el patrón de los e2e existentes del módulo (levantan la app Nest completa):

- `GET /zones` sin token responde 200 y un array.
- Con dos zonas activas sembradas, devuelve las dos con `id`, `name`, `deliveryFeeCents`, `etaMinMinutes`, `etaMaxMinutes`, **ordenadas por `name` ascendente**.
- La respuesta **no** incluye ninguna clave de polígono.
- Una zona inactiva no aparece.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npx jest test/zones-public.e2e-spec.ts`
Expected: FAIL con 404 en `GET /zones`.

- [ ] **Step 3: Implementar `list(): Promise<PublicZoneDto[]>` en `ZonesController`**

Método `@Get()` en el controller que ya existe (que hoy solo tiene `@Get('resolve')`). Lee con SQL crudo las zonas activas, ordenadas por nombre. No expone el polígono.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `cd backend && npx jest test/zones-public.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `cd backend && npx jest --maxWorkers=1`
Expected: todo verde.

- [ ] **Step 6: Commit**

### Task 2: `GET /promotions/active` público y con el tope del descuento

**Files:**
- Modify: `backend/src/modules/promotions/promotions.controller.ts` (sacar el guard de `ActivePromotionsController`)
- Modify: `backend/src/modules/promotions/discount-evaluator.service.ts` (`ActivePromotionDto` y la consulta que lo arma)
- Test: `backend/test/promotions-public.e2e-spec.ts` (crear)

**Interfaces:**
- Produces: `GET /promotions/active` → `ActivePromotionDto[]`, sin JWT.

```ts
export interface ActivePromotionDto {
  id: string;
  name: string;
  discountType: DiscountType;          // 'percent' | 'fixed' | 'free_delivery'
  discountPercent: number | null;
  discountAmountCents: number | null;
  maxDiscountAmountCents: number | null;   // nuevo
}
```

- [ ] **Step 1: Escribir el test que falla**

- `GET /promotions/active` **sin token** responde 200 (hoy responde 401).
- Una promoción vigente con tope devuelve `maxDiscountAmountCents` con su valor.
- Una promoción sin tope devuelve `maxDiscountAmountCents: null`.
- Una promoción fuera de su franja horaria no aparece.
- La respuesta no trae ningún dato del usuario.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npx jest test/promotions-public.e2e-spec.ts`
Expected: FAIL con 401.

- [ ] **Step 3: Sacar `@UseGuards(RolesGuard)` de `ActivePromotionsController` y agregar `maxDiscountAmountCents` al DTO**

`PromotionsController` (el de `/loyalty`) **no se toca**: `GET /loyalty/me` sigue autenticado. El campo nuevo sale de la columna que la consulta de `activePromotions` ya lee para evaluar.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `cd backend && npx jest test/promotions-public.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `cd backend && npx jest --maxWorkers=1`
Expected: todo verde. Si algún e2e existente afirmaba el 401 de este endpoint, se actualiza acá.

- [ ] **Step 6: Commit**

### Task 3: `GET /store/status` dice hasta cuándo abre, o desde cuándo

**Files:**
- Modify: `backend/src/modules/store/store.controller.ts`
- Modify: `backend/src/modules/store/store-hours.service.ts` (agregar la resolución de la franja)
- Test: `backend/test/store-status-hours.e2e-spec.ts` (crear)

**Interfaces:**
- Produces:

```ts
export interface StoreStatusResponse {
  open: boolean;
  acceptingOrders: boolean;
  minOrderAmountCents: number;
  closesAt: string | null;   // 'HH:MM' local; null si está cerrado
  opensAt: string | null;    // 'HH:MM' local de la próxima apertura; null si está abierto
}
```

- [ ] **Step 1: Escribir el test que falla**

Con horarios sembrados y la hora controlada:

- Local abierto → `open: true`, `closesAt` con la hora de cierre de la franja vigente, `opensAt: null`.
- Local cerrado → `open: false`, `opensAt` con la hora de la próxima apertura, `closesAt: null`.
- Una franja que **cruza la medianoche** (abre 20:00, cierra 01:00) consultada a las 00:30 → `open: true` y `closesAt: '01:00'`.
- Sin ningún horario cargado → `open: false`, `opensAt: null`, sin romper.
- `acceptingOrders` y `minOrderAmountCents` siguen comportándose igual que antes.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npx jest test/store-status-hours.e2e-spec.ts`
Expected: FAIL — los campos no existen.

- [ ] **Step 3: Implementar la resolución de franja en `StoreHoursService` y exponerla en el controller**

El servicio ya resuelve `isOpenAt` con cruce de medianoche y zona horaria de `store_settings`; esto reusa esa resolución para devolver también el borde de la franja. Hora local en formato `HH:MM`.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `cd backend && npx jest test/store-status-hours.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `cd backend && npx jest --maxWorkers=1`
Expected: todo verde.

- [ ] **Step 6: Commit**

### Task 4: los ingredientes de la receta viajan con su tamaño

**Files:**
- Modify: `backend/src/modules/catalog/catalog.service.ts` (`ProductCustomizationIngredientDto` y `loadIngredients`)
- Test: `backend/test/catalog-ingredients-per-size.e2e-spec.ts` (crear)

**Interfaces:**
- Produces: reemplaza el campo `sizeId: string | null` (que hoy es **siempre** `null`) por la resolución por tamaño.

```ts
export interface ProductCustomizationIngredientDto {
  id: string;
  name: string;
  perSize: Array<{ sizeId: string; removable: boolean }>;
}
```

Un ingrediente aparece en `perSize` **solo** para los tamaños activos donde está en la receta y es visible al cliente. `removable` ya no se combina con AND entre tamaños: va el valor real de cada tamaño.

- [ ] **Step 1: Escribir el test que falla**

`GET /catalog/products/:id` de un producto con tres tamaños activos:

- Un ingrediente genérico (`size_id is null`) aparece con una entrada por cada tamaño activo.
- Un ingrediente cargado solo para Familiar aparece con **una sola** entrada, la de Familiar.
- Un ingrediente `removable: true` en Familiar y `false` en Individual devuelve `removable` distinto en cada entrada (hoy el AND los colapsa a `false` en los dos).
- Un ingrediente con `visible_to_customer: false` en un tamaño no tiene entrada para ese tamaño.
- Un producto sin receta devuelve `ingredients: []`.

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `cd backend && npx jest test/catalog-ingredients-per-size.e2e-spec.ts`
Expected: FAIL — el DTO trae `sizeId: null`.

- [ ] **Step 3: Cambiar `loadIngredients` para emitir `perSize`**

El método ya resuelve por par `(ingrediente, tamaño)` en un mapa interno antes de colapsar; el cambio es dejar de colapsar y emitir ese mapa agrupado por ingrediente, ordenado por nombre de ingrediente.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `cd backend && npx jest test/catalog-ingredients-per-size.e2e-spec.ts`
Expected: PASS

- [ ] **Step 5: Correr la suite completa**

Run: `cd backend && npx jest --maxWorkers=1`
Expected: todo verde. Los e2e existentes que afirmen `sizeId` en este DTO se actualizan acá.

- [ ] **Step 6: Commit**

---

## Tasks 5–17: la app

### Task 5: el proyecto Expo y su arnés de test

**Files:**
- Create: `mobile-app/` (proyecto nuevo)
- Create: `mobile-app/app/_layout.tsx`, `mobile-app/app/index.tsx`
- Create: `mobile-app/jest.config.js`, `mobile-app/test/setup.ts`
- Create: `mobile-app/test/smoke.test.tsx`
- Modify: `.gitignore` de la raíz si hace falta ignorar artefactos de Expo

**Interfaces:**
- Produces: `npm test` y `npm start` dentro de `mobile-app/`; enrutado con expo-router; TypeScript estricto.

- [ ] **Step 1: Crear el proyecto**

`create-expo-app` con plantilla TypeScript y expo-router, dentro de `mobile-app/`. SDK estable vigente. La estructura de carpetas sigue la aprobada en el spec padre: `app/`, `components/`, `hooks/`, `lib/`, `store/`, `types/`.

- [ ] **Step 2: Configurar Jest + @testing-library/react-native + MSW**

- [ ] **Step 3: Escribir el test de humo**

`test/smoke.test.tsx`: renderiza la pantalla raíz y afirma que aparece un texto de marca. Sirve para probar que el arnés corre, nada más.

- [ ] **Step 4: Correr el test**

Run: `cd mobile-app && npm test`
Expected: PASS

- [ ] **Step 5: Verificar el typecheck**

Run: `cd mobile-app && npx tsc --noEmit`
Expected: exit 0

- [ ] **Step 6: Commit**

### Task 6: sistema visual

**Files:**
- Create: `mobile-app/lib/theme/tokens.ts`, `mobile-app/lib/theme/typography.ts`, `mobile-app/lib/theme/motion.ts`
- Create: `mobile-app/components/ui/text.tsx`, `mobile-app/components/ui/button.tsx`, `mobile-app/components/ui/price.tsx`
- Test: `mobile-app/test/theme.test.tsx`

**Interfaces:**
- Produces:
  - `colors` con las cinco claves de la paleta, valores exactos de Global Constraints.
  - `<AppText variant="display" | "title" | "body" | "label">` — `display` y `title` en Cormorant cursiva, el resto en Manrope.
  - `<Price cents={number} />` — formato es-AR, cifras tabulares.
  - `useReducedMotion(): boolean` y `springs` con las curvas del spec.

- [ ] **Step 1: Escribir los tests que fallan**

- `<Price cents={1200000} />` renderiza `$12.000` (es-AR: punto de miles).
- `<Price cents={0} />` renderiza `$0`, no vacío.
- `<AppText variant="body">` **no** usa Cormorant.
- `<AppText variant="title">` usa Cormorant.
- Con Reduce Motion activado, `useReducedMotion()` devuelve `true` y el botón no anima la escala al presionar.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd mobile-app && npm test -- theme`

- [ ] **Step 3: Implementar tokens, tipografía (carga de fuentes), movimiento y los tres componentes base**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 7: cliente de API tipado

**Files:**
- Create: `mobile-app/lib/api/client.ts`, `mobile-app/lib/api/endpoints.ts`
- Create: `mobile-app/types/api.ts`
- Test: `mobile-app/test/api-client.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4 (`GET /zones`, `GET /promotions/active`, `GET /store/status`, `GET /catalog`, `GET /catalog/products/:id`, `GET /zones/resolve`).
- Produces: tipos espejo de los DTO del backend en `types/api.ts` (`PublicZoneDto`, `ActivePromotionDto`, `StoreStatusResponse`, `PublicCatalogDto`, `ProductCustomizationDto` con `perSize`), y:

```ts
export function apiFetch<T>(path: string, init?: RequestInit): Promise<T>;
export const api: {
  zones(): Promise<PublicZoneDto[]>;
  resolveZone(lat: number, lng: number): Promise<ResolveZoneResponse>;
  storeStatus(): Promise<StoreStatusResponse>;
  activePromotions(): Promise<ActivePromotionDto[]>;
  catalog(): Promise<PublicCatalogDto>;
  product(id: string): Promise<ProductCustomizationDto>;
};
```

La URL base sale de configuración de entorno, no hardcodeada: es lo que permite apuntar el teléfono al backend por red local (Task 17).

- [ ] **Step 1: Escribir los tests que fallan**

Con MSW:
- Cada método pega a su ruta y devuelve el cuerpo tipado.
- Un 500 levanta un error con el mensaje del backend si lo trae.
- Una respuesta sin red (fetch rechaza) levanta un error distinguible de un 500, para que las pantallas puedan ofrecer reintentar.
- `resolveZone` con un punto fuera de toda zona (404) levanta un error distinguible: es un caso esperado, no una falla.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar el cliente y los tipos**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 8: motor de precio — la línea

**Files:**
- Create: `mobile-app/lib/pricing/item.ts`
- Test: `mobile-app/test/pricing-item.test.ts`

**Interfaces:**
- Produces:

```ts
export interface EstimateHalf { productId: string; removedIngredientIds: string[]; addedOptionIds: string[]; }
export interface EstimateItem { sizeId: string; crustId: string; quantity: number; halves: EstimateHalf[]; }

export function estimateUnitPriceCents(item: EstimateItem, catalog: ProductCustomizationDto[]): number;
export function estimateLineTotalCents(item: EstimateItem, catalog: ProductCustomizationDto[]): number;
```

Fórmula, idéntica a `backend/src/modules/pricing/pricing.service.ts`:

```
unitPriceCents = max(precio base del tamaño de cada mitad)
               + recargo de la masa para ese tamaño
               + Σ (todas las mitades) Σ (extras agregados → precio de ese tamaño)
lineTotalCents = unitPriceCents × quantity
```

- [ ] **Step 1: Escribir los tests que fallan**

Casos, tomados de las reglas del motor del backend:

- Pizza entera, sin extras: precio base del tamaño + recargo de la masa.
- **Mitad y mitad cobra la mitad más cara**, no el promedio.
- **Extras de cada mitad se suman por separado**: muzzarella extra en las dos mitades se cobra dos veces.
- **Quitar un ingrediente base no cambia el precio.**
- El recargo de la masa es el de **ese** tamaño: la misma masa en Individual y en Familiar da totales distintos.
- El precio de un extra es el de **ese** tamaño.
- `quantity: 3` multiplica el precio unitario por tres.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar el motor**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 9: motor de precio — el total del pedido y los descuentos

**Files:**
- Create: `mobile-app/lib/pricing/order.ts`
- Test: `mobile-app/test/pricing-order.test.ts`

**Interfaces:**
- Consumes: Task 8.
- Produces:

```ts
export interface EstimateInput {
  items: EstimateItem[];
  comboIds: string[];
  catalog: ProductCustomizationDto[];
  combos: PublicComboDto[];
  deliveryFeeCents: number;
  promotions: ActivePromotionDto[];
}
export interface Estimate {
  subtotalCents: number;
  deliveryFeeCents: number;      // 0 si hay una promo de envío gratis vigente
  discountCents: number;
  discountLabel: string | null;  // el nombre de la promoción que ganó
  totalCents: number;
}
export function estimateOrder(input: EstimateInput): Estimate;
```

Reglas de descuento, idénticas a `DiscountEvaluatorService`:

- **Gana una sola** promoción, la de monto más alto. No se acumulan.
- `free_delivery` descuenta el envío completo, sin mínimo.
- `percent` = `floor(subtotal sin combos × porcentaje / 100)`, topeado por `maxDiscountAmountCents` si lo tiene.
- `fixed` = su monto, topeado por el subtotal sin combos.
- Los combos quedan **fuera** de la base de `percent` y `fixed`.
- Un combo aporta su `priceCents` al subtotal.

- [ ] **Step 1: Escribir los tests que fallan**

- Sin promociones: total = subtotal + envío.
- `free_delivery` vigente: `deliveryFeeCents` del estimado es 0 y `discountLabel` es el nombre de la promo. **(Review Focus 1)**
- `percent` del 20% sobre un subtotal con un combo: el combo **no** entra en la base.
- `percent` con tope: el descuento se corta en el tope.
- `fixed` mayor que el subtotal sin combos: se topea en el subtotal, el total nunca queda negativo.
- Dos promociones vigentes: gana la de monto más alto, y `discountLabel` es la ganadora.
- Carrito con un combo: el subtotal usa `priceCents` del combo.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar `estimateOrder`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 10: el carrito

**Files:**
- Create: `mobile-app/store/cart.ts`
- Test: `mobile-app/test/cart.test.ts`

**Interfaces:**
- Produces:

```ts
// CartHalf y CartItem son exactamente EstimateHalf y EstimateItem de Task 8:
// se reexportan con estos nombres, no se declaran de nuevo. Es la misma forma
// que acepta POST /orders, y duplicarla es cómo se desincronizan.
export type CartHalf = EstimateHalf;
export type CartItem = EstimateItem;
export interface Cart { items: CartItem[]; comboIds: string[]; zoneId: string | null; }

export interface RemovedEntry { label: string; reason: 'producto' | 'tamaño' | 'masa' | 'extra' | 'combo'; }
export function reconcileCart(cart: Cart, catalog: PublicCatalogDto, products: ProductCustomizationDto[]): { cart: Cart; removed: RemovedEntry[] };
```

Más el hook de estado (`useCart`) con agregar, cambiar cantidad, quitar y vaciar. **La cantidad de un combo se expresa repitiendo su id**, no con un contador. **El carrito no guarda ningún precio.** Persiste en almacenamiento local y se rehidrata al abrir.

- [ ] **Step 1: Escribir los tests que fallan**

- Agregar un ítem y leerlo de vuelta con la misma forma que acepta `POST /orders`.
- Agregar el mismo combo dos veces deja su id dos veces en `comboIds`.
- Ningún campo del carrito guardado contiene un precio.
- El carrito sobrevive a rehidratar desde el almacenamiento.
- **Reconciliación (Review Focus 4):** un ítem cuyo producto ya no está en el catálogo se saca y aparece en `removed` con su nombre; ídem un tamaño, una masa o un extra que ya no existe, y un combo inactivo. Un carrito íntegro vuelve sin cambios y con `removed: []`.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar el store y `reconcileCart`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 11: elegir zona

**Files:**
- Create: `mobile-app/app/(customer)/zone.tsx`
- Create: `mobile-app/hooks/use-zones.ts`
- Test: `mobile-app/test/zone-screen.test.tsx`

**Interfaces:**
- Consumes: Task 7 (`api.zones`, `api.resolveZone`), Task 10 (guardar `zoneId`).
- Produces: pantalla de selección; la zona elegida queda en el carrito.

- [ ] **Step 1: Escribir los tests que fallan**

- Lista las zonas con su nombre y su costo de envío.
- Elegir una la guarda en el carrito y vuelve atrás.
- El botón "usar mi ubicación" **no** pide permiso al montar la pantalla: solo al tocarlo.
- Permiso concedido → resuelve con `api.resolveZone` y preselecciona la zona.
- Permiso denegado → se puede seguir eligiendo a mano, sin bloquear.
- Punto fuera de toda zona → dice que está fuera del área de reparto y deja elegir a mano igual.
- Mientras carga hay estado de carga, y un fallo ofrece reintentar.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar la pantalla y el hook**

Ubicación con `expo-location` (GPS del dispositivo). **No usa Google Maps.**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 12: pantalla de inicio

**Files:**
- Create: `mobile-app/app/(customer)/index.tsx` — **reemplaza** al `app/index.tsx` que dejó el andamiaje de Task 5, que se borra: dos rutas índice conviviendo es un conflicto de enrutado.
- Create: `mobile-app/hooks/use-store-status.ts`, `mobile-app/hooks/use-promotions.ts`
- Delete: `mobile-app/app/index.tsx`
- Test: `mobile-app/test/home-screen.test.tsx`

**Interfaces:**
- Consumes: Tasks 7, 9, 10, 11.

- [ ] **Step 1: Escribir los tests que fallan**

- Abierto → "Abierto hasta las HH:MM" con `closesAt`.
- Cerrado por horario → dice que está cerrado y **desde cuándo abre**, con `opensAt`.
- Pausado (`acceptingOrders: false`) → mensaje distinto al de cerrado por horario.
- Con zona elegida: nombre, costo de envío y rango de ETA.
- **Con una promo de envío gratis vigente dice "Envío gratis", no el costo de la zona. (Review Focus 1)**
- Sin zona elegida: invita a elegirla, y el menú sigue accesible.
- Las promociones vigentes se muestran como líneas de aviso con su nombre, sin foto.
- **Con el local cerrado, el acceso al menú sigue disponible.**

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar la pantalla y los hooks**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 13: catálogo

**Files:**
- Create: `mobile-app/app/(customer)/catalog/index.tsx`
- Create: `mobile-app/components/catalog/product-card.tsx`, `mobile-app/components/catalog/combo-card.tsx`, `mobile-app/components/catalog/photo.tsx`
- Create: `mobile-app/lib/catalog/needs-customization.ts`
- Test: `mobile-app/test/catalog-screen.test.tsx`

**Interfaces:**
- Produces:

```ts
export function needsCustomization(product: ProductCustomizationDto): boolean;
```

`false` cuando el producto tiene un solo tamaño, una sola masa, ningún ingrediente removible y ningún grupo de extras. Un producto así se agrega de un toque desde la tarjeta.

- [ ] **Step 1: Escribir los tests que fallan**

- Categorías con sus productos; cada tarjeta muestra nombre, descripción y `fromPriceCents` como "desde".
- Los combos aparecen en su propia sección con lo que incluyen.
- **Producto sin foto: se renderiza el placeholder de marca, con el mismo recorte y proporción que una tarjeta con foto. (Review Focus 5)**
- `needsCustomization` es `false` para una gaseosa (un tamaño, una masa, sin removibles ni extras) y `true` para una pizza.
- Tocar una gaseosa la agrega al carrito **sin** abrir el detalle.
- Tocar una pizza abre el detalle.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar la pantalla, las tarjetas y `needsCustomization`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 14: detalle y personalización

**Files:**
- Create: `mobile-app/app/(customer)/product/[id]/customize.tsx`
- Create: `mobile-app/components/customize/size-picker.tsx`, `crust-picker.tsx`, `ingredient-list.tsx`, `modifier-group.tsx`, `halves-toggle.tsx`
- Create: `mobile-app/lib/catalog/validation.ts`
- Test: `mobile-app/test/customize-screen.test.tsx`, `mobile-app/test/customize-validation.test.ts`

**Interfaces:**
- Consumes: Tasks 7, 8, 10, 13.
- Produces:

```ts
export interface OptionState { optionId: string; disabled: boolean; reason: string | null; }
export function optionStates(group: ProductCustomizationModifierGroupDto, half: CartHalf, sizeId: string): OptionState[];
export function ingredientsForSize(product: ProductCustomizationDto, sizeId: string): Array<{ id: string; name: string; removable: boolean }>;
```

- [ ] **Step 1: Escribir los tests que fallan**

En `customize-validation.test.ts`:
- **`ingredientsForSize` devuelve solo los ingredientes del tamaño elegido, con el `removable` de ese tamaño. (Review Focus 2)**
- **`maxSelect: 2` permite dos extras en la mitad izquierda y dos más en la derecha; el tercero de la misma mitad queda deshabilitado. (Review Focus 3)**
- Una opción en conflicto con otra ya elegida **en la misma mitad** queda deshabilitada con motivo; la misma opción en la otra mitad no.
- Una opción que requiere otra queda deshabilitada mientras falte su requisito.

En `customize-screen.test.tsx`:
- El orden en pantalla es tamaño → masa → ingredientes → extras.
- Un selector con una sola opción no se dibuja.
- **Al cambiar de tamaño, un ingrediente quitado que no existe en el tamaño nuevo deja de estar quitado y desaparece de la lista. (Review Focus 2)**
- Un ingrediente no removible se muestra pero no se puede destildar.
- El interruptor de mitad y mitad solo aparece si `allowsHalves`; las dos mitades comparten tamaño y masa.
- El precio estimado se actualiza al cambiar tamaño, masa y extras.
- Agregar al carrito deja un `CartItem` con la forma exacta de Task 10.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar la pantalla, los selectores y la validación**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 15: carrito

**Files:**
- Create: `mobile-app/app/(customer)/cart.tsx`
- Create: `mobile-app/lib/cart/describe.ts`
- Test: `mobile-app/test/cart-screen.test.tsx`

**Interfaces:**
- Consumes: Tasks 9, 10, 13.
- Produces:

```ts
export function describeLine(item: CartItem, catalog: ProductCustomizationDto[]): string;
```

Omite los nombres de los selectores que no se dibujaron: `"Coca-Cola 500ml"`, no `"Única · Sin masa · Coca-Cola 500ml"`.

- [ ] **Step 1: Escribir los tests que fallan**

- Una pizza se describe `"Familiar · Tradicional · sin cebolla · muzzarella extra"`.
- Una gaseosa se describe solo con su nombre.
- Una mitad y mitad nombra los dos productos.
- Cambiar la cantidad de una línea actualiza el total.
- El desglose muestra subtotal, envío y total, y el total está rotulado como **estimado**.
- Con una promo vigente, el descuento aparece con su nombre.
- Carrito vacío: estado vacío, sin desglose.
- **Al entrar con un carrito cuyo catálogo cambió, se avisa qué se sacó. (Review Focus 4)**

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar la pantalla y `describeLine`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 16: venta cruzada

**Files:**
- Create: `mobile-app/components/cart/cross-sell-sheet.tsx`
- Create: `mobile-app/lib/catalog/suggestion.ts`
- Test: `mobile-app/test/cross-sell.test.tsx`

**Interfaces:**
- Produces:

```ts
export function suggestFor(cart: Cart, catalog: PublicCatalogDto): PublicCatalogProductDto | null;
```

Devuelve **una sola** sugerencia, o `null` si no hay ninguna razonable.

- [ ] **Step 1: Escribir los tests que fallan**

- Al agregar una pizza aparece **una sola** sugerencia.
- La sugerencia no necesita personalización (se agrega de un toque).
- No sugiere algo que ya está en el carrito.
- Descartarla la cierra, y no vuelve a aparecer en esa sesión.
- No bloquea: el carrito sigue usable con la hoja abierta.
- Sin candidatos, no se muestra nada.

- [ ] **Step 2: Correr los tests y verificar que fallan**

- [ ] **Step 3: Implementar la hoja y `suggestFor`**

- [ ] **Step 4: Correr los tests y verificar que pasan**

- [ ] **Step 5: Commit**

### Task 17: verificación final

**Files:**
- Create: `mobile-app/README.md`
- Modify: `docs/superpowers/specs/2026-12-26-mobile-app-vitrina-design.md` (sección de resultados)

- [ ] **Step 1: Sembrar la base y levantar el backend**

Run: `cd backend && npm run seed:dev` y después el backend en marcha.
Expected: la semilla deja el menú completo (la base estaba vacía).

- [ ] **Step 2: Correr las dos suites completas**

Run: `cd backend && npx jest --maxWorkers=1` y `cd mobile-app && npm test`
Expected: las dos verdes. Dejar los números exactos.

- [ ] **Step 3: Verificar el typecheck de la app**

Run: `cd mobile-app && npx tsc --noEmit`
Expected: exit 0

- [ ] **Step 4: Capturas del simulador de las cinco pantallas**

Inicio, selección de zona, catálogo, personalización y carrito, con la semilla cargada.

- [ ] **Step 5: Escribir `mobile-app/README.md` con el instructivo de Expo Go**

Tiene que decir qué poner en `PUBLIC_BASE_URL` del backend y en la URL base de la app para que el teléfono llegue por red local, y advertir que las URLs de las fotos se arman al subirlas a partir de esa variable: si apunta a `localhost`, las fotos no cargan desde el teléfono.

- [ ] **Step 6: Verificar contraste WCAG AA**

Cada par texto/fondo de la paleta que la app usa, con la aritmética a la vista. Ámbar y dorado tostado no deben aparecer en texto chico.

- [ ] **Step 7: Escribir los resultados en el design doc y commitear**
