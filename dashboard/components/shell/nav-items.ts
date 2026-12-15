/**
 * Estructura de navegación del shell, agrupada en secciones.
 *
 * Los roles de cada item son la referencia de permisos de la tabla
 * "Sección/Quién" del plan (docs/superpowers/sdd/.../plan.md, tarea 7): la
 * interfaz oculta lo que no corresponde por UX (evita ofrecer un link que el
 * backend va a rechazar con 403), pero el backend sigue siendo la única
 * autoridad real de permisos.
 */

export type NavRole = 'admin' | 'staff';

export interface NavItem {
  href: string;
  label: string;
  roles: NavRole[];
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    label: 'Operación',
    items: [
      { href: '/pedidos', label: 'Pedidos', roles: ['admin', 'staff'] },
      { href: '/productos', label: 'Productos', roles: ['admin', 'staff'] },
      { href: '/stock', label: 'Stock', roles: ['admin'] },
    ],
  },
  {
    label: 'Negocio',
    items: [
      { href: '/finanzas', label: 'Finanzas', roles: ['admin'] },
      { href: '/marketing', label: 'Marketing', roles: ['admin'] },
    ],
  },
  {
    label: 'Sistema',
    items: [{ href: '/configuracion', label: 'Configuración', roles: ['admin'] }],
  },
];
