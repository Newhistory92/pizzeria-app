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
 * `isolate` y por qué `ShellBackdrop` SÍ usa z-index negativo:
 *
 * `isolate` (`isolation: isolate`) en el div raíz de `ShellChrome` crea un
 * contexto de apilamiento propio para ese subárbol — SIN necesitar
 * `position`, a diferencia de `body::before` (`fixed` + `z-index: -1`), que
 * crea el suyo por esa otra vía. Esto limita la comparación de z-index de
 * todo lo que esté DENTRO del wrapper a ESE subárbol nada más:
 * `ShellBackdrop`, con `-z-10`, sólo compite contra sus hermanos LOCALES
 * (`Sidebar`, el wrapper de Topbar+main) — y cualquier z-index negativo
 * pinta detrás de contenido sin z-index, así que queda detrás de los dos.
 * Hacia AFUERA, el wrapper aislado entero sigue pintando exactamente donde
 * pintaba antes de la aislación respecto de su propio padre (el contexto
 * raíz) — es decir, después de `body::before`: aislar no cambia DÓNDE pinta
 * el wrapper puertas afuera, sólo qué compite contra qué puertas adentro.
 *
 * (Ronda 1 había probado `z-0` en `ShellBackdrop` sin `isolate`: sin
 * aislar, ese `0` compite directo contra `body::before` en el contexto
 * raíz, y ahí sí importa la regla general de "no posicionado nunca entra en
 * la comparación de z-index" — pero esa regla sólo vale mientras nada cree
 * su propio contexto por otra vía, como `isolation`, `backdrop-filter`,
 * `opacity < 1` o `transform`, que es exactamente lo que hacen
 * `Sidebar`/`Topbar` acá mismo por su propio `backdrop-blur`. `isolate` es
 * la solución robusta: no depende de perseguir un z-index exacto.)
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
