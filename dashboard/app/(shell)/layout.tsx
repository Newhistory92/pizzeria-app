'use client';

import type { ReactNode } from 'react';
import { SessionGate, useGateSession } from '../../components/session/session-gate';
import { Sidebar } from '../../components/shell/sidebar';
import { Topbar } from '../../components/shell/topbar';
import type { NavRole } from '../../components/shell/nav-items';

/**
 * Layout de todo el panel autenticado (`/pedidos`, `/productos`, etc. —
 * todo lo que cuelga de este grupo de rutas). `SessionGate` decide si algo
 * se monta: sin sesión redirige a `/login`, con sesión vencida o un 403
 * bloquea la pantalla entera, y en cualquiera de esos casos `ShellChrome`
 * ni se monta — no hay sidebar ni topbar mostrando datos de una sesión que
 * ya no es válida.
 *
 * Permisos por sección (p. ej. Finanzas solo para `admin`) son
 * responsabilidad de cada página, envolviendo su contenido en
 * `<SessionGate requiredRoles={[...]}>` — este layout solo exige "hay una
 * sesión válida", no un rol específico, porque rutas como `/pedidos` las
 * usan tanto `admin` como `staff`.
 */
export default function ShellLayout({ children }: { children: ReactNode }) {
  return (
    <SessionGate>
      <ShellChrome>{children}</ShellChrome>
    </SessionGate>
  );
}

/**
 * Solo se monta cuando `SessionGate` ya confirmó una sesión válida.
 * Revisión final (Important, finding 3): en vez de volver a leer
 * `loadSession()` por su cuenta (una segunda lectura de `localStorage`,
 * independiente de la que ya hizo el gate, y un segundo punto donde podía
 * aparecer un desajuste de hidratación), consume la sesión ya validada vía
 * `useGateSession()` — el contexto que `SessionGate` expone cuando su
 * estado es `ok`. El login (Task 5) ya restringe el acceso al panel a
 * `admin`/`staff`, que es el universo de `NavRole`.
 */
function ShellChrome({ children }: { children: ReactNode }) {
  const session = useGateSession();
  if (!session) {
    return null;
  }

  return (
    <div className="isolate flex h-screen gap-[var(--layout-shell-inset)] p-[var(--layout-shell-inset)]">
      <ShellBackdrop />
      <Sidebar role={session.user.role as NavRole} user={session.user} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Topbar user={session.user} token={session.accessToken} />
        <main className="flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}

/**
 * Capa de fondo propia del shell (Task 3): mismo rol visual que
 * `background-image` de `<body>` y `body::before` en `app/globals.css`
 * (`--gradient-ambient`/`--glow-ambient`, ya retintados por la Task 2) más
 * la nueva `--texture-grain`, pero como nodo real del DOM — ninguno de los
 * dos mecanismos de `<body>` lo es, así que ningún test de React Testing
 * Library podía consultarlos. No reemplaza ese fondo (sigue sirviendo tal
 * cual para `/login` y cualquier pantalla fuera de este layout).
 *
 * Fix de revisión (dos rondas) — por qué el wrapper de `ShellChrome` lleva
 * `isolate` y por qué `ShellBackdrop` SÍ usa z-index negativo (al revés de
 * lo que parecía indicar la primera ronda):
 *
 * - Un elemento NO posicionado (sin `position`) nunca entra en la
 *   comparación de z-index, tenga o no un z-index puesto en algún
 *   descendiente: su subárbol pinta siempre en el "paso 3" (contenido en
 *   flujo no posicionado) del contexto de apilamiento más cercano que lo
 *   contenga, en el orden del árbol — un z-index negativo en un hijo no
 *   cambia dónde pinta ESE elemento, solo compite localmente contra otros
 *   contextos de apilamiento dentro de ese mismo padre.
 * - `body::before` es `position: fixed` + `z-index: -1` ⇒ crea su propio
 *   contexto de apilamiento, que en su padre (el contexto raíz) cae en el
 *   "paso 2" (contextos hijos con z-index negativo) — pinta ANTES (más
 *   atrás) que el "paso 3".
 * - Sin `isolate`, el div raíz de `ShellChrome` no crea contexto propio (no
 *   tiene `position`), así que sus hijos burbujean directo al contexto
 *   raíz: `ShellBackdrop`, al ser `fixed` + z-index explícito (CUALQUIER
 *   valor, incluido `0`), SIEMPRE crea su propio contexto de apilamiento —
 *   y ese contexto compite ahí mismo contra `body::before`. Con z-index
 *   negativo (`-z-10`) pintaba en el "paso 2" pero DETRÁS de `-1` (más
 *   negativo pinta más atrás) → `body::before` (sin grano) tapaba el grano.
 *   Con `z-0` (ronda 1) pasaba al "paso 6" (contextos con stack level 0),
 *   que pinta DESPUÉS del "paso 3" — y todo el contenido en flujo de
 *   `main`/Sidebar/Topbar (no posicionado, sin z-index) vive en ESE paso 3
 *   del contexto raíz. Resultado: `ShellBackdrop` quedaba ENCIMA de todo el
 *   contenido de la página, peor que el bug original.
 * - La solución (ronda 2) es aislar el contexto, no perseguir un z-index
 *   que esté entre `-1` y `0` (no existe ninguno con z-index entero, y el
 *   problema no es solo de magnitud: `z-0` cambia de PASO, no solo de
 *   orden). `isolate` (`isolation: isolate`) en el div raíz de
 *   `ShellChrome` lo convierte en contexto de apilamiento propio SIN
 *   `position` — por eso sigue pintando en el "paso 3" de SU padre (el
 *   contexto raíz), exactamente donde pintaba antes, es decir DESPUÉS de
 *   `body::before` (paso 2) sin importar qué z-index tenga algo adentro.
 *   Adentro de este nuevo contexto aislado, `ShellBackdrop` vuelve a tener
 *   un z-index negativo (`-z-10`): ahí compite solo contra sus hermanos
 *   LOCALES (`Sidebar`, el wrapper de Topbar+main), que al no tener
 *   `position` caen en el "paso 3" de ESE contexto — y paso 2 (negativo)
 *   siempre pinta antes que paso 3. Entonces: `ShellBackdrop` pinta delante
 *   de `body::before` (porque todo el contexto aislado pinta después de
 *   `body::before`, como unidad) Y detrás de Sidebar/Topbar/main (porque
 *   dentro del contexto aislado, negativo sigue siendo "más atrás que lo no
 *   posicionado"). La magnitud exacta del negativo ya no importa: solo hay
 *   un contexto negativo local, así que cualquier valor negativo cumple.
 *
 * Gradiente y resplandor van en una capa; el grano en otra, con
 * `mix-blend-mode: overlay` y opacity baja (como pide el comentario de
 * `--texture-grain` en `styles/tokens.css`) — es lo que le da al
 * `backdrop-blur` de los paneles de vidrio algo irregular que desenfocar en
 * vez de un tinte plano.
 */
function ShellBackdrop() {
  return (
    <div aria-hidden="true" data-testid="shell-backdrop" className="fixed inset-0 -z-10 pointer-events-none">
      <div
        className="absolute inset-0"
        style={{ backgroundImage: 'var(--glow-ambient), var(--gradient-ambient)' }}
      />
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: 'var(--texture-grain)',
          backgroundRepeat: 'repeat',
          mixBlendMode: 'overlay',
          opacity: 0.5,
        }}
      />
    </div>
  );
}
