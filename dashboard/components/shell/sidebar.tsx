'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { SessionUser } from '../../lib/auth/session';
import { SURFACE_GLASS_CHROME } from '../../lib/ui/surface';
import { NavIcon } from './nav-icon';
import { NAV_SECTIONS, type NavRole } from './nav-items';

interface SidebarProps {
  /** Rol del usuario logueado; filtra qué secciones/items se muestran. */
  role: NavRole;
  /**
   * Ruta actual, para marcar el item activo. Si no se pasa, se usa
   * `usePathname()` — pensado para cuando el layout real (tarea 8) monta
   * `Sidebar` dentro del App Router y no necesita pasarla a mano. En los
   * tests se pasa explícita porque no hay `AppRouterContext` montado.
   */
  pathname?: string;
  /**
   * Usuario de la sesión activa, para la cabecera (nombre + rol). Requerido
   * a propósito, aunque hoy el único caller real (`layout.tsx`) siempre lo
   * tiene disponible (`ShellChrome` solo se monta con sesión válida vía
   * `useGateSession()`): que el tipo lo exija es lo que evita que un futuro
   * caller (una story, un layout alternativo, un refactor de `ShellChrome`)
   * monte el sidebar sin bloque de identidad sin que TypeScript se queje.
   */
  user: SessionUser;
}

export function Sidebar({ role, pathname, user }: SidebarProps) {
  const detectedPathname = usePathname();
  const activePathname = pathname ?? detectedPathname;

  const sections = NAV_SECTIONS.map((section) => ({
    label: section.label,
    items: section.items.filter((item) => item.roles.includes(role)),
  })).filter((section) => section.items.length > 0);

  return (
    <nav
      aria-label="Navegación principal"
      className={`flex h-full w-[var(--layout-sidebar-width)] flex-shrink-0 flex-col gap-6 rounded-[var(--radius-xl)] px-4 py-6 ${SURFACE_GLASS_CHROME}`}
    >
      <div className="flex items-center gap-3 px-3">
        <span
          aria-hidden="true"
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-[color:var(--color-accent-soft)] text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-accent-text)]"
        >
          {user.name.charAt(0).toUpperCase() || '?'}
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]">
            {user.name}
          </span>
          <span className="truncate text-[length:var(--font-size-xs)] text-[color:var(--color-text-muted)]">
            {user.role}
          </span>
        </div>
      </div>

      {sections.map((section) => (
        <div key={section.label} className="flex flex-col gap-1.5">
          <span className="px-3 text-[length:var(--font-size-2xs)] font-semibold uppercase tracking-[0.08em] text-[color:var(--color-text-muted)]">
            {section.label}
          </span>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const isActive = activePathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={
                      isActive
                        ? 'flex items-center gap-2.5 rounded-[var(--radius-md)] border border-[color:var(--color-accent)] bg-[color:var(--color-accent-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-semibold text-[color:var(--color-accent-text)]'
                        : 'flex items-center gap-2.5 rounded-[var(--radius-md)] border border-transparent px-3 py-2 text-[length:var(--font-size-base)] text-[color:var(--color-text-secondary)] transition-colors duration-200 ease-[var(--easing-standard)] hover:bg-[color:var(--color-card-overlay-soft)] hover:text-[color:var(--color-text-primary)]'
                    }
                  >
                    <NavIcon name={item.icon} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
