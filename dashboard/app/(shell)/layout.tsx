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
    <div className="flex h-screen gap-[var(--layout-shell-inset)] p-[var(--layout-shell-inset)]">
      <ShellBackdrop />
      <Sidebar role={session.user.role as NavRole} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Topbar user={session.user} />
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
 * cual para `/login` y cualquier pantalla fuera de este layout): esta capa
 * solo se monta dentro de `ShellChrome` y, al ser `fixed inset-0`, queda
 * detrás de todo el contenido del shell (sidebar, topbar, `main` — ninguno
 * fija su propio `z-index`, así que quedan en `auto`, que apila después de
 * cualquier valor explícito, negativo o no, en la misma capa).
 *
 * Fix de revisión: NO usa un z-index negativo (`-z-10`) pese a que
 * `body::before` lo hace (`-1`, ver `app/globals.css`). Ninguna de las
 * capas de este árbol (`app/layout.tsx` → `QueryProvider` → `ShellLayout` →
 * `SessionGate` → el div raíz de `ShellChrome`) crea un nuevo contexto de
 * apilamiento (sin `position`, `transform`, `opacity` ni `filter` en el
 * camino), así que `body::before` y `ShellBackdrop` compiten en el MISMO
 * contexto raíz: con z-index negativo, pinta más atrás el valor más
 * negativo — `-10` quedaría DETRÁS de `-1`, es decir `body::before` (que no
 * tiene grano) encima de esta capa (que sí lo tiene), justo al revés de lo
 * que pide la tarea. `z-0` es menos negativo que `-1`: pinta delante de
 * `body::before` y sigue detrás de todo el contenido en flujo (`auto`).
 *
 * Gradiente y resplandor van en una capa; el grano en otra, con
 * `mix-blend-mode: overlay` y opacity baja (como pide el comentario de
 * `--texture-grain` en `styles/tokens.css`) — es lo que le da al
 * `backdrop-blur` de los paneles de vidrio algo irregular que desenfocar en
 * vez de un tinte plano.
 */
function ShellBackdrop() {
  return (
    <div aria-hidden="true" data-testid="shell-backdrop" className="fixed inset-0 z-0 pointer-events-none">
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
