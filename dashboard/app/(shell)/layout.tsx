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
      <Sidebar role={session.user.role as NavRole} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Topbar user={session.user} />
        <main className="flex-1 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
