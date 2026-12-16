# Vidrio y arrastre en el dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Completar la dirección visual del panel con un sistema de superficies (vidrio, elevación, resplandor) y permitir arrastrar las tarjetas de pedido entre columnas del tablero.

**Architecture:** Dos mitades independientes hasta la última tarea. La visual agrega tokens nuevos y un módulo de clases (`lib/ui/surface.ts`, mismo patrón que las constantes `BUTTON_*` de `order-actions.tsx`) que el shell, el tablero y los diálogos consumen. La del arrastre mete toda la decisión en funciones puras (`lib/orders/drag.ts`), la orquesta en un hook (`lib/orders/use-order-drag.ts`) y comparte un único dueño de acciones por tablero vía contexto, de modo que un soltado y un botón recorran el mismo camino de caché, error y 409.

**Tech Stack:** Next.js 16.5.1, React 19.3.1, TypeScript, Tailwind v4, @tanstack/react-query v5, **@dnd-kit/core 6.3.1** (nueva), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-16-dashboard-vidrio-arrastre-design.md`

## Global Constraints

- **El backend no se toca.** Cero endpoints nuevos, cero cambios en la máquina de estados.
- **Ningún token existente cambia de valor.** Los nuevos se agregan a `dashboard/styles/tokens.css`.
- **Blur solo en `chrome`** (sidebar, barra superior, diálogos y sus fondos oscurecedores). Las tarjetas y las columnas son translúcidas sin blur.
- **Superficies entre 85% y 90% de opacidad** — es lo que preserva el contraste 4.5:1 ya verificado para los tokens de texto.
- **Blur apilado nunca.** Con dos diálogos montados, solo el fondo oscurecedor de más arriba lleva blur.
- **Sin estado optimista:** la caché de React Query se toca recién cuando el backend respondió. La marca de "viajando" es local y temporal, y se borra cuando la acción termina.
- **El arrastre solo avanza:** `pending_acceptance → accepted → ready → on_the_way`. Nunca hacia atrás.
- **Toda acción sigue disponible por botón.** El arrastre se suma, no reemplaza.
- **Textos en español**, incluidos los anuncios para lector de pantalla.
- **El arrastre va solo en el tablero** (`order-columns.tsx`). `order-history.tsx` no cambia.

## Review Focus

1. **Soltar un pedido que ya tiene una acción en vuelo** — el soltado se ignora, sin disparar una segunda llamada. *(Task 6)*
2. **Un evento de socket cambia el estado del pedido mientras viaja** — la marca local manda hasta que la acción termina; la tarjeta no salta dos veces. *(Task 6)*
3. **La lista de repartidores llega vacía vs. no llega** — vacía es "no hay repartidores" (vuelve a LISTOS); no cargada es "preguntá" (abre el diálogo). Nunca se confunden. *(Task 5)*
4. **Soltar la tarjeta en su propia columna** — no pasa nada: ni acción, ni error, ni marca. *(Task 5)*
5. **El pedido desapareció de la cola entre el agarre y la soltada** (se entregó o canceló desde otra pantalla) — el soltado se descarta en silencio, sin romper. *(Task 6)*

---

### Task 1: Tokens de superficie, resplandor y módulo de clases

**Files:**
- Modify: `dashboard/styles/tokens.css` (agregar al final del bloque `:root`)
- Modify: `dashboard/app/globals.css`
- Create: `dashboard/lib/ui/surface.ts`
- Test: `dashboard/lib/ui/surface.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `type SurfaceVariant = 'chrome' | 'raised' | 'sunken' | 'scrim'`; `surfaceClass(variant: SurfaceVariant): string`; y las constantes `SURFACE_CHROME`, `SURFACE_RAISED`, `SURFACE_SUNKEN`, `SURFACE_SCRIM` (strings de clases de Tailwind).

- [ ] **Step 1: Escribir el test que falla**

```ts
// dashboard/lib/ui/surface.test.ts
import { describe, expect, it } from 'vitest';
import { surfaceClass, SURFACE_CHROME, SURFACE_RAISED, SURFACE_SUNKEN, SURFACE_SCRIM } from './surface';

describe('surfaceClass', () => {
  it('solo chrome y scrim llevan blur', () => {
    expect(SURFACE_CHROME).toMatch(/backdrop-blur-\[var\(--blur-chrome\)\]/);
    expect(SURFACE_SCRIM).toMatch(/backdrop-blur-\[var\(--blur-chrome\)\]/);
    expect(SURFACE_RAISED).not.toMatch(/backdrop-blur/);
    expect(SURFACE_SUNKEN).not.toMatch(/backdrop-blur/);
  });

  it('cada variante usa su propio token de superficie', () => {
    expect(SURFACE_CHROME).toContain('var(--surface-chrome)');
    expect(SURFACE_RAISED).toContain('var(--surface-raised)');
    expect(SURFACE_SUNKEN).toContain('var(--surface-sunken)');
    expect(SURFACE_SCRIM).toContain('var(--surface-scrim)');
  });

  it('chrome y raised llevan sombra; sunken no', () => {
    expect(SURFACE_CHROME).toContain('var(--shadow-floating)');
    expect(SURFACE_RAISED).toContain('var(--shadow-raised)');
    expect(SURFACE_SUNKEN).not.toContain('shadow');
  });

  it('surfaceClass devuelve la constante de su variante', () => {
    expect(surfaceClass('chrome')).toBe(SURFACE_CHROME);
    expect(surfaceClass('raised')).toBe(SURFACE_RAISED);
    expect(surfaceClass('sunken')).toBe(SURFACE_SUNKEN);
    expect(surfaceClass('scrim')).toBe(SURFACE_SCRIM);
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run lib/ui/surface.test.ts`
Expected: FAIL — no existe `./surface`.

- [ ] **Step 3: Agregar los tokens a `dashboard/styles/tokens.css`**

Valores exactos, sin redondear (copiados de la tabla "Tokens nuevos" del spec):

```css
  /* Superficies: vidrio, elevación y resplandor */
  --surface-chrome: #1d1418d9;
  --surface-raised: #241a1fe6;
  --surface-sunken: #ffffff08;
  --surface-scrim: #0c0709b3;
  --blur-chrome: 18px;
  --border-glass: #fae8ee1f;
  --border-glass-strong: #fae8ee33;
  --shadow-raised: 0 8px 24px -12px #00000099;
  --shadow-floating: 0 24px 56px -20px #000000b3;
  --glow-ambient: radial-gradient(60% 40% at 50% 0%, #ff7ba11f, transparent 70%);
  --layout-shell-inset: 14px;
```

- [ ] **Step 4: Implementar `surfaceClass` y las cuatro constantes en `dashboard/lib/ui/surface.ts`**

Strings de clases arbitrarias de Tailwind, igual que las constantes `BUTTON_*` de `components/orders/order-actions.tsx`. Cada variante combina fondo, borde y sombra; `chrome` y `scrim` suman `backdrop-blur-[var(--blur-chrome)]`. `sunken` no lleva sombra ni borde.

- [ ] **Step 5: Correr el test y verificar que pasa**

Run: `npx vitest run lib/ui/surface.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Agregar la capa de resplandor en `dashboard/app/globals.css`**

Una regla para `body::before`: `fixed`, `inset-0`, `pointer-events: none`, `z-index: 0`, `background-image: var(--glow-ambient)`. El contenido de la app queda por encima.

- [ ] **Step 7: Commit**

```bash
git add dashboard/styles/tokens.css dashboard/app/globals.css dashboard/lib/ui/surface.ts dashboard/lib/ui/surface.test.ts
git commit -m "feat(dashboard): agregar los tokens de superficie y el modulo de clases"
```

---

### Task 2: Aplicar las superficies al shell y al login

**Files:**
- Modify: `dashboard/components/shell/sidebar.tsx:29-32` (clases del `<nav>`)
- Modify: `dashboard/components/shell/topbar.tsx:14` (clases del `<header>`)
- Modify: `dashboard/app/(shell)/layout.tsx:47-55` (margen del sidebar flotante)
- Modify: `dashboard/app/login/page.tsx` (tarjeta de login)
- Test: `dashboard/components/shell/sidebar.test.tsx` (agregar casos)

**Interfaces:**
- Consumes: `SURFACE_CHROME` de `lib/ui/surface.ts` (Task 1).
- Produces: nada nuevo.

- [ ] **Step 1: Escribir el test que falla**

Agregar a `describe('Sidebar', ...)` en `dashboard/components/shell/sidebar.test.tsx`:

```tsx
it('el sidebar flota: superficie de vidrio, radio xl y sin borde pegado al margen', () => {
  render(<Sidebar role="admin" pathname="/pedidos" />);

  const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
  expect(nav.className).toContain('var(--surface-chrome)');
  expect(nav.className).toContain('backdrop-blur-[var(--blur-chrome)]');
  expect(nav.className).toContain('rounded-[var(--radius-xl)]');
  expect(nav.className).not.toMatch(/border-r/);
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run components/shell/sidebar.test.tsx`
Expected: FAIL — el `<nav>` todavía tiene `border-r` y `bg-[color:var(--color-card)]`.

- [ ] **Step 3: Cambiar el `<nav>` de `sidebar.tsx` a superficie flotante**

Reemplazar `border-r border-[color:var(--color-line)] bg-[color:var(--color-card)]` por `SURFACE_CHROME` más `rounded-[var(--radius-xl)]`. El ancho (`w-[var(--layout-sidebar-width)]`), el padding y el resto de las clases quedan como están.

- [ ] **Step 4: Dar el margen al shell en `app/(shell)/layout.tsx`**

El `<div className="flex h-screen">` pasa a llevar `gap-[var(--layout-shell-inset)] p-[var(--layout-shell-inset)]`, para que el sidebar flote separado de los cuatro bordes.

- [ ] **Step 5: Cambiar el `<header>` de `topbar.tsx`**

Reemplazar `bg-[color:var(--color-card)]` por `SURFACE_CHROME`, cambiar `border-b border-[color:var(--color-line)]` por `rounded-[var(--radius-lg)]` (dentro del shell con margen ya no hay borde que separar de nada) y mantener el alto `h-16`.

- [ ] **Step 6: Cambiar la tarjeta de login en `app/login/page.tsx`**

El contenedor de la tarjeta toma `SURFACE_CHROME`. Nada más de esa pantalla cambia.

- [ ] **Step 7: Correr los tests del shell y del login**

Run: `npx vitest run components/shell app/login`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add dashboard/components/shell dashboard/app/\(shell\)/layout.tsx dashboard/app/login/page.tsx
git commit -m "feat(dashboard): hacer flotar el sidebar y dar vidrio al shell y al login"
```

---

### Task 3: Aplicar las superficies al tablero y a los diálogos

**Files:**
- Modify: `dashboard/components/orders/order-card.tsx:90-93` (el `<article>`)
- Modify: `dashboard/components/orders/order-columns.tsx:59` (el contenedor scrolleable de cada columna)
- Modify: `dashboard/components/orders/assign-rider-dialog.tsx:125-127`
- Modify: `dashboard/components/orders/order-detail.tsx` (superficie y fondo oscurecedor)
- Test: `dashboard/components/orders/order-card.test.tsx`, `dashboard/components/orders/order-columns.test.tsx` (agregar casos)

**Interfaces:**
- Consumes: `SURFACE_RAISED`, `SURFACE_SUNKEN`, `SURFACE_CHROME`, `SURFACE_SCRIM` de `lib/ui/surface.ts` (Task 1).
- Produces: nada nuevo.

**Nota de diseño:** el borde de demora (`DELAY_BORDER_CLASS`, `order-card.tsx:41-45`) pisa al borde de vidrio cuando el pedido está demorado. En `ok` el borde pasa de `--color-line` a `--border-glass`; `warn` y `late` no cambian.

- [ ] **Step 1: Escribir los tests que fallan**

En `order-card.test.tsx`:

```tsx
it('la tarjeta usa la superficie elevada, sin blur', () => {
  render(<OrderCard order={pedido('a', 'accepted')} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);

  const article = screen.getByRole('article');
  expect(article.className).toContain('var(--surface-raised)');
  expect(article.className).toContain('var(--shadow-raised)');
  expect(article.className).not.toMatch(/backdrop-blur/);
});

it('un pedido demorado conserva su borde de aviso sobre el de vidrio', () => {
  const demorado = pedido('a', 'accepted', { createdAt: new Date(AHORA.getTime() - 30 * 60_000).toISOString() });
  render(<OrderCard order={demorado} now={AHORA} showAddress={false} onOpen={vi.fn()} actions={null} />);

  const article = screen.getByRole('article');
  expect(article.className).toContain('var(--color-warning)');
  expect(article.className).not.toContain('var(--border-glass)');
});
```

En `order-columns.test.tsx`:

```tsx
it('cada columna se lee como un carril hundido', () => {
  render(<OrderColumns orders={[]} now={AHORA} renderActions={() => null} onOpen={vi.fn()} pulsingColumn={null} />);

  const nuevos = screen.getByTestId('kitchen-column-pending_acceptance');
  expect(nuevos.className).toContain('var(--surface-sunken)');
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx vitest run components/orders/order-card.test.tsx components/orders/order-columns.test.tsx`
Expected: FAIL — las clases de superficie no están.

- [ ] **Step 3: Aplicar las superficies**

- `order-card.tsx`: el `<article>` cambia `bg-[color:var(--color-card)]` por `SURFACE_RAISED`; `DELAY_BORDER_CLASS.ok` pasa a `border-[color:var(--border-glass)]`.
- `order-columns.tsx`: la `<section>` de cada columna suma `SURFACE_SUNKEN` y `rounded-[var(--radius-lg)]`, con el padding que haga falta para que las tarjetas no toquen el borde del carril.
- `assign-rider-dialog.tsx`: el contenedor interno cambia `bg-[color:var(--color-card)]` por `SURFACE_CHROME`; el `fixed inset-0` cambia `bg-black/50` por `SURFACE_SCRIM`.
- `order-detail.tsx`: mismo tratamiento. Como este diálogo puede quedar DEBAJO del de repartidor (`z-[60]` vs `z-50`), su fondo oscurecedor usa `--surface-scrim` **sin** blur; el blur lo pone solo el de repartidor, que es el que queda arriba.

- [ ] **Step 4: Correr la suite entera del dashboard**

Run: `npx vitest run`
Expected: PASS — 188 tests previos más los nuevos de las tasks 1-3.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/orders
git commit -m "feat(dashboard): dar vidrio y elevacion al tablero y a los dialogos"
```

---

### Task 4: Un solo dueño de acciones por tablero

**Files:**
- Modify: `dashboard/lib/orders/use-order-action.ts` (agregar `errorOrderId` y `showError`)
- Create: `dashboard/lib/orders/order-action-context.tsx`
- Modify: `dashboard/components/orders/order-actions.tsx:51-57, 95-107`
- Test: `dashboard/lib/orders/use-order-action.test.tsx`, `dashboard/components/orders/order-actions.test.tsx` (agregar casos)

**Interfaces:**
- Consumes: nada de tareas previas.
- Produces:
  - `UseOrderActionResult` suma `errorOrderId: string | null` y `showError(orderId: string, message: string): void`.
  - `OrderActionProvider({ token, children }: { token: string; children: ReactNode })` — monta UNA instancia de `useOrderAction` para todo su subárbol.
  - `useSharedOrderAction(): UseOrderActionResult | null` — devuelve `null` fuera de un provider.

**Nota de diseño:** `order-history.tsx:255` monta `OrderActions` sin provider y no debe cambiar. Por eso `OrderActions` llama SIEMPRE a `useOrderAction(token)` (nunca condicionalmente) y usa `useSharedOrderAction() ?? own`: con provider gana el compartido, sin provider sigue funcionando como hoy.

- [ ] **Step 1: Escribir los tests que fallan**

En `use-order-action.test.tsx`:

```tsx
it('el error recuerda de qué pedido fue', async () => {
  // run() que falla con un 409 sobre el pedido 'a'
  // → error !== null && errorOrderId === 'a'
});

it('showError expone un error propio del cliente para un pedido', () => {
  // showError('b', 'No se puede pasar de LISTOS a EN COCINA.')
  // → error.message === 'No se puede pasar de LISTOS a EN COCINA.' && errorOrderId === 'b'
});

it('dismissError también limpia el pedido del error', () => {
  // tras showError('b', ...) y dismissError() → error === null && errorOrderId === null
});
```

En `order-actions.test.tsx`:

```tsx
it('con provider, el error solo aparece en la tarjeta a la que pertenece', () => {
  // Dos <OrderActions> (pedidos 'a' y 'b') dentro de un mismo OrderActionProvider,
  // con un error puesto sobre 'a' → el banner aparece una sola vez.
  expect(screen.getAllByLabelText('Descartar error')).toHaveLength(1);
});

it('sin provider sigue funcionando con su propia instancia', () => {
  // <OrderActions> suelto: el botón "Aceptar" dispara acceptOrder igual que hoy.
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx vitest run lib/orders/use-order-action.test.tsx components/orders/order-actions.test.tsx`
Expected: FAIL — `errorOrderId` y `showError` no existen.

- [ ] **Step 3: Extender `useOrderAction` en `lib/orders/use-order-action.ts`**

Agregar el estado `errorOrderId`. En `run`, el `catch` lo setea junto con `setError`; el camino de éxito y `dismissError` lo vuelven a `null`. `showError(orderId, message)` setea los dos a la vez sin tocar la caché ni llamar al backend — es el canal para los errores que nacen en el cliente (un arrastre inválido), de modo que haya UN solo lugar donde se muestran los errores de un pedido.

- [ ] **Step 4: Crear `lib/orders/order-action-context.tsx`**

`OrderActionProvider` llama `useOrderAction(token)` una vez y lo publica por contexto; `useSharedOrderAction` lee ese contexto, con `null` por defecto.

- [ ] **Step 5: Hacer que `OrderActions` prefiera el compartido**

En `order-actions.tsx`: `const own = useOrderAction(token); const shared = useSharedOrderAction(); const { run, pendingOrderId, error, errorOrderId, dismissError } = shared ?? own;`. El `errorBanner` pasa a renderizarse solo si `error && errorOrderId === order.id`.

- [ ] **Step 6: Montar el provider en las dos pantallas del tablero**

`app/cocina/page.tsx` (dentro de `CocinaBoard`) y `app/(shell)/pedidos/page.tsx` (dentro de `PedidosBoard`): envolver el árbol que incluye `OrderColumns` y `OrderDetail` en `<OrderActionProvider token={session.accessToken}>`. `order-history.tsx` NO se toca.

- [ ] **Step 7: Correr la suite entera**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add dashboard/lib/orders dashboard/components/orders/order-actions.tsx dashboard/app/cocina/page.tsx dashboard/app/\(shell\)/pedidos/page.tsx
git commit -m "feat(dashboard): compartir un unico dueno de acciones por tablero"
```

---

### Task 5: Las reglas del soltado, como funciones puras

**Files:**
- Create: `dashboard/lib/orders/drag.ts`
- Test: `dashboard/lib/orders/drag.test.ts`

**Interfaces:**
- Consumes: `OrderStatus`, `RiderDto` de `lib/orders/types.ts`; `KITCHEN_COLUMNS` para las etiquetas de los mensajes.
- Produces:
  - `type DropOutcome = { kind: 'accept' } | { kind: 'ready' } | { kind: 'rider' } | { kind: 'noop' } | { kind: 'invalid'; message: string }`
  - `resolveDrop(from: OrderStatus, to: OrderStatus): DropOutcome`
  - `type RiderDecision = { kind: 'auto'; riderId: string } | { kind: 'ask' } | { kind: 'none' } | { kind: 'unknown' }`
  - `decideRider(riders: RiderDto[] | undefined): RiderDecision`

- [ ] **Step 1: Escribir el test que falla**

```ts
// dashboard/lib/orders/drag.test.ts
import { describe, expect, it } from 'vitest';
import { decideRider, resolveDrop } from './drag';
import type { RiderDto } from './types';

function repartidor(userId: string, available: boolean): RiderDto {
  return { userId, name: `R-${userId}`, email: `${userId}@x.com`, vehicleType: 'moto', available };
}

describe('resolveDrop', () => {
  it('mapea cada paso de avance a su acción', () => {
    expect(resolveDrop('pending_acceptance', 'accepted')).toEqual({ kind: 'accept' });
    expect(resolveDrop('accepted', 'ready')).toEqual({ kind: 'ready' });
    expect(resolveDrop('ready', 'on_the_way')).toEqual({ kind: 'rider' });
  });

  it('soltar en la propia columna no hace nada', () => {
    expect(resolveDrop('accepted', 'accepted')).toEqual({ kind: 'noop' });
  });

  it('saltear una columna es inválido', () => {
    expect(resolveDrop('pending_acceptance', 'on_the_way')).toEqual({
      kind: 'invalid',
      message: 'No se puede pasar de NUEVOS a EN CAMINO.',
    });
  });

  it('volver atrás es inválido', () => {
    expect(resolveDrop('ready', 'accepted')).toEqual({
      kind: 'invalid',
      message: 'No se puede pasar de LISTOS a EN COCINA.',
    });
  });

  it('un pedido que ya salió del tablero es inválido', () => {
    expect(resolveDrop('delivered', 'on_the_way').kind).toBe('invalid');
  });
});

describe('decideRider', () => {
  it('sin lista todavía, pregunta', () => {
    expect(decideRider(undefined)).toEqual({ kind: 'unknown' });
  });

  it('lista vacía es "no hay repartidores"', () => {
    expect(decideRider([])).toEqual({ kind: 'none' });
  });

  it('solo cuentan los disponibles', () => {
    expect(decideRider([repartidor('a', false), repartidor('b', false)])).toEqual({ kind: 'none' });
  });

  it('con uno disponible, lo asigna solo', () => {
    expect(decideRider([repartidor('a', true), repartidor('b', false)])).toEqual({ kind: 'auto', riderId: 'a' });
  });

  it('con dos o más disponibles, pregunta', () => {
    expect(decideRider([repartidor('a', true), repartidor('b', true)])).toEqual({ kind: 'ask' });
  });
});
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `npx vitest run lib/orders/drag.test.ts`
Expected: FAIL — no existe `./drag`.

- [ ] **Step 3: Implementar `resolveDrop` y `decideRider` en `dashboard/lib/orders/drag.ts`**

`resolveDrop` usa una tabla de los tres avances permitidos; cualquier otro par devuelve `invalid`, con el mensaje armado a partir de las etiquetas de `KITCHEN_COLUMNS` (y el propio `status` cuando no hay columna para ese estado). `decideRider` filtra por `available` y ramifica por la cantidad.

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `npx vitest run lib/orders/drag.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/orders/drag.ts dashboard/lib/orders/drag.test.ts
git commit -m "feat(dashboard): decidir el resultado de un soltado con funciones puras"
```

---

### Task 6: El hook de arrastre y la marca de "viajando"

**Files:**
- Modify: `dashboard/package.json` (agregar `@dnd-kit/core` `^6.3.1`)
- Create: `dashboard/lib/orders/use-order-drag.ts`
- Modify: `dashboard/components/orders/order-columns.tsx` (prop `pendingMove`, zonas de soltado)
- Modify: `dashboard/components/orders/order-card.tsx` (tarjeta arrastrable)
- Test: `dashboard/lib/orders/use-order-drag.test.tsx`, `dashboard/components/orders/order-columns.test.tsx` (agregar casos)

**Interfaces:**
- Consumes: `resolveDrop`, `decideRider`, `DropOutcome`, `RiderDecision` (Task 5); `useSharedOrderAction` (Task 4); `acceptOrder`, `markReady`, `assignRider`, `markOnTheWay`, `fetchRiders` de `lib/orders/api.ts`.
- Produces:
  - `interface PendingMove { orderId: string; toStatus: OrderStatus }`
  - `useOrderDrag(args: { orders: OrderDto[]; token: string }): { pendingMove: PendingMove | null; onDragEnd(event: DragEndEvent): void; riderPrompt: OrderDto | null; closeRiderPrompt(): void; sensors: ReturnType<typeof useSensors> }`
  - `OrderColumns` suma dos props **opcionales**: `pendingMove?: PendingMove | null` (por defecto `null`) y `draggable?: boolean` (por defecto `false`). Opcionales a propósito: así los tests ya existentes de `order-columns.test.tsx` y cualquier otro call site siguen compilando sin tocarlos, y una tarjeta solo se vuelve arrastrable donde la pantalla lo pide.

**Nota de diseño:** los tests no simulan el gesto (dnd-kit necesita geometría real que jsdom no da). Prueban `onDragEnd` llamándolo con un `DragEndEvent` sintético, y la ubicación de la tarjeta pasándole `pendingMove` a `OrderColumns`. Los sensores y el gesto se verifican a mano en la tablet.

- [ ] **Step 1: Instalar la librería**

```bash
cd dashboard && npm.cmd install @dnd-kit/core@^6.3.1
```

- [ ] **Step 2: Escribir los tests que fallan**

En `order-columns.test.tsx`:

```tsx
it('la marca de viaje gana sobre el estado que trae la cola', () => {
  // Review Focus 2: el pedido sigue en `accepted` según el servidor (un
  // evento de socket o un refetch puede confirmarlo en pleno viaje) y aun
  // así se muestra en LISTOS hasta que la acción termine.
  const orders = [pedido('a', 'accepted')];
  render(
    <OrderColumns
      orders={orders} now={AHORA} renderActions={() => null} onOpen={vi.fn()}
      pulsingColumn={null} draggable={false} pendingMove={{ orderId: 'a', toStatus: 'ready' }}
    />,
  );

  const listos = screen.getByTestId('kitchen-column-ready');
  expect(within(listos).getByText('#1000')).toBeInTheDocument();
  expect(screen.getByText('1', { selector: '[data-column-count="ready"]' })).toBeInTheDocument();
  expect(within(screen.getByTestId('kitchen-column-accepted')).getByText('Nada en cocina')).toBeInTheDocument();
});
```

En `use-order-drag.test.tsx`:

```tsx
it('soltar en la columna siguiente dispara la acción y marca el viaje', async () => {
  // onDragEnd({ active: { id: 'a' }, over: { id: 'accepted' } }) sobre un pedido
  // en pending_acceptance → llama acceptOrder y expone pendingMove { orderId: 'a', toStatus: 'accepted' }
});

it('la marca se borra cuando la acción termina', async () => {
  // tras resolverse acceptOrder → pendingMove === null
});

it('un soltado inválido no llama al backend y muestra el mensaje en la tarjeta', async () => {
  // ready -> accepted → acceptOrder/markReady nunca se llaman;
  // showError se invocó con el id del pedido y 'No se puede pasar de LISTOS a EN COCINA.'
});

it('ignora el soltado de un pedido que ya tiene una acción en vuelo', async () => {
  // con pendingOrderId === 'a', onDragEnd sobre 'a' → ninguna llamada nueva
});

it('ignora el soltado de un pedido que ya no está en la cola', async () => {
  // orders no contiene 'z' → onDragEnd sobre 'z' no rompe y no llama a nada
});

it('con un solo repartidor disponible asigna sin preguntar', async () => {
  // ready -> on_the_way → assignRider + markOnTheWay; riderPrompt sigue en null
});

it('con dos repartidores disponibles abre el diálogo y no llama al backend', async () => {
  // → riderPrompt es el pedido; assignRider nunca se llamó
});

it('sin repartidores disponibles devuelve la tarjeta con el aviso', async () => {
  // → showError con 'No hay repartidores disponibles.'; pendingMove === null
});

it('si la asignación automática falla, refresca la lista de repartidores', async () => {
  // Con un solo disponible pero assignRider devolviendo 409 (ya no lo está):
  // el pedido vuelve a LISTOS con el mensaje del backend Y la consulta
  // ['riders'] queda invalidada, para que el próximo intento no repita la
  // misma decisión con datos viejos.
});
```

- [ ] **Step 3: Correr los tests y verificar que fallan**

Run: `npx vitest run lib/orders/use-order-drag.test.tsx components/orders/order-columns.test.tsx`
Expected: FAIL — no existe `use-order-drag`; `OrderColumns` no acepta `pendingMove`.

- [ ] **Step 4: Implementar `useOrderDrag` en `dashboard/lib/orders/use-order-drag.ts`**

Toma el pedido de `orders` por el `active.id` del evento (si no está, corta). Lee el estado destino del `over.id` (el id de cada zona de soltado es el `OrderStatus` de su columna). Llama `resolveDrop` y ramifica: `noop` no hace nada; `invalid` llama `showError(orderId, message)`; `accept`/`ready` llaman la acción vía el `run` compartido; `rider` consulta `decideRider` sobre los datos ya cacheados de `['riders']` y ramifica en auto / `riderPrompt` / `showError(orderId, 'No hay repartidores disponibles.')` / `riderPrompt` también para `unknown`. La marca `pendingMove` se setea antes del `await` y se limpia en un `finally`. Mientras `pendingOrderId` del dueño compartido no sea `null` para ese pedido, el soltado se descarta.

El camino automático encadena `assignRider` y `markOnTheWay` dentro del mismo `run` (igual que hace hoy `AssignRiderDialog`, así que un fallo del segundo deja el pedido en `ready` con el repartidor ya asignado, que es inofensivo porque `assign-rider` es idempotente). Si ese `run` termina con error, además invalida `['riders']`: la decisión se tomó con datos cacheados que resultaron viejos, y el próximo intento tiene que partir de la lista fresca.

Sensores: `MouseSensor` con `activationConstraint: { distance: 8 }`, `TouchSensor` con `{ delay: 250, tolerance: 8 }` y `KeyboardSensor`.

- [ ] **Step 5: Hacer droppables las columnas y draggable la tarjeta**

`order-columns.tsx`: cada `<section>` usa `useDroppable({ id: column.status })`; el filtro de pedidos pasa a usar el estado efectivo (`pendingMove?.orderId === order.id ? pendingMove.toStatus : order.status`), tanto para repartir las tarjetas como para el contador. `order-card.tsx`: con `draggable`, el `<article>` usa `useDraggable({ id: order.id })` y aplica sus atributos y listeners al cuerpo clickeable, no a la zona de acciones — un botón nunca debe iniciar un arrastre. Mientras la tarjeta viaja, baja la opacidad y toma `border-[color:var(--border-glass-strong)]`.

- [ ] **Step 6: Correr los tests y verificar que pasan**

Run: `npx vitest run lib/orders/use-order-drag.test.tsx components/orders`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add dashboard/package.json dashboard/package-lock.json dashboard/lib/orders dashboard/components/orders
git commit -m "feat(dashboard): arrastrar tarjetas entre columnas del tablero"
```

---

### Task 7: Montar el arrastre en las dos pantallas

**Files:**
- Modify: `dashboard/app/cocina/page.tsx` (dentro de `CocinaBoard`)
- Modify: `dashboard/app/(shell)/pedidos/page.tsx` (dentro de `PedidosBoard`)
- Test: `dashboard/app/cocina/cocina.test.tsx`, `dashboard/app/(shell)/pedidos/pedidos.test.tsx` (agregar casos)

**Interfaces:**
- Consumes: `useOrderDrag`, `PendingMove` (Task 6); `OrderActionProvider` (Task 4).
- Produces: nada nuevo.

- [ ] **Step 1: Escribir los tests que fallan**

En `cocina.test.tsx` y `pedidos.test.tsx`:

```tsx
it('precarga los repartidores al montar el tablero', async () => {
  // el handler de GET /admin/riders de MSW recibió una llamada sin que se
  // haya abierto ningún diálogo
});

it('el tablero queda dentro de un contexto de arrastre', async () => {
  // las cuatro columnas exponen su zona de soltado:
  // expect(screen.getByTestId('kitchen-column-ready')).toHaveAttribute('data-droppable-id', 'ready')
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `npx vitest run app/cocina app/\(shell\)/pedidos`
Expected: FAIL — no hay precarga de repartidores ni zonas de soltado.

- [ ] **Step 3: Montar `DndContext` y el arrastre en `CocinaBoard`**

Dentro del `OrderActionProvider` de la Task 4: llamar `useOrderDrag({ orders, token })`, envolver `OrderColumns` en `<DndContext sensors={sensors} onDragEnd={onDragEnd} accessibility={{ announcements }}>` y pasarle `pendingMove` y `draggable`. El `riderPrompt` del hook alimenta el mismo `AssignRiderDialog` que ya usa el botón — el estado `assignRiderOrder` existente pasa a derivarse de los dos orígenes.

Anuncios en español para el lector de pantalla: al levantar (`onDragStart`), al pasar sobre una columna (`onDragOver`), al soltar (`onDragEnd`) y al cancelar (`onDragCancel`).

- [ ] **Step 4: Precargar los repartidores**

En ambos tableros, un `useQuery({ queryKey: ['riders'], queryFn: () => fetchRiders(token) })` sin `enabled` — la misma clave que ya usa `AssignRiderDialog`, así que el diálogo la encuentra caliente y `decideRider` puede resolver al instante.

- [ ] **Step 5: Repetir los pasos 3 y 4 en `PedidosBoard`**

Mismo armado. `order-history.tsx` no se toca.

- [ ] **Step 6: Correr la suite entera**

Run: `npx vitest run`
Expected: PASS — todos los tests del dashboard.

- [ ] **Step 7: Verificar a mano en el navegador**

Levantar el dashboard, entrar a `/cocina` y comprobar lo que los tests no cubren: que el sidebar flota, que el vidrio se ve, que apretar y mantener una tarjeta la levanta, que soltarla en la columna siguiente la mueve, y que un toque corto sigue abriendo el detalle.

- [ ] **Step 8: Commit**

```bash
git add dashboard/app
git commit -m "feat(dashboard): habilitar el arrastre en cocina y en pedidos"
```
