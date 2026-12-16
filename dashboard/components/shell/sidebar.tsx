'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SURFACE_CHROME } from '../../lib/ui/surface';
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
}

export function Sidebar({ role, pathname }: SidebarProps) {
  const detectedPathname = usePathname();
  const activePathname = pathname ?? detectedPathname;

  const sections = NAV_SECTIONS.map((section) => ({
    label: section.label,
    items: section.items.filter((item) => item.roles.includes(role)),
  })).filter((section) => section.items.length > 0);

  return (
    <nav
      aria-label="Navegación principal"
      className={`flex h-full w-[var(--layout-sidebar-width)] flex-shrink-0 flex-col gap-6 rounded-[var(--radius-xl)] px-4 py-6 ${SURFACE_CHROME}`}
    >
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
                        ? 'block rounded-[var(--radius-md)] bg-[color:var(--color-accent-soft)] px-3 py-2 text-[length:var(--font-size-base)] font-medium text-[color:var(--color-accent-text)]'
                        : 'block rounded-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-base)] text-[color:var(--color-text-secondary)] transition-colors duration-200 ease-[var(--easing-standard)] hover:bg-[color:var(--color-card-overlay-soft)] hover:text-[color:var(--color-text-primary)]'
                    }
                  >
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
