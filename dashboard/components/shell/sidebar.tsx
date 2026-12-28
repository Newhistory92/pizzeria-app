'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { SessionUser } from '../../lib/auth/session';
import { SURFACE_GLASS_CHROME } from '../../lib/ui/surface';
import { useSidebarCollapsed } from '../../lib/ui/use-sidebar-collapsed';
import { NavIcon } from './nav-icon';
import { NAV_SECTIONS, type NavRole } from './nav-items';

/**
 * Clase para texto que, en modo colapsado, se oculta visualmente pero sigue
 * en el árbol de accesibilidad — el nombre accesible de cada link (y el
 * contenido de la cabecera de usuario) no desaparece junto con el texto.
 * `sr-only` es el mismo utility que ya usa `AssignRiderDialog`.
 */
function labelClassName(collapsed: boolean): string {
  return collapsed ? 'sr-only' : '';
}

/**
 * Colapsado, cada ícono se centra en una caja de 36px (`h-9 w-9`) — el mismo
 * tamaño que el círculo de iniciales del usuario — para que los dos queden
 * alineados verticalmente sin importar el ancho real del SVG. Sin esto, un
 * ícono más angosto que el círculo queda corrido a la izquierda respecto a
 * él (ambos arrancan en el mismo borde, pero un SVG angosto centra más a la
 * izquierda que un círculo de 36px).
 */
function IconSlot({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  if (!collapsed) return <>{children}</>;
  return <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center">{children}</span>;
}

/**
 * M1 (medición real con `getBoundingClientRect()`): colapsado, el `<nav>`
 * tiene 72px de ancho y `px-1` (4px por lado, ver `navHorizontalPadding`
 * más abajo) como ÚNICO inset horizontal — nada adentro suma su propio
 * padding encima, para que avatar, botón de colapsar e íconos de menú
 * queden centrados en el mismo eje. Por eso el
 * link/botón en sí deja de estirarse al ancho completo de la columna
 * (`w-fit mx-auto`) y pasa a ser un círculo (`rounded-full p-1.5`, sin
 * `px-3`/`py-2`) ajustado a la caja de 36px de `IconSlot` — antes, sumar
 * `px-3` (o `px-3 py-2`) encima de ese `mx-auto` dejaba el elemento sin
 * margen real para centrarse, corrido contra el borde de la columna.
 */
function collapsibleShapeClassName(collapsed: boolean): string {
  return collapsed ? 'w-fit mx-auto rounded-full p-1.5' : 'rounded-[var(--radius-md)] px-3 py-2';
}

function navLinkClassName(collapsed: boolean, isActive: boolean): string {
  const palette = isActive
    ? 'border border-[color:var(--color-accent)] bg-[color:var(--color-accent-soft)] font-semibold text-[color:var(--color-accent-text)]'
    : 'border border-transparent text-[color:var(--color-text-secondary)] transition-colors duration-200 ease-[var(--easing-standard)] hover:bg-[color:var(--color-card-overlay-soft)] hover:text-[color:var(--color-text-primary)]';
  return `flex items-center gap-2.5 text-[length:var(--font-size-base)] ${collapsibleShapeClassName(collapsed)} ${palette}`;
}

/** Ícono decorativo del botón de colapsar — flecha que apunta hacia donde colapsa/expande. Mismo estilo a mano que `NavIcon` (sin dependencias nuevas). */
function CollapseIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="flex-shrink-0"
    >
      {collapsed ? <path d="M7.5 5l5 5-5 5" /> : <path d="M12.5 5l-5 5 5 5" />}
    </svg>
  );
}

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
  const { collapsed, toggle } = useSidebarCollapsed();

  const sections = NAV_SECTIONS.map((section) => ({
    label: section.label,
    items: section.items.filter((item) => item.roles.includes(role)),
  })).filter((section) => section.items.length > 0);

  const widthClass = collapsed
    ? 'w-[var(--layout-sidebar-width-collapsed)]'
    : 'w-[var(--layout-sidebar-width)]';

  /**
   * M1, segunda vuelta (la primera no alcanzaba): con `px-4` (16px) fijo,
   * el ancho útil colapsado es sólo 72 - 32 = 40px — más angosto que el
   * círculo `w-fit` de `collapsibleShapeClassName` (36px de ícono + 12px de
   * `p-1.5` + 2px de borde ≈ 50px), así que no había margen real donde
   * `mx-auto` pudiera centrar nada: el círculo quedaba pegado al borde
   * izquierdo, igual que antes de este segundo arreglo. Colapsado, bajar el
   * padding horizontal del `<nav>` a `px-1` (4px) deja 64px útiles — con
   * margen de sobra para que `mx-auto` centre el círculo de verdad.
   */
  const navHorizontalPadding = collapsed ? 'px-1' : 'px-4';

  return (
    <nav
      aria-label="Navegación principal"
      className={`flex h-full ${widthClass} flex-shrink-0 flex-col gap-6 overflow-hidden rounded-[var(--radius-xl)] ${navHorizontalPadding} py-6 transition-[width] duration-200 ease-[var(--easing-standard)] ${SURFACE_GLASS_CHROME}`}
    >
      {/*
        M1: sin `px-3` cuando está colapsado — ver el comentario de
        `collapsibleShapeClassName` más arriba. El `px-4`/`px-1` del `<nav>`
        ya acota el ancho útil; sumarle este `px-3` encima dejaba el círculo
        de iniciales corrido del centro real de la columna colapsada.
        `justify-center` colapsado: este div se estira al ancho completo
        del `<nav>` (como cualquier hijo de un flex-col sin ancho propio),
        e `items-center` sólo centra en el eje vertical — sin
        `justify-center`, el avatar (único hijo visible; la etiqueta de
        nombre/rol es `sr-only`, fuera de flujo) quedaba pegado a la
        izquierda de ese ancho completo en vez de centrado en él.
      */}
      <div className={`flex items-center gap-3 ${collapsed ? 'justify-center' : 'px-3'}`}>
        <span
          aria-hidden="true"
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-[color:var(--color-accent-soft)] text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-accent-text)]"
        >
          {user.name.charAt(0).toUpperCase() || '?'}
        </span>
        {/*
          Colapsado, este wrapper pasa a ser `sr-only` ÉL MISMO (no sólo sus
          hijos): aunque sus dos spans ya colapsaban a 0px de ancho visible,
          el wrapper seguía siendo un hijo real del `flex` de arriba, así
          que el `gap-3` se aplicaba igual contra él — el grupo que
          `justify-center` centraba terminaba siendo "avatar + gap + caja
          fantasma de 0px", corrido del centro real por la mitad de ese gap
          extra. `sr-only` lo saca del flujo (position: absolute), nada que
          centrar de más.
        */}
        <div className={collapsed ? 'sr-only' : 'flex min-w-0 flex-col'}>
          <span
            className={`truncate text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)] ${labelClassName(collapsed)}`}
          >
            {user.name}
          </span>
          <span
            className={`truncate text-[length:var(--font-size-xs)] text-[color:var(--color-text-muted)] ${labelClassName(collapsed)}`}
          >
            {user.role}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expandir sidebar' : 'Colapsar sidebar'}
        className={`flex items-center gap-2.5 border border-transparent text-[length:var(--font-size-base)] text-[color:var(--color-text-secondary)] transition-colors duration-200 ease-[var(--easing-standard)] hover:bg-[color:var(--color-card-overlay-soft)] hover:text-[color:var(--color-text-primary)] ${collapsibleShapeClassName(collapsed)}`}
      >
        <IconSlot collapsed={collapsed}>
          <CollapseIcon collapsed={collapsed} />
        </IconSlot>
        <span className={labelClassName(collapsed)}>{collapsed ? 'Expandir' : 'Colapsar'}</span>
      </button>

      {sections.map((section) => (
        <div key={section.label} className="flex flex-col gap-1.5">
          <span
            className={`px-3 text-[length:var(--font-size-2xs)] font-semibold uppercase tracking-[0.08em] text-[color:var(--color-text-muted)] ${labelClassName(collapsed)}`}
          >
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
                    className={navLinkClassName(collapsed, isActive)}
                  >
                    <IconSlot collapsed={collapsed}>
                      <NavIcon name={item.icon} size={collapsed ? 22 : 18} />
                    </IconSlot>
                    <span className={labelClassName(collapsed)}>{item.label}</span>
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
