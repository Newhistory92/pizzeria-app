import type { ReactElement } from 'react';
import type { NavIconName } from './nav-items';

/**
 * Íconos del sidebar: SVG a mano, sin dependencias nuevas. `currentColor`
 * para heredar el color de texto del link (activo/hover/normal) y
 * `aria-hidden="true"` porque son decorativos — el nombre accesible del link
 * ya lo da el texto (`item.label`), no el ícono.
 */
const ICON_PATHS: Record<NavIconName, ReactElement> = {
  pedidos: (
    <>
      <rect x="4.5" y="3.5" width="11" height="13" rx="1.5" />
      <path d="M7.5 7.5h5M7.5 10.5h5M7.5 13.5h3" />
    </>
  ),
  productos: (
    <>
      <path d="M10 3.5l6.5 3.75v5.5L10 16.5l-6.5-3.75v-5.5z" />
      <path d="M3.5 7.25L10 11l6.5-3.75M10 11v5.5" />
    </>
  ),
  stock: (
    <>
      <rect x="3.5" y="9.5" width="5.5" height="7" rx="1" />
      <rect x="11" y="6" width="5.5" height="10.5" rx="1" />
      <path d="M3.5 12.25h5.5M11 9.5h5.5" />
    </>
  ),
  finanzas: (
    <>
      <path d="M4 16.5V11M9 16.5V7M14 16.5v-9M4 16.5h12" />
    </>
  ),
  marketing: (
    <>
      <path d="M4 8.5v3l10.5 3V5.5z" />
      <path d="M14.5 5.5a4.25 4.25 0 010 9" />
      <path d="M6.25 11.5v2.75a1.25 1.25 0 002.5 0V12" />
    </>
  ),
  configuracion: (
    <>
      <circle cx="10" cy="10" r="2.5" />
      <path d="M10 4v1.5M10 14.5V16M16 10h-1.5M5.5 10H4M14.24 5.76l-1.06 1.06M6.82 13.18l-1.06 1.06M14.24 14.24l-1.06-1.06M6.82 6.82L5.76 5.76" />
    </>
  ),
};

interface NavIconProps {
  name: NavIconName;
  /** Lado del ícono en px. Default 18 (sidebar expandido, al lado de la etiqueta). */
  size?: number;
}

export function NavIcon({ name, size = 18 }: NavIconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
