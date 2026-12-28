# Finanzas en el dashboard + vidrio premium — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rediseñar el shell del dashboard al lenguaje de vidrio premium de la referencia y construir sobre él la pantalla `/finanzas`, con el endpoint de serie diaria que su gráfico necesita.

**Architecture:** Un solo PR con tres bloques que se construyen en orden: el endpoint nuevo en el backend, después tokens + shell (lo que puede romper las tres pantallas existentes), y recién después Finanzas sobre esa base. La pantalla consume una sola respuesta de `GET /admin/finance/report` para las dos pestañas, más `GET /admin/finance/series` para el gráfico. Toda la aritmética de día comercial la hace el servidor; el navegador nunca calcula fechas.

**Tech Stack:** Backend NestJS 11 / Fastify / TypeORM / PostgreSQL, tests e2e con Jest + supertest. Dashboard Next.js 16.5 / React 19.3 / Tailwind v4 / TanStack Query v5, tests con Vitest + RTL + MSW.

**Spec:** [`docs/superpowers/specs/2026-12-23-dashboard-finanzas-vidrio-design.md`](../specs/2026-12-23-dashboard-finanzas-vidrio-design.md)
Material visual de referencia: `docs/superpowers/specs/assets/2026-12-23-finanzas-vidrio/` — `referencia.jpg` y las tres maquetas aprobadas. **Mirar `pestanas.html` antes de la Task 10**: es la composición aprobada de la pantalla.

## Global Constraints

- Contraste **4.5:1** en todo par texto/fondo, medido sobre el **color compuesto real** de la superficie translúcida, no sobre el token suelto.
- El estado nunca se comunica solo por color.
- Plata en **centavos enteros**; nunca aritmética de punto flotante sobre montos. Formatear con `formatMoneyFromCents` (`dashboard/lib/format/money.ts`).
- **Un dato faltante nunca se muestra como cero.** Si el backend reporta `comisionSinDato`, `costoInsumosSinDato` o `pedidosSinConsumo` > 0, se dice.
- `/finanzas` es **solo admin**: `<SessionGate requiredRoles={['admin']}>` anidado, igual que `app/(shell)/stock/page.tsx`.
- **Sin dependencias nuevas** en el dashboard ni en el backend.
- **No tocar** el interior de Pedidos, Productos ni Stock, ni el bloque `.theme-ops-light` de `tokens.css`.
- Todo color y radio sale de `dashboard/styles/tokens.css`. Nada hardcodeado en componentes.
- Paleta, valores exactos, copiados sin redondear: fondo base `#101713`, fondo secundario `#17221B`, esmeralda principal `#269B68`, esmeralda luminoso `#43C98A`, oliva `#858C43`, oliva claro `#A8AD65`, verde oscuro `#193D2C`, texto principal `#F4F7F4`, texto secundario `#B7C1B9`, texto terciario `#849187`.
- El acento de **datos** es naranja, no verde. El esmeralda es identidad y acciones.
- El texto secundario del dashboard lleva peso explícito (`font-medium` o más): se corrigió a mano hace dos días y el rediseño no lo debe perder.

## Review Focus

1. **Período en curso a mitad de semana o mes** — un miércoles, "Semana" son 3 días contra 7 anteriores; la pantalla no debe mostrar una caída que sólo significa que la semana no terminó. *(Task 8)*
2. **Período anterior en cero** — un local cerrado ayer, o la primera semana de uso: calcular la variación porcentual contra cero no puede dar `Infinity`, `NaN` ni "−100%". *(Task 8)*
3. **Margen negativo** — un día donde los costos superan a las ventas; el número grande, su signo y su flecha tienen que leerse bien, y la flecha no puede decir "subió" porque el número creció hacia menos negativo. *(Task 10)*
4. **El reloj del navegador** — alguien mirando a las 02:00 (antes del corte de las 06:00) o desde otro huso debe ver el mismo "ayer" que el servidor. *(Task 8)*
5. **Un gasto cargado con fecha fuera del período mirado** — la pantalla que estás viendo no cambia, pero la caché del período de ese gasto y la serie sí quedaron viejas. *(Task 13)*

---

## Estructura de archivos

**Backend**
- Modify: `src/modules/finance/finance.service.ts` — `series()` junto a `report()`: comparten `loadSettings` y `windowBounds`, y tienen que coincidir.
- Modify: `src/modules/finance/finance-admin.controller.ts` — ruta `GET series`.
- Create: `test/finance-series.e2e-spec.ts`

**Dashboard — shell**
- Modify: `styles/tokens.css`, `lib/ui/surface.ts`, `app/(shell)/layout.tsx`, `components/shell/sidebar.tsx`, `components/shell/topbar.tsx`, `components/shell/nav-items.ts`
- Create: `components/shell/nav-icon.tsx`, `lib/ui/use-sidebar-collapsed.ts` (+ tests)

**Dashboard — finanzas**
- Create: `lib/finance/{types,api,period,use-finance}.ts` (+ tests)
- Create: `components/finance/{summary-tab,trend-chart,detail-tab,expense-form,expense-list}.tsx` (+ tests)
- Create: `app/(shell)/finanzas/page.tsx` (+ test)

---

## Task 1: Endpoint de serie diaria

**Files:**
- Modify: `backend/src/modules/finance/finance.service.ts`
- Modify: `backend/src/modules/finance/finance-admin.controller.ts`
- Test: `backend/test/finance-series.e2e-spec.ts`

**Interfaces:**
- Consumes: `loadSettings()`, `windowBounds()`, `currentBusinessDate()` (ya existen, privados/importados en ese service).
- Produces:
```ts
export interface FinanceSeriesDay {
  date: string;            // YYYY-MM-DD, día comercial
  ventasCents: number;
  costosCents: number;     // comisión + costo insumos + merma + gastos
  margenCents: number;     // ventasCents - costosCents
  tieneGastos: boolean;    // si ese día tiene al menos un gasto cargado
}
export interface FinanceSeries {
  days: FinanceSeriesDay[];
  currentBusinessDate: string;  // YYYY-MM-DD según el servidor
}
async series(from: string, to: string): Promise<FinanceSeries>
```

**Por qué no se reusa `reportForWindow` por día:** son 10 consultas por día; 14 días serían 140. La serie usa consultas agrupadas por día comercial. La consistencia con el reporte no se garantiza por código compartido sino **por el test del paso 1**, que es el contrato.

- [ ] **Step 1: Escribir los tests e2e que fallan**

En `backend/test/finance-series.e2e-spec.ts`, siguiendo el patrón de `finance-report.e2e-spec.ts` (sembrar con SQL, pegarle al endpoint con supertest, token de admin firmado con `env.JWT_SECRET`):

```ts
it('la serie de un día coincide exactamente con el reporte de ese mismo día', async () => {
  // Sembrar un día con ventas, un pago con comisión, un consumo, una merma y un gasto.
  const serie = await getSeries(dia, dia);
  const reporte = await getReport('daily', dia);
  expect(serie.days).toHaveLength(1);
  expect(serie.days[0].ventasCents).toBe(reporte.ventas.totalCents);
  expect(serie.days[0].costosCents).toBe(
    reporte.comisionCents + reporte.costoInsumosCents + reporte.mermaCents + reporte.gastosCents,
  );
  expect(serie.days[0].margenCents).toBe(reporte.margenCents);
});

it('respeta el corte de día comercial: un pedido a las 03:00 cuenta en el día anterior', async () => { /* … */ });
it('devuelve una fila por día del rango, incluso los días sin actividad, en cero', async () => { /* … */ });
it('tieneGastos distingue un día sin gastos de uno con un gasto de $0', async () => { /* … */ });
it('devuelve currentBusinessDate según store_settings, no la fecha del reloj', async () => { /* … */ });
it('un rango que excede el tope de días devuelve 400', async () => { /* … */ });
it('from posterior a to devuelve 400', async () => { /* … */ });
it('una fecha mal formada devuelve 400, no cae al default en silencio', async () => { /* … */ });
it('staff no puede leer la serie (403)', async () => { /* … */ });
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd backend && npx jest test/finance-series.e2e-spec.ts --runInBand`
Expected: FAIL — 404 en la ruta.

- [ ] **Step 3: Implementar `series(from: string, to: string): Promise<FinanceSeries>` en `finance.service.ts`**

Una consulta agrupada por día comercial por cada línea (ventas, comisión, costo de insumos, merma, gastos), más la bandera de gastos. El día comercial de un instante se deriva restándole `cutoffHour` horas en la zona del local antes de truncar al día; usar la misma `cutoffHour`/`timezone` de `loadSettings()` y el mismo conjunto de estados de venta (`SALE_STATUSES_SQL`) que `ventasLine`. Los días sin filas se rellenan en cero del lado de TypeScript, para que el rango salga completo.

- [ ] **Step 4: Agregar `@Get('series')` en `finance-admin.controller.ts`**

`from` y `to` obligatorios, validados con el mismo `parseDate` que ya usa el controller. Tope máximo de días: **92**. Fuera de rango, `from > to`, o fecha inválida → 400.

- [ ] **Step 5: Correr los tests y verificar que pasan**

Run: `cd backend && npx jest test/finance-series.e2e-spec.ts --runInBand`
Expected: PASS

- [ ] **Step 6: Correr los tests financieros existentes para confirmar que no se rompió nada**

Run: `cd backend && npx jest test/finance-report.e2e-spec.ts test/finance-expenses.e2e-spec.ts --runInBand`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add backend/src/modules/finance backend/test/finance-series.e2e-spec.ts
git commit -m "feat(finance): endpoint de serie diaria para el gráfico de tendencia"
```

---

## Task 2: Paleta y tokens de vidrio

**Files:**
- Modify: `dashboard/styles/tokens.css` (bloque `:root`; **no tocar** `.theme-ops-light`)
- Modify: `dashboard/lib/ui/surface.ts`

**Interfaces:**
- Produces: tokens nuevos `--surface-glass-chrome`, `--surface-glass-card`, `--surface-glass-inset`, `--blur-card`, `--border-glass-top`, `--color-data-accent`, `--texture-grain`; `--gradient-ambient`/`--glow-ambient` (ya existentes) retintados a la paleta esmeralda/oliva; y las constantes `SURFACE_GLASS_CHROME` / `SURFACE_GLASS_CARD` en `surface.ts`.

- [ ] **Step 1: Reemplazar la paleta en `:root`**

Los diez valores de Global Constraints. Los tres de texto (`--color-text-primary/secondary/muted`) reemplazan a los cálidos actuales (`#f6eef0`, `#ddd0d4`, `#bba9ae`). `--color-accent` pasa a `#269B68` y `--color-accent-hover` a `#43C98A`. Los semánticos (`--color-success/danger/warning/info`) se re-templan a la paleta fría conservando nombre y rol.

- [ ] **Step 2: Retintar el fondo ambiente existente y agregar el grano**

`tokens.css` ya tiene `--gradient-ambient` (el `background-image` de `<body>`, en `app/globals.css:21`) y `--glow-ambient` (el de `body::before`, `app/globals.css:53`) — son el fondo de **toda la app**, no solo del shell. No crear un sistema paralelo: **retintar esos dos** a la paleta esmeralda/oliva (tres paradas radiales — esmeralda arriba a la izquierda, oliva a la derecha, verde oscuro abajo — en vez del degradado lineal musgo actual), y agregar como token nuevo `--texture-grain` (grano fino, para que el blur tenga algo irregular que desenfocar) más la jerarquía de vidrio de tres niveles: chrome (más translúcido y más blur), card (intermedio), inset (el menos). Valores exactos de opacidad, blur y sombra a criterio del implementador; el punto de partida validado está en `assets/2026-12-23-finanzas-vidrio/fondo-vidrio.html`, variante C. `/login` y cualquier pantalla fuera del shell heredan el retinte sin cambio de código — es esperado, el cambio de paleta en `:root` ya era global.

- [ ] **Step 3: Definir `--color-data-accent` (naranja) y ajustar `--color-series-1/2/3`**

Las series tienen que convivir con el naranja y distinguirse entre sí en escala de grises (restricción "el estado nunca se comunica solo por color").

- [ ] **Step 4: Exportar las superficies nuevas en `surface.ts`**

`SURFACE_GLASS_CHROME` y `SURFACE_GLASS_CARD`, en el mismo estilo que las constantes existentes. Las cuatro actuales (`SURFACE_CHROME`, `SURFACE_RAISED`, `SURFACE_SUNKEN`, `SURFACE_SCRIM`) **se mantienen**: las usan Pedidos, Productos y Stock.

- [ ] **Step 5: Correr la suite completa del dashboard**

Run: `cd dashboard && npx vitest run`
Expected: PASS, 429/429 — ningún test mira colores, así que un fallo acá significa que se rompió algo estructural.

- [ ] **Step 6: Commit**

```bash
git add dashboard/styles/tokens.css dashboard/lib/ui/surface.ts
git commit -m "feat(dashboard): paleta esmeralda/oliva y tokens de vidrio premium"
```

---

## Task 3: Capa de fondo del shell

**Files:**
- Modify: `dashboard/app/(shell)/layout.tsx`
- Test: `dashboard/app/(shell)/layout.test.tsx` (crear)

**Interfaces:**
- Consumes: `--gradient-ambient`/`--glow-ambient` (ya retintados en la Task 2) y `--texture-grain` (nuevo en la Task 2).

Hoy el fondo ambiente vive en `app/globals.css` como `background-image` de `<body>` más un `body::before` — ninguno de los dos es un nodo del DOM que un test de React Testing Library pueda consultar (son CSS puro). Esta tarea agrega, SOLO dentro de `ShellChrome`, un elemento propio detrás del contenido (`aria-hidden`, `fixed inset-0`, `pointer-events-none`) que pinta esos mismos gradientes ya retintados más la capa de grano — cubre visualmente al fondo de `<body>` en toda página que cuelgue del shell (no hace falta tocarlo ni retirarlo); fuera del shell (`/login`) sigue el fondo de `<body>` solo, ya retintado por la Task 2.

- [ ] **Step 1: Escribir el test que falla**

```tsx
it('monta la capa de fondo detrás del contenido, oculta para lectores de pantalla', () => { /* el elemento existe y tiene aria-hidden */ });
it('la capa de fondo no intercepta clics', () => { /* pointer-events-none */ });
```

- [ ] **Step 2: Correr y verificar que falla**

Run: `cd dashboard && npx vitest run "app/(shell)/layout.test.tsx"`

- [ ] **Step 3: Agregar la capa en `ShellChrome`**

Gradientes y grano en capas separadas, dentro de ese único elemento `fixed inset-0`; el grano es lo que le da al blur algo irregular que desenfocar y es la razón de ser de la variante elegida.

- [ ] **Step 4: Correr y verificar que pasa**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): capa de iluminación ambiental y grano detrás del shell"
```

---

## Task 4: Sidebar de vidrio con íconos

**Files:**
- Modify: `dashboard/components/shell/sidebar.tsx`, `dashboard/components/shell/nav-items.ts`, `dashboard/app/(shell)/layout.tsx`
- Create: `dashboard/components/shell/nav-icon.tsx`
- Test: `dashboard/components/shell/sidebar.test.tsx` (ya existe — extender)

**Interfaces:**
- Consumes: `SURFACE_GLASS_CHROME` (Task 2); `useGateSession()` ya resuelto en `ShellChrome`.
- Produces: `NavItem` gana `icon: NavIconName`; `<NavIcon name={...} />` en `nav-icon.tsx`; `Sidebar` gana la prop `user: SessionUser` — `layout.tsx` ya tiene la sesión y se la pasa, igual que a `Topbar`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('cada item del menú muestra su ícono, marcado como decorativo', () => { /* aria-hidden en el svg */ });
it('el item activo se distingue por algo más que color', () => { /* aria-current + marca visible */ });
it('muestra el nombre y el rol del usuario en la cabecera del sidebar', () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/shell/sidebar.test.tsx`

- [ ] **Step 3: Crear `nav-icon.tsx` con un ícono SVG inline por sección**

Sin dependencias nuevas: SVG a mano, `currentColor`, `aria-hidden="true"`.

- [ ] **Step 4: Agregar `icon` a cada entrada de `NAV_SECTIONS` y renderizarlo en `Sidebar`**

- [ ] **Step 5: Aplicar el vidrio y el bloque de usuario**

`Sidebar` pasa a recibir el usuario de la sesión (`name`, `role`) para la cabecera. El item activo lleva fondo esmeralda translúcido, borde iluminado y la marca no-cromática del paso 1.

- [ ] **Step 6: Correr los tests del sidebar y la suite completa**

Run: `cd dashboard && npx vitest run`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git commit -m "feat(dashboard): sidebar de vidrio con íconos y bloque de usuario"
```

---

## Task 5: Colapsar el sidebar

**Files:**
- Create: `dashboard/lib/ui/use-sidebar-collapsed.ts`, `dashboard/lib/ui/use-sidebar-collapsed.test.tsx`
- Modify: `dashboard/components/shell/sidebar.tsx`
- Test: `dashboard/components/shell/sidebar.test.tsx`

**Interfaces:**
- Produces: `useSidebarCollapsed(): { collapsed: boolean; toggle(): void }`, con persistencia en `localStorage` bajo la clave `dashboard.sidebar.collapsed`.

Colapsado deja una **barra angosta con los íconos**, no esconde el sidebar: no se pierde la navegación.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
// use-sidebar-collapsed.test.tsx
it('arranca expandido cuando no hay nada guardado', () => { /* … */ });
it('recuerda el estado colapsado entre montajes', () => { /* … */ });
it('no explota si localStorage tira una excepción', () => { /* modo privado */ });

// sidebar.test.tsx
it('el botón de colapsar dice qué va a hacer y refleja el estado', () => { /* aria-expanded / aria-label */ });
it('colapsado sigue mostrando los íconos y oculta las etiquetas de texto', () => { /* … */ });
it('colapsado, cada item conserva su nombre accesible', () => { /* el nombre no desaparece con el texto */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Implementar `useSidebarCollapsed`**

Lectura de `localStorage` diferida a después del montaje: leerla durante el render desincroniza la hidratación de Next.

- [ ] **Step 4: Agregar el botón y el modo colapsado en `Sidebar`**

El ancho sale de un token (`--layout-sidebar-width-collapsed`), con transición usando `--easing-standard`.

- [ ] **Step 5: Correr los tests y verificar que pasan**

- [ ] **Step 6: Commit**

```bash
git commit -m "feat(dashboard): botón para colapsar el sidebar a barra de íconos"
```

---

## Task 6: Barra superior de vidrio con estado real del local

**Files:**
- Modify: `dashboard/components/shell/topbar.tsx`, `dashboard/app/(shell)/layout.tsx`
- Test: `dashboard/components/shell/topbar.test.tsx` (crear)

**Interfaces:**
- Consumes: `fetchStoreStatus(token)` de `lib/orders/api.ts`, que devuelve `StoreStatus { open, acceptingOrders, minOrderAmountCents }`.

Hoy `Topbar` nunca recibe `storeOpen` y cae al default `true`: dice "Local abierto" siempre, sepa el sistema o no si es cierto. Se cablea al estado real, con `refetchInterval: 60_000`, igual que `kitchen-header.tsx`.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('muestra "Local cerrado" cuando el backend dice que está cerrado', async () => { /* … */ });
it('mientras no sabe el estado no afirma ninguno de los dos', async () => { /* ni "abierto" ni "cerrado" */ });
it('si la consulta falla no afirma que está abierto', async () => { /* … */ });
```

El segundo y el tercero son la regla del proyecto aplicada acá: un dato que falta no se muestra como el valor cómodo.

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Cablear la consulta y aplicar el vidrio a `Topbar`**

La clave de React Query es `['store-status']`, la misma que ya usa `kitchen-header.tsx`, para que compartan caché. `storeOpen` pasa de `boolean` con default a `boolean | undefined`, donde `undefined` es "todavía no sé".

- [ ] **Step 4: Correr los tests y la suite completa**

Run: `cd dashboard && npx vitest run`

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): barra superior de vidrio y estado real del local"
```

---

## Task 7: Tipos y cliente de API de finanzas

**Files:**
- Create: `dashboard/lib/finance/types.ts`, `dashboard/lib/finance/api.ts`, `dashboard/lib/finance/api.test.ts`

**Interfaces:**
- Consumes: `apiFetch` de `lib/api/client.ts`; la forma de `FinanceSeries`/`FinanceSeriesDay` que expone la Task 1 (`backend/src/modules/finance/finance.service.ts`).
- Produces:
```ts
export type ReportPeriod = 'daily' | 'weekly' | 'monthly';
export type ExpenseCategory = 'alquiler' | 'sueldos' | 'repartidores' | 'servicios'
  | 'impuestos' | 'mantenimiento' | 'marketing' | 'otros';
export interface Expense { id: string; category: ExpenseCategory; amountCents: number; description: string; date: string; }
/** La ventana que el backend devuelve dentro del reporte (`report.period`). */
export interface BusinessDayWindow { kind: ReportPeriod; from: string; to: string; }
/** Espejan backend/src/modules/finance/finance.service.ts (Task 1) — mismos nombres de campo. */
export interface FinanceSeriesDay {
  date: string;
  ventasCents: number;
  costosCents: number;
  margenCents: number;
  tieneGastos: boolean;
}
export interface FinanceSeries {
  days: FinanceSeriesDay[];
  currentBusinessDate: string;
}
// FinanceReport / FinanceReportPeriod / SalesLine / ExpenseByCategory / DiscountByCause
// también espejan finance.service.ts — mismos nombres de campo.

fetchFinanceReport(token: string, period: ReportPeriod, date?: string): Promise<FinanceReport>
fetchFinanceSeries(token: string, from: string, to: string): Promise<FinanceSeries>
fetchExpenses(token: string, params: { from?: string; to?: string }): Promise<Expense[]>
createExpense(token: string, input: Omit<Expense, 'id'>): Promise<Expense>
updateExpense(token: string, id: string, input: Partial<Omit<Expense, 'id'>>): Promise<Expense>
deleteExpense(token: string, id: string): Promise<void>
```
`EXPENSE_CATEGORIES` se exporta como arreglo, en el mismo orden que `backend/src/modules/finance/expense-categories.ts`.

- [ ] **Step 1: Escribir los tests que fallan**

Mismo patrón que `lib/stock/api.test.ts` y `lib/products/api.test.ts`: MSW por función, verificando ruta, método, query y que el token viaja.

```ts
it('fetchFinanceReport pega a /admin/finance/report con period y date', async () => { /* … */ });
it('fetchFinanceReport sin date no manda el parámetro', async () => { /* … */ });
it('fetchFinanceSeries pega a /admin/finance/series con from y to', async () => { /* … */ });
it('createExpense manda el monto en centavos enteros', async () => { /* … */ });
it('deleteExpense resuelve sin cuerpo', async () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run lib/finance/api.test.ts`

- [ ] **Step 3: Implementar `types.ts` y `api.ts`**

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): tipos y cliente de API de finanzas"
```

---

## Task 8: Lógica de período (pura)

**Files:**
- Create: `dashboard/lib/finance/period.ts`, `dashboard/lib/finance/period.test.ts`

Todas funciones puras y sin React: es donde viven los cuatro primeros puntos de Review Focus.

**Interfaces:**
- Produces:
```ts
export type PeriodChoice = 'ayer' | 'semana' | 'mes';
/** El `date` que hay que mandarle al backend, derivado del día comercial DEL SERVIDOR. */
export function reportDateFor(choice: PeriodChoice, currentBusinessDate: string): string;
export function periodKindFor(choice: PeriodChoice): ReportPeriod;
/** Un período en curso (semana/mes corrientes) es incompleto: su comparación no es pareja. */
export function isPartialPeriod(choice: PeriodChoice, period: BusinessDayWindow, currentBusinessDate: string): boolean;
/** `null` cuando no se puede calcular una variación honesta (anterior en cero). */
export function variation(currentCents: number, previousCents: number): { pct: number; direction: 'up' | 'down' } | null;
/** Días del período sin ningún gasto cargado, a partir de la serie. */
export function daysWithoutExpenses(days: FinanceSeriesDay[]): number;
```

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// Review Focus 4: el día comercial lo dice el servidor
it('reportDateFor("ayer") resta un día al día comercial del servidor, no a new Date()', () => {
  expect(reportDateFor('ayer', '2026-12-23')).toBe('2026-12-22');
});
it('reportDateFor cruza bien el fin de mes', () => {
  expect(reportDateFor('ayer', '2027-01-01')).toBe('2026-12-31');
});
it('reportDateFor("semana") y ("mes") usan el día comercial en curso', () => { /* el backend resuelve la ventana */ });

// Review Focus 1: período en curso
it('la semana en curso es parcial', () => { /* … */ });
it('una semana ya terminada no es parcial', () => { /* … */ });
it('"ayer" nunca es parcial', () => { /* … */ });

// Review Focus 2: anterior en cero
it('variation devuelve null si el período anterior fue cero', () => {
  expect(variation(50_000, 0)).toBeNull();
});
it('variation devuelve null si los dos son cero', () => {
  expect(variation(0, 0)).toBeNull();
});
it('variation marca "down" cuando bajó', () => {
  expect(variation(90_000, 100_000)).toEqual({ pct: -10, direction: 'down' });
});
// Review Focus 3: margen negativo
it('variation trata bien un valor negativo: de -50.000 a -10.000 es "up"', () => { /* … */ });

it('daysWithoutExpenses cuenta los días con tieneGastos en false', () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run lib/finance/period.test.ts`

- [ ] **Step 3: Implementar `period.ts`**

La aritmética de fechas opera sobre el string `YYYY-MM-DD` y `Date.UTC`, nunca sobre la hora local del navegador.

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): lógica de período de finanzas, con el día comercial del servidor"
```

---

## Task 9: Hooks de finanzas

**Files:**
- Create: `dashboard/lib/finance/use-finance.ts`, `dashboard/lib/finance/use-finance.test.tsx`

**Interfaces:**
- Consumes: Tasks 7 y 8.
- Produces:
```ts
export const FINANCE_REPORT_KEY = (period: ReportPeriod, date: string) => ['finance-report', period, date] as const;
export const FINANCE_SERIES_KEY = (from: string, to: string) => ['finance-series', from, to] as const;
export const EXPENSES_KEY = (from: string, to: string) => ['finance-expenses', from, to] as const;

useFinanceReport(token, period, date): { report, isLoading, error }
useFinanceSeries(token, from, to): { series, isLoading, error }
useExpenseMutations(token): { create, update, remove, isPending, error }
```

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('useFinanceReport cachea por período y fecha: cambiar de pestaña no vuelve a pedir', async () => { /* una sola request */ });
it('crear un gasto invalida reporte, serie y lista de gastos', async () => { /* … */ });
it('borrar un gasto invalida lo mismo que crearlo', async () => { /* … */ });
it('una mutación fallida igual deja los datos frescos del servidor', async () => { /* onSettled, no onSuccess */ });
```

El primero es el anti-objetivo "cambiar de pestaña hace esperar": las dos pestañas comparten la misma consulta.

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Implementar los hooks**

Invalidación en `onSettled` y **por prefijo** (`['finance-report']`, `['finance-series']`, `['finance-expenses']`), no por la clave exacta del período visible: un gasto puede tener fecha de otro período, y esas entradas de caché también quedaron viejas (Review Focus 5). Sin estado optimista, igual que `useStock`.

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): hooks de reporte, serie y gastos"
```

---

## Task 10: Pestaña Resumen

**Files:**
- Create: `dashboard/components/finance/summary-tab.tsx`, `dashboard/components/finance/summary-tab.test.tsx`

Composición aprobada: `assets/2026-12-23-finanzas-vidrio/pestanas.html`, bloque "Pestaña 1".

**Interfaces:**
- Consumes: `FinanceReport`, `FinanceSeries`, `variation`, `isPartialPeriod`, `daysWithoutExpenses`.
- Produces: `<SummaryTab report={...} series={...} choice={...} onLoadExpense={...} />`

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('muestra el margen del período, grande, formateado en pesos', () => { /* … */ });
it('aclara que el día comercial corre de corte a corte, no de medianoche', () => { /* … */ });
it('avisa que el margen es provisional cuando hay días sin gastos cargados, y dice cuántos', () => { /* … */ });
it('el indicador de gastos en cero sin gastos cargados dice "sin cargar", no "$ 0"', () => { /* … */ });
it('no muestra la variación cuando el período anterior fue cero', () => { /* … */ });
// Review Focus 1
it('en un período en curso no muestra la comparación como si fuera pareja', () => { /* oculta o rotulada parcial */ });
// Review Focus 3
it('un margen negativo se muestra con su signo y no se lee como ganancia', () => { /* … */ });
it('un margen que pasó de -50.000 a -10.000 muestra la flecha hacia arriba', () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

Run: `cd dashboard && npx vitest run components/finance/summary-tab.test.tsx`

- [ ] **Step 3: Implementar `SummaryTab`**

Margen grande, comparación, aviso de provisional, y los cuatro indicadores: ventas, costo de insumos, gastos, pedidos.

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): pestaña Resumen de finanzas"
```

---

## Task 11: Gráfico de tendencia

**Files:**
- Create: `dashboard/components/finance/trend-chart.tsx`, `dashboard/components/finance/trend-chart.test.tsx`

SVG a mano, sin dependencias nuevas.

**Interfaces:**
- Consumes: `FinanceSeriesDay[]`.
- Produces: `<TrendChart days={...} />`

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('dibuja una barra de ventas y una de costos por día', () => { /* … */ });
it('marca los días sin gastos cargados como incompletos', () => { /* la barra está inflada */ });
it('expone los valores de cada día como texto accesible', () => { /* no sólo como geometría */ });
it('una serie vacía muestra un mensaje, no un gráfico en blanco', () => { /* … */ });
it('una serie con todos los días en cero no rompe la escala', () => { /* sin división por cero */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Implementar `TrendChart`**

"Costos" es `costosCents`, que el backend ya define como comisión + insumos + merma + gastos — la misma suma que resta en el margen.

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): gráfico de tendencia de ventas y costos"
```

---

## Task 12: Pestaña Detalle

**Files:**
- Create: `dashboard/components/finance/detail-tab.tsx`, `dashboard/components/finance/detail-tab.test.tsx`

Composición aprobada: `assets/2026-12-23-finanzas-vidrio/pestanas.html`, bloque "Pestaña 2".

**Interfaces:**
- Consumes: `FinanceReport`.
- Produces: `<DetailTab report={...} />`

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('arma el margen línea por línea: ventas, comisión, insumos, merma, gastos', () => { /* … */ });
it('desglosa ventas en subtotal, envíos y descuentos', () => { /* … */ });
it('el aviso de comisión sin dato aparece junto a la línea de comisión', () => { /* no al pie */ });
it('el aviso de pedidos sin consumo aparece junto a la línea de costo de insumos', () => { /* … */ });
it('no muestra aviso cuando no falta ningún dato', () => { /* … */ });
it('marca reembolsos y compras como informativos, fuera del margen', () => { /* … */ });
it('lista los gastos por categoría y los descuentos por causa', () => { /* … */ });
it('un período sin gastos por categoría no muestra una tabla vacía', () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Implementar `DetailTab`**

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): pestaña Detalle con el armado del margen"
```

---

## Task 13: Alta, edición y borrado de gastos

**Files:**
- Create: `dashboard/components/finance/expense-form.tsx`, `dashboard/components/finance/expense-list.tsx` (+ tests)

**Interfaces:**
- Consumes: `useExpenseMutations`, `EXPENSE_CATEGORIES`, `parseCostToCents` (`lib/stock/cost.ts`, ya existe y acepta `"0"`).
- Produces: `<ExpenseForm defaultDate={...} expense={...} onClose={...} />`, `<ExpenseList expenses={...} onEdit={...} onDelete={...} />`

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('ofrece las ocho categorías del catálogo', () => { /* … */ });
it('no ofrece "insumos" ni "mercadería" como categoría', () => { /* se cargan en Stock; acá sería doble conteo */ });
it('explica que la compra de insumos va en Stock, no acá', () => { /* línea de ayuda */ });
it('la fecha arranca en el día que se está mirando, no en hoy', () => { /* … */ });
it('manda el monto en centavos enteros', () => { /* 1.234,56 -> 123456 */ });
it('rechaza un monto vacío o no numérico sin llamar al backend', () => { /* … */ });
it('pide confirmación antes de borrar', () => { /* … */ });
// Review Focus 5
it('cargar un gasto con fecha de otro período también refresca ese período', () => { /* invalidación por prefijo */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Implementar los dos componentes**

- [ ] **Step 4: Correr y verificar que pasan**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): alta, edición y borrado de gastos"
```

---

## Task 14: Armado de la pantalla

**Files:**
- Create: `dashboard/app/(shell)/finanzas/page.tsx`, `dashboard/app/(shell)/finanzas/page.test.tsx`

**Interfaces:**
- Consumes: Tasks 7 a 13.

- [ ] **Step 1: Escribir los tests que fallan**

```tsx
it('un staff ve "No tenés permiso", nunca el margen', async () => { /* SessionGate requiredRoles admin */ });
it('arranca en la pestaña Resumen y en el período "Ayer"', async () => { /* … */ });
it('cambiar de pestaña no dispara una segunda llamada al reporte', async () => { /* … */ });
it('cambiar de período pide el reporte de ese período', async () => { /* … */ });
it('mientras carga no muestra un margen en cero', async () => { /* … */ });
it('si el reporte falla lo dice, y no muestra números viejos como si fueran de este período', async () => { /* … */ });
```

- [ ] **Step 2: Correr y verificar que fallan**

- [ ] **Step 3: Implementar la página**

`SessionGate requiredRoles={['admin']}` anidado, igual que `app/(shell)/stock/page.tsx`. El rango de la serie se deriva del período elegido y del `currentBusinessDate` que devuelve la propia serie.

- [ ] **Step 4: Correr la suite completa**

Run: `cd dashboard && npx vitest run`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(dashboard): pantalla de Finanzas con pestañas Resumen y Detalle"
```

---

## Task 15: Verificación visual y de contraste

**Files:**
- Modify: `docs/superpowers/specs/2026-12-23-dashboard-finanzas-vidrio-design.md` (anotar los resultados al pie)

Ningún test automatizado dice si algo "parece cristal", y el contraste sobre una superficie translúcida depende del **color compuesto real**, no del token. Esta tarea es la verificación que la elección de construir todo en un PR dejó sin cubrir.

- [ ] **Step 1: Levantar el dev server y recorrer las pantallas existentes**

Run: `cd dashboard && npm run dev`
Verificar a ojo que **Pedidos, Productos y Stock** siguen legibles y funcionando con el shell nuevo, y que Stock **sigue en tema claro**.

- [ ] **Step 2: Medir el contraste de cada par texto/superficie**

Sobre el color compuesto (superficie translúcida + gradiente + grano), no sobre el token suelto. Mínimo 4.5:1. Dejar la tabla de resultados en el documento de diseño.

- [ ] **Step 3: Comparar contra la referencia**

`assets/2026-12-23-finanzas-vidrio/referencia.jpg` y los criterios de aceptación 1 y 2 del documento: ¿se percibe el cristal?, ¿hay profundidad entre fondo, chrome, tarjetas e interiores?

- [ ] **Step 4: Verificar el sidebar colapsado**

Colapsar, navegar, recargar la página: el estado se recuerda y la navegación sigue disponible.

- [ ] **Step 5: Correr las dos suites completas**

Run: `cd dashboard && npx vitest run` y `cd backend && npx jest --maxWorkers=2`
Expected: PASS las dos.

- [ ] **Step 6: Commit**

```bash
git commit -m "docs(spec): resultados de la verificación visual y de contraste"
```

**La aprobación visual final contra la referencia es del dueño, no del builder.**
