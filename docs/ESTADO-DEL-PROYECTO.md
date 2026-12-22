# Estado del proyecto — pizzeria-app

> Documento vivo de handoff. Se actualiza cada vez que termina una feature
> grande, para que una sesión nueva (incluida una que arranca en otro chat o
> dispositivo) pueda retomar sin haber visto el historial de conversación.
> Última actualización: 2026-12-22, justo después de mergear el PR #20
> (receta de producto / ingredientes por tamaño).

## Qué es esto

App de pedidos para una pizzería de **un solo local** en San Juan, Argentina.
El objetivo de fondo (ver spec padre) es que el dueño venda directo, sin la
comisión ni la intermediación de marketplaces tipo PedidosYa/Rappi: canal
propio, repartidor propio, datos propios.

Son, en diseño final, **tres superficies**:

1. **Backend** (NestJS 11 + Fastify + PostgreSQL/PostGIS) — completo.
2. **Dashboard administrativo** (Next.js, para `staff`/`admin`) — en
   construcción, screen por screen.
3. **App móvil del cliente** (React Native + Expo) — **todavía no existe en
   este repo.** Es la pieza central del objetivo de negocio y hoy no tiene ni
   una línea de código. Ver "Qué falta" más abajo.

Spec padre completo (léelo antes de diseñar cualquier cosa nueva):
`docs/superpowers/specs/2026-11-27-app-pedidos-pizzeria-design.md`.

## Stack y convenciones que no son obvias leyendo el código

- Plata siempre en **centavos enteros** (`*_cents`), nunca float. Cantidades
  de receta en **milésimas** (`quantityThousandths`), mismo patrón.
- Lógica de negocio con **SQL parametrizado crudo** (`dataSource.query` /
  `manager.query`), **nunca repositorios de TypeORM** para leer/escribir
  (las entidades de TypeORM se usan solo para migraciones/tipos).
- Soft deletes vía `deleted_at`.
- Todo lo del pedido es snapshot: nombres y precios congelados en el momento
  de la compra, nunca ids de catálogo vivos.
- `NULL` significa "no sé" y se cuenta aparte; nunca se suma como `0` (el
  reporte financiero tiene contadores explícitos de dato faltante por esto).
- Hora local vía luxon + `store_settings.timezone`; el día comercial corta a
  las 06:00 locales, configurable.
- ABM de plata es admin-only; `orders-admin` es el único endpoint que incluye
  `staff`. El backend es la autoridad de permisos — el dashboard oculta botones
  pero el servidor ya rechaza.
- Tests de backend: solo corren si el archivo termina en `*.e2e-spec.ts`
  (incluso los unitarios puros). Suite completa con `--maxWorkers=2` (con el
  default muere por OOM, son 35+ specs y cada uno levanta una app Nest
  completa); `--maxWorkers=1` para una corrida "de verdad, sin dudas".
- Dashboard: Next.js 16 / React 19 / TypeScript / Tailwind v4 (**solo
  valores arbitrarios de tokens CSS, nunca hex crudo**) / TanStack Query v5 /
  Vitest + RTL + MSW. Convención es-AR para números: coma decimal, punto de
  miles (`dashboard/lib/price.ts` y `dashboard/lib/quantity.ts`).
- Tokens visuales del dashboard en `dashboard/styles/tokens.css` — dirección
  visual elegida: tema oscuro único (no hay toggle de tema claro), inspirado
  en Lumelle pero reimplementado como sistema propio. Modo cocina usa un
  tema claro simple aparte (blanco/negro, legible de lejos).

## Pipeline de trabajo (no te lo saltees ni le preguntes al usuario si ya lo sabe)

Cada feature nueva se construye así, en este orden:

1. `superpowers:brainstorming` → design doc en `docs/superpowers/specs/`
2. **Aprobación explícita del doc por el usuario** (gate real, no se avanza sin ella)
3. `superpowers:writing-plans` → plan en `docs/superpowers/plans/`
4. `superpowers:subagent-driven-development`, ejecutado en un **worktree
   aislado** (nunca en `main` directamente)
5. `superpowers:finishing-a-development-branch` → push + PR contra `main`
   (el repo mergea con merge commit normal, no squash — ver `git log --merges`)
6. Preguntar qué sigue

El design doc y el plan se commitean a `main` (vía su propia rama/PR corta,
igual que el código — ver PR #19 como ejemplo de "solo docs"). La
**implementación** del plan va en un worktree aparte y se integra recién al
final, cuando el usuario elige cómo (merge local / PR / dejar como está).

Durante la ejecución de un plan con subagentes: **sin check-ins entre
tareas**. Se ejecuta todo seguido hasta terminar o hasta un blocker real
(acción irreversible, algo security-sensitive, un efecto fuera del worktree
tipo push/merge, o un plan roto sin camino claro). Rulings, no stalls:
ambigüedades se deciden y se documentan en el ledger de SDD, no se preguntan.

## Estado actual — Backend (completo)

Spec padre: MVP + Fase 2, ambas **cerradas**. Módulos (`backend/src/modules/`):

`auth`, `catalog`, `delivery`, `finance`, `inventory`, `notifications`,
`orders`, `payments`, `pricing`, `promotions`, `realtime`, `store`.

Todo lo de Fase 2 que en una memoria vieja figuraba "en curso" **ya está
mergeado**: rol repartidor, stock por receta (`inventory`), reportes
financieros (`finance`), y marketing completo (`promotions`: cupones,
fidelización por sellos, promociones por horario — ver
`entities/coupon.entity.ts`, `loyalty-stamp-event.entity.ts`,
`promotion.entity.ts`). El catálogo tiene, además de producto/tamaño/receta
(lo más reciente), entidades ya existentes para `crust` (masa), `combo` y
`modifier-group` — **no verificado si tienen todas las operaciones de admin
que necesitan o si alguna quedó a medio terminar**; revisar antes de asumir.

## Estado actual — Dashboard (parcial, se construye screen por screen)

Rutas existentes hoy (`dashboard/app/`):

- `login/` — Google OAuth → JWT propio.
- `cocina/` — modo cocina a pantalla completa (kanban, arrastre de tarjetas,
  tema claro simple). Terminado.
- `(shell)/pedidos/` — historial/gestión de pedidos para `admin`/`staff`
  dentro del shell con sidebar. Terminado.
- `(shell)/productos/` — grilla de productos, editor con tamaños/precios,
  foto, y **receta por ingrediente con visibilidad al cliente** (lo que se
  acaba de mergear en el PR #20). Terminado.

Lo que el propio spec del dashboard (`docs/superpowers/specs/2026-12-14-dashboard-design.md`)
listó como objetivo y **todavía no tiene pantalla**:

- **Configuración del local**: horarios (`business-hours`), pausa de pedidos,
  zonas de entrega con polígono y costo de envío (`delivery-zone`), emails de
  personal habilitado (`staff_allowed_emails`).
- **Plata**: reportes por período, gastos, comisión de pasarela, costo de
  ingredientes (el backend `finance` ya tiene todo esto; no hay UI).
- **Stock**: existencias por ingrediente, carga de movimientos (compra,
  merma, ajuste), alertas de mínimo (`inventory.stock-movement`; backend
  listo, sin UI — aunque hay una nota de que "aplicar el mismo sistema
  moderno y blanco a la pantalla de stock" ya se había conversado en algún
  momento, confirmar si sigue siendo lo que el usuario quiere).
- **Marketing**: promociones por horario, cupones, combos, premios de
  fidelización (backend `promotions` listo, sin UI).
- Catálogo: confirmar si masas (`crust`), grupos de modificadores y combos
  necesitan su propia pantalla de admin o si alcanza con lo que ya existe.

## Qué falta — lo más grande de todo

**La app móvil del cliente (React Native + Expo) no existe en este repo.**
Es el objetivo central del spec padre: sin ella, todo el backend y el
dashboard son solo herramientas internas, no hay canal de venta. No hay
carpeta `mobile/` ni nada equivalente. Cuando se decida arrancarla, es
spec aparte (ver "No-objetivos" del spec del dashboard: "App móvil del
cliente. Proyecto aparte.") y probablemente el trabajo más grande que se
haya hecho en el repo hasta ahora — conviene brainstorming dedicado antes de
plan, no asumir que es "una pantalla más".

## Siguiente plan — opciones, no una decisión tomada

Nada de esto está decidido; son las piezas pendientes identificadas al cierre
de la receta de ingredientes, para que el usuario elija con cuál seguir:

1. Completar el dashboard: alguna de las pantallas listadas arriba (stock,
   finanzas, marketing/promociones, configuración del local).
2. Arrancar la app móvil del cliente — el trabajo más grande pendiente.
3. Algo que el usuario traiga nuevo y no esté en esta lista.

La sesión que retome esto **no debe asumir cuál de estas es la prioridad**:
preguntarle al usuario, con `superpowers:brainstorming`, igual que siempre.

## Dónde está todo

- Specs: `docs/superpowers/specs/` (uno por feature, orden cronológico en el
  nombre del archivo).
- Plans: `docs/superpowers/plans/` (uno por feature, mismo nombre que su spec).
- Memoria persistente de Claude sobre este proyecto (fuera del repo, en la
  máquina del usuario): memorias `contexto-proyecto-pizzeria` y
  `pipeline-desarrollo-backend` — un chat nuevo en otra sesión/dispositivo no
  las tiene; este documento existe para cubrir ese caso.
- Historial de PRs mergeados: `git log main --merges` — cada uno es una
  feature completa, de principio a fin.
- Worktrees de ejecución: por convención en
  `.claude/worktrees/<nombre-descriptivo>/` (p. ej. este mismo doc se escribió
  desde `dashboard-vidrio-arrastre`, reusado entre varias features de
  dashboard). Se crean con `superpowers:using-git-worktrees` al arrancar un
  plan nuevo si no hay uno ya aislado disponible.
