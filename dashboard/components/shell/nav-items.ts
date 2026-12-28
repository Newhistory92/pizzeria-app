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

/** Nombre de ícono por item — ver `dashboard/components/shell/nav-icon.tsx`. */
export type NavIconName = 'pedidos' | 'productos' | 'stock' | 'finanzas' | 'marketing' | 'configuracion';

export interface NavItem {
  href: string;
  label: string;
  roles: NavRole[];
  icon: NavIconName;
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    label: 'Operación',
    items: [
      { href: '/pedidos', label: 'Pedidos', roles: ['admin', 'staff'], icon: 'pedidos' },
      { href: '/productos', label: 'Productos', roles: ['admin', 'staff'], icon: 'productos' },
      { href: '/stock', label: 'Stock', roles: ['admin'], icon: 'stock' },
    ],
  },
  {
    label: 'Negocio',
    items: [
      { href: '/finanzas', label: 'Finanzas', roles: ['admin'], icon: 'finanzas' },
      { href: '/marketing', label: 'Marketing', roles: ['admin'], icon: 'marketing' },
    ],
  },
  {
    label: 'Sistema',
    items: [{ href: '/configuracion', label: 'Configuración', roles: ['admin'], icon: 'configuracion' }],
  },
];
