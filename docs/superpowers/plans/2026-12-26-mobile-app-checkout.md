# App móvil del cliente — Rebanada 2: identidad y checkout — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que un cliente pueda identificarse, decir a dónde va el pedido, aplicar cupón y sellos, elegir cómo paga y confirmar — y ver su pedido con número y estado.

**Architecture:** la app consume endpoints que ya existen y están probados; esta rebanada es casi toda cliente. Se agregan una sesión persistida (token en `expo-secure-store`, inyectado por el cliente HTTP), cuatro pantallas nuevas bajo `app/(customer)/`, y tres piezas de lógica pura y testeable aparte de las pantallas (el intento de checkout, el envío cotizado con tope, los motivos de rechazo de cupón). El backend sólo recibe dos agregados de desarrollo: un script que emite un token y datos de prueba en la semilla.

**Tech Stack:** Expo SDK 58, React Native 0.88, TypeScript, `expo-router`, Jest + `@testing-library/react-native` + MSW (`msw/native`); nuevas: `react-native-webview`, `expo-web-browser`, `expo-secure-store`, `expo-auth-session`.

**Spec:** `docs/superpowers/specs/2026-12-26-mobile-app-checkout-design.md`

## Global Constraints

- **Base de la rama:** esta rebanada arranca del estado de la rebanada 1 (`worktree-mobile-app-vitrina`), no de `main` — `main` todavía no tiene `mobile-app/`.
- **Plata en centavos enteros**, nunca float. Formato es-AR para mostrar.
- **El servidor manda el precio.** El cliente nunca manda un total; manda composición. El motor de precio de la rebanada 1 es sólo visual y no se usa después del carrito.
- **Tope de absorción del envío: 50000 centavos ($500) por pedido.**
- **Token de cliente: 30 días**, guardado en `expo-secure-store` (nunca junto al carrito).
- **Deep link de vuelta de pago:** `pizzeria://orders/<orderId>` — el esquema `pizzeria` ya está en `app.json` desde la rebanada 1.
- **Entorno de verificación: Expo Go en un teléfono real.** Es el único donde funcionan el guardado seguro, el WebView del mapa y el deep link.
- **El backend no cambia de comportamiento:** sólo el script de desarrollo (Task 2) y datos en la semilla de desarrollo (Task 3). Ningún endpoint nuevo, ninguna firma cambiada.
- **Login: `expo-auth-session`**, nunca `@react-native-google-signin/google-signin` (no funciona en Expo Go, que es el único entorno disponible).
- **Mapa: Leaflet con tiles de OpenStreetMap dentro de un WebView.** Sin clave, sin SDK de Google. Sin ubicación del dispositivo, el pin arranca en una constante de San Juan capital.
- **Los ocho motivos de rechazo de cupón** (`not_found`, `inactive`, `not_yet_valid`, `expired`, `min_order_not_met`, `usage_limit_total_reached`, `usage_limit_per_user_reached`, `no_discount`) tienen cada uno su texto propio; ninguno cae en un genérico.
- **MSW corre con `onUnhandledRequest: 'error'`:** todo endpoint nuevo necesita su handler en `test/handlers.ts` o los tests fallan.
- **Nada de credenciales reales:** el camino de Mercado Pago se construye y se prueba sólo hasta el 502 que devuelve el backend con el token placeholder.

## Review Focus

Clases de entrada que el spec implica y que ninguna prueba del camino feliz ejercita. Cada una tiene su test agregado en la tarea que es dueña del código.

1. **La sesión vence o se revoca a mitad del checkout** → 401 al confirmar, después de haber cotizado. El cliente vuelve al login sin perder carrito ni dirección. (Task 4)
2. **El carrito cambia entre cotizar y confirmar** (el dueño da de baja un producto y la reconciliación de la rebanada 1 saca una línea) → la huella del intento cambia: hay que re-cotizar y avisar, nunca mandar la cotización vieja. (Task 10)
3. **El local cierra mientras el cliente está en el checkout** → 409 al confirmar, con la puerta del carrito ya pasada. Mensaje propio y salida, no un error genérico. (Task 14)
4. **Vuelve de Checkout Pro sin conexión** → `payment/sync` falla por red, no por pago. La pantalla distingue "no pudimos chequear" de "el pago falló", y no queda verificando para siempre. (Task 15)
5. **La dirección elegida ya no sirve** (borrada, o su zona desactivada) entre elegirla y confirmar → mensaje claro y vuelta al paso de dirección. (Task 8)

---

## Estructura de archivos

**Backend** (sólo desarrollo):
- `backend/src/scripts/dev-token.ts` — emite un JWT de cliente para un email.
- `backend/src/database/seeds/dev-seed.ts` — se le agregan cupones, un premio y sellos.

**App — datos y sesión:**
- `mobile-app/types/api.ts` — se le agregan los DTOs de auth, direcciones, cotización, pedido y fidelidad.
- `mobile-app/lib/api/client.ts` — se le agrega el token de sesión al `fetch`.
- `mobile-app/lib/api/endpoints.ts` — se le agregan los nueve llamados nuevos.
- `mobile-app/store/session.tsx` — sesión persistida en `expo-secure-store`.
- `mobile-app/store/cart.tsx` — se le agrega vaciar-y-guardar y restaurar.

**App — lógica pura del checkout:**
- `mobile-app/lib/checkout/attempt.ts` — qué es un intento y cuándo muere su clave.
- `mobile-app/lib/checkout/delivery-fee.ts` — el envío declarado, con tope.
- `mobile-app/lib/checkout/coupon-reasons.ts` — los ocho textos.

**App — pantallas y componentes:**
- `mobile-app/app/(customer)/login.tsx`, `dev-login.tsx`, `address.tsx`, `checkout.tsx`, `order/[id].tsx`.
- `mobile-app/components/address/osm-map.tsx` — el mapa con el pin.
- `mobile-app/components/checkout/coupon-field.tsx`, `loyalty-section.tsx`, `payment-picker.tsx`, `totals.tsx`.
- `mobile-app/hooks/use-addresses.ts`, `use-loyalty.ts`, `use-quote.ts`, `use-order.ts`.

---

### Task 1: Tipos, cliente autenticado y llamados nuevos

**Files:**
- Modify: `mobile-app/types/api.ts`
- Modify: `mobile-app/lib/api/client.ts`
- Modify: `mobile-app/lib/api/endpoints.ts`
- Modify: `mobile-app/test/handlers.ts`
- Test: `mobile-app/test/api-client.test.ts`, `mobile-app/test/endpoints-checkout.test.ts`

**Interfaces:**
- Consumes: `apiFetch`, `ApiError`, `NetworkError`, `api` (rebanada 1).
- Produces:
  - `setAuthToken(token: string | null): void` en `lib/api/client.ts`.
  - En `types/api.ts`: `AuthResponse { accessToken: string; user: { id: string; email: string; name: string | null; role: string } }`; `AddressDto { id: string; label: string; lat: number; lng: number; formattedAddress: string; referenceNote: string | null; deliveryZoneId: string; deliveryFeeCents: number; etaMinMinutes: number; etaMaxMinutes: number }` — **no trae el nombre de la zona**: para mostrarlo (el "Capital · Centro" del boceto de §7.13) hay que cruzar `deliveryZoneId` contra `useZones()` de la rebanada 1, que sí devuelve `name`; `CouponRejectionReason` (los ocho literales); `AppliedDiscountDto { origin: string; labelSnapshot: string; amountCents: number }`; `OrderQuoteDto { subtotalCents: number; deliveryFeeCents: number; discounts: AppliedDiscountDto[]; discountTotalCents: number; totalCents: number; couponRejectionReason: CouponRejectionReason | null; quoteToken: string; quoteExpiresAt: string }`; `OrderStatus` (los nueve literales); `PaymentMethod = 'mercadopago' | 'cash'`; `OrderDto { id: string; orderNumber: number; status: OrderStatus; paymentMethod: PaymentMethod; paymentStatus: string; subtotalCents: number; deliveryFeeCents: number; discountTotalCents: number; totalCents: number; etaMinMinutes: number; etaMaxMinutes: number; address: { formattedAddress: string; referenceNote: string | null }; discounts: AppliedDiscountDto[]; createdAt: string; checkoutUrl?: string }`; `LoyaltyBalanceDto { stamps: number; rewards: Array<{ id: string; name: string; description: string; stampsRequired: number; affordable: boolean }> }`; `CreateOrderBody` y `QuoteOrderBody` con los campos exactos de §7.1 del spec.
  - En `api`: `loginWithGoogle(idToken: string): Promise<AuthResponse>`, `me(): Promise<AuthResponse['user']>`, `addresses(): Promise<AddressDto[]>`, `createAddress(body: { label: string; lat: number; lng: number; formattedAddress: string; referenceNote?: string }): Promise<AddressDto>`, `quoteOrder(body: QuoteOrderBody): Promise<OrderQuoteDto>`, `createOrder(body: CreateOrderBody): Promise<OrderDto>`, `order(id: string): Promise<OrderDto>`, `syncPayment(id: string): Promise<OrderDto>`, `loyalty(): Promise<LoyaltyBalanceDto>`.

Los nombres y campos salen del código del backend, no de la memoria: `auth.controller.ts`, `delivery/addresses.controller.ts`, `orders/orders.service.ts` (`OrderDto`, `OrderQuoteDto`), `promotions/loyalty.service.ts` (`LoyaltyBalanceDto`).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// test/api-client.test.ts (se agregan a los de la rebanada 1)
test('manda Authorization cuando hay token de sesión', async () => {
  setAuthToken('jwt-de-prueba');
  await apiFetch('/auth/me');
  expect(lastRequest().headers.get('authorization')).toBe('Bearer jwt-de-prueba');
});

test('no manda Authorization cuando no hay sesión', async () => {
  setAuthToken(null);
  await apiFetch('/catalog');
  expect(lastRequest().headers.get('authorization')).toBeNull();
});
```

```ts
// test/endpoints-checkout.test.ts
test('cada llamado pega en su ruta y devuelve su DTO', async () => {
  await expect(api.addresses()).resolves.toEqual([expect.objectContaining({ id: 'addr-1' })]);
  await expect(api.quoteOrder(quoteBody)).resolves.toEqual(expect.objectContaining({ quoteToken: expect.any(String) }));
  await expect(api.createOrder(createBody)).resolves.toEqual(expect.objectContaining({ orderNumber: 1043 }));
  await expect(api.order('ord-1')).resolves.toEqual(expect.objectContaining({ id: 'ord-1' }));
  await expect(api.syncPayment('ord-1')).resolves.toEqual(expect.objectContaining({ paymentStatus: 'approved' }));
  await expect(api.loyalty()).resolves.toEqual(expect.objectContaining({ stamps: 7 }));
});

test('createOrder manda POST con el body tal cual', async () => {
  await api.createOrder(createBody);
  expect(await lastRequest().json()).toEqual(createBody);
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/api-client.test.ts test/endpoints-checkout.test.ts`
Expected: FAIL — `setAuthToken is not a function`, `api.addresses is not a function`.

- [ ] **Step 3: Agregar los tipos a `types/api.ts`**

Un bloque por módulo del backend, con el comentario de procedencia que ya usa el archivo (`// backend/src/modules/...`).

- [ ] **Step 4: Agregar `setAuthToken` a `lib/api/client.ts`**

Un token a nivel de módulo, igual que `API_BASE_URL`, que `apiFetch` agrega como `Authorization: Bearer <token>` sólo cuando no es `null`.

- [ ] **Step 5: Agregar los nueve llamados a `lib/api/endpoints.ts`**

Mismo estilo que los existentes: un método por endpoint, tipado, con `encodeURIComponent` en los ids.

- [ ] **Step 6: Agregar los handlers de MSW**

En `test/handlers.ts`, uno por ruta nueva, con datos coherentes con los tests de arriba.

- [ ] **Step 7: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/api-client.test.ts test/endpoints-checkout.test.ts`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add mobile-app/types/api.ts mobile-app/lib/api mobile-app/test
git commit -m "feat(mobile): tipos y llamados autenticados del checkout"
```

---

### Task 2: Script de token de desarrollo (backend)

**Files:**
- Create: `backend/src/scripts/dev-token.ts`
- Test: `backend/test/dev-token.spec.ts`

**Interfaces:**
- Produces: `npm run dev:token -- <email>` imprime por stdout un JWT de cliente válido, firmado con el mismo secreto y el mismo payload que emite `AuthService.loginWithGoogle` para un rol `customer`, con el TTL de cliente (30 días). Si el email no existe como usuario, lo crea con rol `customer`.
- No agrega ninguna ruta HTTP. Esta es la única forma de obtener una sesión sin el client ID de Google.

- [ ] **Step 1: Escribir el test que falla**

```ts
// backend/test/dev-token.spec.ts
it('emite un token que GET /auth/me acepta, con rol customer', async () => {
  const token = await issueDevToken('cliente.prueba@example.com');
  const res = await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${token}` } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ email: 'cliente.prueba@example.com', role: 'customer' });
});

it('no le da rol de personal a un email de la lista blanca', async () => {
  const token = await issueDevToken(emailDeAdminEnLaListaBlanca);
  expect(decode(token).role).toBe('customer');
});
```

El segundo test fija una decisión de seguridad: el script de desarrollo nunca emite una sesión de personal, ni siquiera para un email que la lista blanca ascendería. Es una herramienta para probar el checkout del cliente, no una puerta de atrás al dashboard.

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd backend && npx jest test/dev-token.spec.ts`
Expected: FAIL — `Cannot find module '../src/scripts/dev-token'`

- [ ] **Step 3: Implementar `issueDevToken(email: string): Promise<string>` en `backend/src/scripts/dev-token.ts`**

Reusa `AuthService`/`JwtService` del contexto de Nest; no duplica la firma del token. Agrega el script `dev:token` a `backend/package.json`.

- [ ] **Step 4: Correr y verificar que pasa**

Run: `cd backend && npx jest test/dev-token.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/src/scripts backend/test/dev-token.spec.ts backend/package.json
git commit -m "feat(backend): script de desarrollo que emite un token de cliente"
```

---

### Task 3: Datos de prueba para cupones, premios y sellos (backend)

**Files:**
- Modify: `backend/src/database/seeds/dev-seed.ts`
- Test: `backend/test/dev-seed-promotions.spec.ts`

**Interfaces:**
- Produces, en la semilla de desarrollo: el cupón `VERANO20` (20%, vigente), el cupón `VENCIDO10` (vencido), el premio "Porción de postre" (10 sellos) y sellos suficientes para que ese premio quede `affordable: true` para el usuario de prueba del seed.
- Lo consumen las verificaciones de Tasks 12 y 16: sin esto no hay forma de ver un cupón aceptado, uno rechazado ni un premio canjeable, porque los sellos sólo se escriben al entregar pedidos.

- [ ] **Step 1: Escribir el test que falla**

```ts
it('deja un cupón vigente, uno vencido y un premio alcanzable', async () => {
  await runDevSeed(dataSource);
  expect(await findCoupon('VERANO20')).toMatchObject({ active: true, discountType: 'percent' });
  expect(await findCoupon('VENCIDO10')).toMatchObject({ active: true });
  expect(new Date((await findCoupon('VENCIDO10')).validUntil)).toBeBefore(new Date());
  const balance = await loyaltyService.balanceDto(seedCustomerId);
  expect(balance.rewards.some((r) => r.affordable)).toBe(true);
});
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd backend && npx jest test/dev-seed-promotions.spec.ts`
Expected: FAIL — no hay cupones ni premios en la semilla.

- [ ] **Step 3: Agregar los datos a `dev-seed.ts`**

Mismo estilo idempotente que el resto del archivo (upsert por clave natural: el código del cupón, el nombre del premio).

- [ ] **Step 4: Correr y verificar que pasa, y que la suite del backend sigue verde**

Run: `cd backend && npx jest test/dev-seed-promotions.spec.ts && npx jest`
Expected: PASS las dos.

- [ ] **Step 5: Commit**

```bash
git add backend/src/database/seeds/dev-seed.ts backend/test/dev-seed-promotions.spec.ts
git commit -m "feat(backend): cupones, premio y sellos en la semilla de desarrollo"
```

---

### Task 4: Sesión persistida

**Files:**
- Create: `mobile-app/store/session.tsx`
- Modify: `mobile-app/app/_layout.tsx`
- Modify: `mobile-app/package.json` (agrega `expo-secure-store`)
- Test: `mobile-app/test/session.test.tsx`

**Interfaces:**
- Consumes: `setAuthToken` y `api.me` (Task 1); `CartProvider` de la rebanada 1, que ya envuelve el `Stack` en `_layout.tsx`.
- Produces:
  - `SessionProvider` (envuelve al `CartProvider`, no al revés: la sesión no depende del carrito).
  - `useSession(): { user: AuthResponse['user'] | null; isHydrated: boolean; signIn: (token: string) => Promise<void>; signOut: () => void }`.
  - La clave de almacenamiento es `pizzeria-app/session` en `expo-secure-store`, nunca en `AsyncStorage` (ahí vive el carrito).

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('guarda el token y lo restaura al reabrir', async () => { /* signIn, remount, user presente */ });

test('un 401 del backend cierra la sesión y NO toca el carrito', async () => {
  // Review Focus 1: con sesión abierta y carrito cargado, el backend responde 401.
  // user queda null, y cart.items sigue igual.
});

test('el token va a SecureStore, no a AsyncStorage', async () => {
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('pizzeria-app/session', expect.any(String));
  expect(AsyncStorage.setItem).not.toHaveBeenCalledWith('pizzeria-app/session', expect.anything());
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/session.test.tsx`
Expected: FAIL — no existe `store/session`.

- [ ] **Step 3: Instalar `expo-secure-store` e implementar `store/session.tsx`**

Run: `cd mobile-app && npx expo install expo-secure-store`
El provider llama a `setAuthToken` en cada cambio de sesión, y cualquier `ApiError` con `status === 401` dispara `signOut`. Mismo patrón de hidratación que `store/cart.tsx` (`isHydrated` en `false` hasta terminar de leer).

- [ ] **Step 4: Envolver el árbol en `app/_layout.tsx`**

- [ ] **Step 5: Correr los tests y la suite entera**

Run: `cd mobile-app && npx jest`
Expected: PASS — incluidos los de la rebanada 1, que no deben romperse.

- [ ] **Step 6: Commit**

```bash
git add mobile-app/store/session.tsx mobile-app/app/_layout.tsx mobile-app/package.json mobile-app/package-lock.json mobile-app/test/session.test.tsx
git commit -m "feat(mobile): sesión persistida en SecureStore"
```

---

### Task 5: Pantalla de login y camino de desarrollo

**Files:**
- Create: `mobile-app/app/(customer)/login.tsx`, `mobile-app/app/(customer)/dev-login.tsx`
- Modify: `mobile-app/package.json` (agrega `expo-auth-session`)
- Test: `mobile-app/test/login-screen.test.tsx`

**Interfaces:**
- Consumes: `useSession().signIn` (Task 4), `api.loginWithGoogle` (Task 1).
- Produces: la ruta `/(customer)/login`, a la que entra el carrito (Task 6), y que al autenticar navega a `/(customer)/address`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('explica por qué se pide el login recién ahora', () => {
  expect(screen.getByText(/para mandarte el pedido/i)).toBeOnTheScreen();
});

test('el camino de desarrollo abre sesión con un token pegado y va a la dirección', async () => {
  fireEvent.changeText(screen.getByTestId('dev-token-input'), 'jwt-de-prueba');
  fireEvent.press(screen.getByText('Entrar como cliente de prueba'));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(customer)/address'));
});

test('la entrada de desarrollo no existe fuera de __DEV__', () => {
  // con __DEV__ en false, la pantalla no ofrece el camino de desarrollo
  expect(screen.queryByText('Entrar como cliente de prueba')).toBeNull();
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/login-screen.test.tsx`
Expected: FAIL — no existe la ruta.

- [ ] **Step 3: Instalar `expo-auth-session` e implementar las dos pantallas**

Run: `cd mobile-app && npx expo install expo-auth-session expo-crypto`
El botón de Google usa `expo-auth-session` contra Google y manda el `idToken` a `api.loginWithGoogle`. Como todavía no hay client ID móvil, el client ID sale de `process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID`; si no está definida, el botón se muestra deshabilitado con el motivo, en vez de romper al tocarlo.

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/login-screen.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/app/\(customer\)/login.tsx mobile-app/app/\(customer\)/dev-login.tsx mobile-app/package.json mobile-app/package-lock.json mobile-app/test/login-screen.test.tsx
git commit -m "feat(mobile): pantalla de login con camino de desarrollo"
```

---

### Task 6: La puerta del checkout en el carrito

**Files:**
- Modify: `mobile-app/app/(customer)/cart.tsx`
- Test: `mobile-app/test/cart-checkout-gate.test.tsx`

**Interfaces:**
- Consumes: `useStoreStatus()` de la rebanada 1 (`StoreStatusResponse`: `open`, `acceptingOrders`, `minOrderAmountCents`, `opensAt`), `useSession()` (Task 4).
- Produces: el botón que entra al checkout. Va a `/(customer)/login` sin sesión y a `/(customer)/address` con sesión.

Implementa §7.11 del spec: el corte va acá, antes del login, que es el primer lugar donde la app ya tiene el dato.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('con el local cerrado no se puede entrar al checkout y dice cuándo abre', () => {
  expect(screen.getByTestId('checkout-button')).toBeDisabled();
  expect(screen.getByText(/abre a las 19:00/i)).toBeOnTheScreen();
});

test('en pausa dice que no se están tomando pedidos', () => { /* acceptingOrders: false */ });

test('por debajo del mínimo dice cuánto falta', () => {
  expect(screen.getByText(/te faltan \$1\.100 para el pedido mínimo/i)).toBeOnTheScreen();
});

test('abierto y por encima del mínimo, sin sesión, va al login', () => {
  fireEvent.press(screen.getByTestId('checkout-button'));
  expect(router.push).toHaveBeenCalledWith('/(customer)/login');
});

test('con sesión abierta va directo a la dirección', () => { /* router.push a /(customer)/address */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/cart-checkout-gate.test.tsx`
Expected: FAIL — no existe `checkout-button`.

- [ ] **Step 3: Agregar la puerta al carrito**

El mínimo se compara contra el subtotal estimado que la pantalla ya calcula con `estimateOrder`, no contra el total con envío.

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/cart-checkout-gate.test.tsx test/cart-screen.test.tsx`
Expected: PASS las dos (la segunda es de la rebanada 1 y no debe romperse).

- [ ] **Step 5: Commit**

```bash
git add mobile-app/app/\(customer\)/cart.tsx mobile-app/test/cart-checkout-gate.test.tsx
git commit -m "feat(mobile): bloquear el checkout con el local cerrado o bajo el mínimo"
```

---

### Task 7: El mapa con el pin

**Files:**
- Create: `mobile-app/components/address/osm-map.tsx`
- Modify: `mobile-app/package.json` (agrega `react-native-webview`)
- Test: `mobile-app/test/osm-map.test.tsx`

**Interfaces:**
- Produces: `<OsmMap center={{ lat: number; lng: number }} onPinMove={(point: { lat: number; lng: number }) => void} />`, un WebView con Leaflet y tiles de OpenStreetMap, con un pin arrastrable que reporta su posición al soltarlo.
- La comunicación es por `postMessage`: el HTML manda `{ type: 'pin', lat, lng }` y el componente lo traduce a `onPinMove`. Lo consume Task 8.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('carga el HTML con los tiles de OpenStreetMap y sin ninguna clave', () => {
  const html = screen.getByTestId('osm-map').props.source.html;
  expect(html).toContain('tile.openstreetmap.org');
  expect(html).not.toMatch(/googleapis|api_?key/i);
});

test('traduce el mensaje del pin a onPinMove', () => {
  fireEvent(screen.getByTestId('osm-map'), 'message', {
    nativeEvent: { data: JSON.stringify({ type: 'pin', lat: -31.5375, lng: -68.5364 }) },
  });
  expect(onPinMove).toHaveBeenCalledWith({ lat: -31.5375, lng: -68.5364 });
});

test('ignora un mensaje que no es del pin', () => { /* data basura, onPinMove no se llama */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/osm-map.test.tsx`
Expected: FAIL — no existe el componente.

- [ ] **Step 3: Instalar `react-native-webview` e implementar el componente**

Run: `cd mobile-app && npx expo install react-native-webview`
El HTML de Leaflet va embebido como string en el módulo (no hay backend que lo sirva). Mockear `react-native-webview` en el test con un componente que exponga `source` y acepte el evento `message`.

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/osm-map.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/components/address mobile-app/package.json mobile-app/package-lock.json mobile-app/test/osm-map.test.tsx
git commit -m "feat(mobile): mapa de OpenStreetMap con pin arrastrable"
```

---

### Task 8: Pantalla de dirección

**Files:**
- Create: `mobile-app/app/(customer)/address.tsx`, `mobile-app/hooks/use-addresses.ts`
- Test: `mobile-app/test/address-screen.test.tsx`

**Interfaces:**
- Consumes: `<OsmMap>` (Task 7), `api.addresses`/`api.createAddress` (Task 1), `expo-location` (igual que `use-zones.ts`).
- Produces:
  - `useAddresses(): { addresses: AddressDto[]; isLoading: boolean; error: string | null; reload: () => void; create: (body) => Promise<{ status: 'created'; address: AddressDto } | { status: 'outOfArea' } | { status: 'error'; message: string }> }` — nunca lanza, mismo criterio que `useZones`.
  - La constante `SAN_JUAN_CENTER = { lat: -31.5375, lng: -68.5364 }`, el arranque del pin sin ubicación.
  - Al continuar, navega a `/(customer)/checkout?addressId=<id>`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('sin permiso de ubicación el pin arranca en el centro de San Juan', () => {
  expect(screen.getByTestId('osm-map').props.center).toEqual({ lat: -31.5375, lng: -68.5364 });
});

test('guarda la dirección con la coordenada del pin y el texto escrito', async () => {
  // mueve el pin, escribe dirección, referencia y label, toca Continuar
  expect(await lastRequest().json()).toEqual({
    label: 'Casa', lat: -31.54, lng: -68.53,
    formattedAddress: 'Av. Libertador 1234', referenceNote: 'portón verde',
  });
});

test('una dirección fuera del área lo dice con sus palabras', async () => {
  // el backend responde 400 "La dirección está fuera del área de reparto"
  expect(await screen.findByText(/queda fuera de nuestra zona de reparto/i)).toBeOnTheScreen();
});

test('lista las direcciones guardadas para elegir una sin volver a marcarla', async () => { /* GET /addresses */ });

test('una dirección que ya no sirve manda de vuelta a este paso con el motivo', async () => {
  // Review Focus 5: se llega acá con ?invalidAddress=1 y la pantalla lo explica
  expect(screen.getByText(/esa dirección ya no está disponible/i)).toBeOnTheScreen();
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/address-screen.test.tsx`
Expected: FAIL — no existe la ruta.

- [ ] **Step 3: Implementar el hook y la pantalla**

El 400 de fuera de área se distingue por `ApiError.status === 400`, igual que `useZones` distingue el 404.

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/address-screen.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/app/\(customer\)/address.tsx mobile-app/hooks/use-addresses.ts mobile-app/test/address-screen.test.tsx
git commit -m "feat(mobile): pantalla de dirección con mapa y referencia"
```

---

### Task 9: El envío declarado, con tope

**Files:**
- Create: `mobile-app/lib/checkout/delivery-fee.ts`
- Test: `mobile-app/test/delivery-fee.test.ts`

**Interfaces:**
- Produces: `quotedDeliveryFeeCents(seenByCustomerCents: number, realZoneFeeCents: number): number` y `ABSORPTION_CAP_CENTS = 50000`.
- Implementa §7.12: el local absorbe hasta $500 por pedido. La cuenta es `max(visto, real − tope)`. Lo consumen Tasks 11 y 14.

- [ ] **Step 1: Escribir el test que falla**

```ts
test('si el envío real es más barato, el cliente paga el real', () => {
  expect(quotedDeliveryFeeCents(190000, 160000)).toBe(190000); // el backend aplica min() y cobra 160000
});

test('absorbe la diferencia cuando entra en el tope', () => {
  expect(quotedDeliveryFeeCents(160000, 190000)).toBe(160000); // $300 de diferencia, el local la come
});

test('más allá del tope, el cliente paga el excedente', () => {
  expect(quotedDeliveryFeeCents(100000, 200000)).toBe(150000); // absorbe $500, el resto lo paga el cliente
});

test('sin diferencia no cambia nada', () => {
  expect(quotedDeliveryFeeCents(160000, 160000)).toBe(160000);
});
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd mobile-app && npx jest test/delivery-fee.test.ts`
Expected: FAIL — no existe el módulo.

- [ ] **Step 3: Implementar la función**

- [ ] **Step 4: Correr y verificar que pasa**

Run: `cd mobile-app && npx jest test/delivery-fee.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/lib/checkout/delivery-fee.ts mobile-app/test/delivery-fee.test.ts
git commit -m "feat(mobile): envío declarado con tope de absorción"
```

---

### Task 10: El intento de checkout y su clave

**Files:**
- Create: `mobile-app/lib/checkout/attempt.ts`
- Test: `mobile-app/test/checkout-attempt.test.ts`

**Interfaces:**
- Produces:
  - `CheckoutAttemptInput { cart: Cart; addressId: string; couponCode: string | null; loyaltyRewardId: string | null; paymentMethod: PaymentMethod | null }`
  - `attemptFingerprint(input: CheckoutAttemptInput): string` — estable ante reordenamientos irrelevantes, distinta ante cualquier cambio de los cinco campos.
  - `useCheckoutAttempt(input: CheckoutAttemptInput): { idempotencyKey: string }` — devuelve la misma clave mientras la huella no cambie, y una nueva en cuanto cambia.
- Implementa §7.4. **El método de pago entra en la huella**: sin eso, cambiar de efectivo a Mercado Pago reusa la clave y el backend devuelve el pedido en efectivo ya creado, con 201 y sin `checkoutUrl`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
test('la clave no cambia entre reintentos del mismo intento', () => { /* mismo input, mismo key */ });

test('cambiar el método de pago abre un intento nuevo', () => {
  const cash = key({ ...base, paymentMethod: 'cash' });
  const mp = key({ ...base, paymentMethod: 'mercadopago' });
  expect(mp).not.toBe(cash);
});

test.each(['couponCode', 'loyaltyRewardId', 'addressId'])('cambiar %s abre un intento nuevo', (field) => { /* ... */ });

test('cambiar el carrito abre un intento nuevo', () => {
  // Review Focus 2: la reconciliación saca una línea mientras el cliente está en el checkout
  expect(key({ ...base, cart: cartConUnaLineaMenos })).not.toBe(key(base));
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/checkout-attempt.test.ts`
Expected: FAIL — no existe el módulo.

- [ ] **Step 3: Implementar la huella y el hook**

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/checkout-attempt.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/lib/checkout/attempt.ts mobile-app/test/checkout-attempt.test.ts
git commit -m "feat(mobile): intento de checkout con clave de idempotencia"
```

---

### Task 11: Cotización y pantalla de confirmación

**Files:**
- Create: `mobile-app/hooks/use-quote.ts`, `mobile-app/app/(customer)/checkout.tsx`, `mobile-app/components/checkout/totals.tsx`
- Test: `mobile-app/test/checkout-quote.test.tsx`

**Interfaces:**
- Consumes: `api.quoteOrder` (Task 1), `quotedDeliveryFeeCents` (Task 9), `attemptFingerprint` (Task 10), `useCart` (rebanada 1).
- Produces:
  - `useQuote(input: CheckoutAttemptInput, realZoneFeeCents: number): { quote: OrderQuoteDto | null; isLoading: boolean; error: string | null; requote: () => void }` — vuelve a cotizar cuando cambia la huella, y también cuando la cotización está por vencer.
  - `<CheckoutTotals quote={OrderQuoteDto} absorbedCents={number} />` — subtotal, envío, cada descuento por su `labelSnapshot`, total, y el aviso de envío mantenido cuando `absorbedCents > 0`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('muestra el total del servidor con su desglose, no el estimado del cliente', async () => {
  expect(await screen.findByTestId('checkout-total')).toHaveTextContent('$6.320');
  expect(screen.getByText('Verano 20%')).toBeOnTheScreen();
});

test('vuelve a cotizar cuando cambia la huella del intento', async () => {
  // cambiar de método de pago dispara una segunda llamada a /orders/quote
  await waitFor(() => expect(quoteCalls()).toHaveLength(2));
});

test('cuando el local absorbe envío, lo dice', async () => {
  expect(await screen.findByText(/te mantenemos el envío/i)).toBeOnTheScreen();
});

test('manda el envío que vio el cliente, con el tope aplicado', async () => {
  expect((await quoteBody()).quotedDeliveryFeeCents).toBe(160000);
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/checkout-quote.test.tsx`
Expected: FAIL — no existe la ruta.

- [ ] **Step 3: Implementar el hook, los totales y el esqueleto de la pantalla**

El umbral de "por vencer" lo elige quien construya (§8 del spec); dejarlo como constante nombrada del módulo.

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/checkout-quote.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/hooks/use-quote.ts mobile-app/app/\(customer\)/checkout.tsx mobile-app/components/checkout/totals.tsx mobile-app/test/checkout-quote.test.tsx
git commit -m "feat(mobile): cotización firmada en la pantalla de confirmación"
```

---

### Task 12: Cupones y sellos

**Files:**
- Create: `mobile-app/lib/checkout/coupon-reasons.ts`, `mobile-app/components/checkout/coupon-field.tsx`, `mobile-app/components/checkout/loyalty-section.tsx`, `mobile-app/hooks/use-loyalty.ts`
- Modify: `mobile-app/app/(customer)/checkout.tsx`
- Test: `mobile-app/test/checkout-coupon.test.tsx`, `mobile-app/test/checkout-loyalty.test.tsx`

**Interfaces:**
- Consumes: `api.loyalty` (Task 1), `useQuote` (Task 11).
- Produces:
  - `couponRejectionText(reason: CouponRejectionReason): string` — un texto propio por cada uno de los ocho motivos.
  - `useLoyalty(): { balance: LoyaltyBalanceDto | null; isLoading: boolean; error: string | null }`.
  - `<CouponField value onApply />` y `<LoyaltySection balance selectedRewardId onSelect />`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
test.each([
  'not_found', 'inactive', 'not_yet_valid', 'expired', 'min_order_not_met',
  'usage_limit_total_reached', 'usage_limit_per_user_reached', 'no_discount',
])('el motivo %s tiene su propio texto', (reason) => {
  const text = couponRejectionText(reason);
  expect(text.length).toBeGreaterThan(0);
  expect(text).not.toMatch(/no se pudo aplicar/i);
});

test('los ocho textos son distintos entre sí', () => {
  expect(new Set(TODOS.map(couponRejectionText)).size).toBe(8);
});
```

```tsx
test('un cupón aceptado aparece en el desglose', async () => { /* discounts con labelSnapshot */ });

test('un cupón rechazado muestra su motivo y el total sin el cupón', async () => {
  expect(await screen.findByText(/ese cupón ya venció/i)).toBeOnTheScreen();
  expect(screen.getByTestId('checkout-total')).toHaveTextContent('$7.500');
});

test('un premio alcanzable se puede elegir y vuelve a cotizar con él', async () => {
  fireEvent.press(await screen.findByText('Porción de postre'));
  await waitFor(() => expect((lastQuoteBody()).loyaltyRewardId).toBe('reward-1'));
});

test('un premio que no alcanza se muestra apagado y dice cuántos sellos faltan', async () => {
  expect(await screen.findByText(/te faltan 3/i)).toBeOnTheScreen();
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/checkout-coupon.test.tsx test/checkout-loyalty.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implementar los textos, el hook y los dos componentes, y montarlos en la pantalla**

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/checkout-coupon.test.tsx test/checkout-loyalty.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/lib/checkout/coupon-reasons.ts mobile-app/components/checkout mobile-app/hooks/use-loyalty.ts mobile-app/app/\(customer\)/checkout.tsx mobile-app/test
git commit -m "feat(mobile): cupones y sellos en el checkout"
```

---

### Task 13: El carrito se vacía y se puede recuperar

**Files:**
- Modify: `mobile-app/store/cart.tsx`
- Test: `mobile-app/test/cart-checkout-lifecycle.test.ts`

**Interfaces:**
- Produces, en `UseCartResult`: `checkout(): void` — vacía el carrito y guarda su contenido como "último pedido"; y `restoreLastOrder(): boolean` — lo devuelve al carrito, `false` si no hay nada guardado.
- Implementa §7.4. Lo consumen Task 14 (vacía al crear) y Task 15 (restaura si el pedido expiró o lo rechazaron).

- [ ] **Step 1: Escribir los tests que fallan**

```ts
test('checkout vacía el carrito', () => { /* items y comboIds vacíos */ });

test('restoreLastOrder devuelve exactamente lo que había', () => {
  // mismos items, mismos comboIds, misma zona
});

test('restoreLastOrder sin nada guardado devuelve false y no toca el carrito', () => {});

test('el último pedido sobrevive a reabrir la app', async () => { /* persiste en AsyncStorage */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/cart-checkout-lifecycle.test.ts`
Expected: FAIL — `checkout is not a function`

- [ ] **Step 3: Implementar las dos acciones**

Mismo almacenamiento y mismo patrón de hidratación que el carrito, bajo la clave `pizzeria-app/last-order`.

- [ ] **Step 4: Correr la suite entera**

Run: `cd mobile-app && npx jest`
Expected: PASS — incluidos `cart.test.ts` y `journey.test.tsx` de la rebanada 1.

- [ ] **Step 5: Commit**

```bash
git add mobile-app/store/cart.tsx mobile-app/test/cart-checkout-lifecycle.test.ts
git commit -m "feat(mobile): vaciar el carrito al pedir, con recuperación"
```

---

### Task 14: Pago y confirmación

**Files:**
- Create: `mobile-app/components/checkout/payment-picker.tsx`
- Modify: `mobile-app/app/(customer)/checkout.tsx`, `mobile-app/package.json` (agrega `expo-web-browser`)
- Test: `mobile-app/test/checkout-payment.test.tsx`

**Interfaces:**
- Consumes: `api.createOrder` (Task 1), `useCheckoutAttempt` (Task 10), `useCart().checkout` (Task 13), `quotedDeliveryFeeCents` (Task 9).
- Produces: `<PaymentPicker value onChange cashChangeForCents onCashChange totalCents />` — efectivo (con "¿con cuánto pagás?" y el vuelto calculado) o Mercado Pago. Al confirmar, navega a `/(customer)/order/<id>`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('en efectivo crea el pedido, vacía el carrito y va al pedido', async () => {
  expect((await createBody()).paymentMethod).toBe('cash');
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(customer)/order/ord-1'));
});

test('muestra el vuelto antes de confirmar', () => {
  fireEvent.changeText(screen.getByTestId('cash-change-input'), '10000');
  expect(screen.getByText(/tu vuelto: \$3\.680/i)).toBeOnTheScreen();
});

test('los ítems del carrito viajan tal cual, sin adaptador', async () => {
  // §7.2 del spec: CartItem ya es PriceItemInput. Si alguien agrega una
  // traducción en el medio, este test la detecta.
  expect((await createBody()).items).toEqual(cart.items);
  expect((await createBody()).comboIds).toEqual(cart.comboIds);
});

test('tocar dos veces Confirmar crea un solo pedido', async () => {
  fireEvent.press(boton); fireEvent.press(boton);
  await waitFor(() => expect(createCalls()).toHaveLength(1));
});

test('con Mercado Pago abre el checkoutUrl en el navegador del sistema', async () => {
  expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith('https://mp/checkout/ord-1', 'pizzeria://orders/ord-1');
});

test('el 502 de Mercado Pago sin credenciales se explica, no rompe', async () => {
  expect(await screen.findByText(/el pago con Mercado Pago no está disponible/i)).toBeOnTheScreen();
  expect(screen.getByTestId('checkout-confirm')).toBeEnabled(); // puede cambiar a efectivo
});

test('si el local cerró mientras tanto, el 409 tiene su propio mensaje', async () => {
  // Review Focus 3
  expect(await screen.findByText(/el local acaba de cerrar/i)).toBeOnTheScreen();
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/checkout-payment.test.tsx`
Expected: FAIL

- [ ] **Step 3: Instalar `expo-web-browser` e implementar el selector y la confirmación**

Run: `cd mobile-app && npx expo install expo-web-browser`
El doble toque se corta con el estado de envío en curso, no con un debounce de tiempo. El 502 se distingue por `ApiError.status === 502`, el 409 por `409`, el 401 por `401` (que ya dispara `signOut` en Task 4).

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/checkout-payment.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/components/checkout/payment-picker.tsx mobile-app/app/\(customer\)/checkout.tsx mobile-app/package.json mobile-app/package-lock.json mobile-app/test/checkout-payment.test.tsx
git commit -m "feat(mobile): pago en efectivo y Mercado Pago"
```

---

### Task 15: Pedido recibido y verificación del pago

**Files:**
- Create: `mobile-app/app/(customer)/order/[id].tsx`, `mobile-app/hooks/use-order.ts`
- Test: `mobile-app/test/order-screen.test.tsx`

**Interfaces:**
- Consumes: `api.order`/`api.syncPayment` (Task 1), `useCart().restoreLastOrder` (Task 13).
- Produces: `useOrder(id: string): { order: OrderDto | null; isLoading: boolean; error: string | null; isVerifying: boolean; recheck: () => void }` — mientras el pago no esté confirmado, llama a `syncPayment` con espera creciente y un tope de reintentos; pasado el tope deja de reintentar y habilita `recheck`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
test('muestra número, estado y total', async () => {
  expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
  expect(screen.getByText(/llega en 35–50 min/i)).toBeOnTheScreen();
});

test('con el pago sin confirmar dice verificando y consulta al servidor', async () => {
  expect(await screen.findByText(/verificando pago/i)).toBeOnTheScreen();
  await waitFor(() => expect(syncCalls().length).toBeGreaterThan(0));
});

test('nunca dice pagado sin que el servidor lo confirme', async () => {
  // sync devuelve pending: la pantalla sigue en verificando
  expect(screen.queryByText(/pago confirmado/i)).toBeNull();
});

test('deja de reintentar al llegar al tope y ofrece volver a chequear', async () => {
  expect(await screen.findByText('volver a chequear')).toBeEnabled();
});

test('sin conexión distingue "no pudimos chequear" de "el pago falló"', async () => {
  // Review Focus 4: syncPayment rechaza con NetworkError
  expect(await screen.findByText(/no pudimos verificar el pago/i)).toBeOnTheScreen();
  expect(screen.queryByText(/el pago fue rechazado/i)).toBeNull();
});

test('un pedido vencido ofrece devolver todo al carrito', async () => {
  fireEvent.press(await screen.findByText(/volver al carrito/i));
  expect(restoreLastOrder).toHaveBeenCalled();
});
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd mobile-app && npx jest test/order-screen.test.tsx`
Expected: FAIL — no existe la ruta.

- [ ] **Step 3: Implementar el hook y la pantalla**

La escala de espera y el tope son constantes nombradas del módulo (§8 del spec los deja a criterio). El deep link entra por esta misma ruta: `pizzeria://orders/<id>` resuelve a `/(customer)/order/<id>` con el esquema que ya declara `app.json`.

- [ ] **Step 4: Correr y verificar que pasan**

Run: `cd mobile-app && npx jest test/order-screen.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add mobile-app/app/\(customer\)/order mobile-app/hooks/use-order.ts mobile-app/test/order-screen.test.tsx
git commit -m "feat(mobile): pantalla de pedido recibido con verificación de pago"
```

---

### Task 16: Recorrido completo, capturas y cierre

**Files:**
- Modify: `mobile-app/test/journey.test.tsx`, `mobile-app/README.md`, `docs/superpowers/specs/2026-12-26-mobile-app-checkout-design.md`
- Create: `mobile-app/docs/screenshots/login.jpg`, `address.jpg`, `checkout.jpg`, `order.jpg`

**Interfaces:**
- Consumes: todo lo anterior. El recorrido corre sobre el `_layout` real y el carrito real, mockeando sólo fuentes y red (MSW), igual que el `journey.test.tsx` de la rebanada 1.

- [ ] **Step 1: Extender el recorrido de punta a punta**

```tsx
test('del carrito al pedido recibido, pagando en efectivo', async () => {
  // catálogo → agregar → carrito → login (camino de desarrollo) → dirección →
  // confirmación → efectivo → "Pedido #1043"
  expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
});

test('el carrito sobrevive al login', async () => {
  // dos unidades antes de loguearse, dos después
});
```

- [ ] **Step 2: Correr las dos suites completas y los tipos**

Run: `cd mobile-app && npx jest && npx tsc --noEmit` y `cd backend && npx jest`
Expected: todo verde. Anotar los números reales.

- [ ] **Step 3: Recorrido real en Expo Go, en un teléfono**

Levantar el backend con la semilla y la app con `EXPO_PUBLIC_API_BASE_URL` apuntando a la IP de la máquina en la red local. Recorrer el camino de efectivo entero y verificar que el pedido aparece en `/cocina` del dashboard. Verificar también que elegir Mercado Pago muestra el mensaje del 502 y no una pantalla rota.

- [ ] **Step 4: Capturas de las cuatro pantallas nuevas**

Con datos de la semilla, en `mobile-app/docs/screenshots/`, enlazadas desde el README.

- [ ] **Step 5: Verificar contraste WCAG AA de cualquier par de color nuevo**

Sólo de los pares que introduzcan estas pantallas; los de la rebanada 1 ya están verificados.

- [ ] **Step 6: Escribir los resultados reales en §9 del documento de diseño**

Números medidos, no estimados, y qué quedó sin verificar (el login de Google y el camino de Mercado Pago, por §7.14).

- [ ] **Step 7: Commit**

```bash
git add mobile-app/test/journey.test.tsx mobile-app/README.md mobile-app/docs/screenshots docs/superpowers/specs/2026-12-26-mobile-app-checkout-design.md
git commit -m "test(mobile): recorrido completo del checkout y capturas"
```
