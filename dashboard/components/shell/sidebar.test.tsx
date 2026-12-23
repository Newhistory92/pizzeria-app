import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../../lib/auth/session';
import { NAV_SECTIONS } from './nav-items';
import { Sidebar } from './sidebar';

/**
 * `Sidebar` usa `usePathname()` de `next/navigation` como respaldo cuando no
 * se le pasa `pathname` por prop (ver sidebar.tsx) — ese hook exige un
 * `AppRouterContext` montado, que no existe en un `render()` de React
 * Testing Library sin el framework completo. Mismo patrón que
 * `app/login/login.test.tsx` para `useRouter()`.
 */
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

/** `user` es requerida en `Sidebar` (ver sidebar.tsx) — fixture compartida para los tests que no la ejercitan directamente. */
const TEST_USER: SessionUser = { id: 'u1', email: 'ana@pizzeria.test', name: 'Ana Gómez', role: 'admin' };

describe('Sidebar', () => {
  it('el dueño ve todas las secciones', () => {
    render(<Sidebar role="admin" user={TEST_USER} />);
    for (const label of ['Pedidos', 'Productos', 'Stock', 'Finanzas', 'Marketing', 'Configuración']) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
    }
  });

  it('cocina solo ve Pedidos', () => {
    render(<Sidebar role="staff" user={TEST_USER} />);
    expect(screen.getByRole('link', { name: 'Pedidos' })).toBeInTheDocument();
    for (const label of ['Finanzas', 'Marketing', 'Stock', 'Configuración']) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument();
    }
  });

  it('marca la sección actual', () => {
    render(<Sidebar role="admin" pathname="/productos" user={TEST_USER} />);
    expect(screen.getByRole('link', { name: 'Productos' })).toHaveAttribute('aria-current', 'page');
  });

  it('el sidebar flota: superficie de vidrio, radio xl y sin borde pegado al margen', () => {
    render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    expect(nav.className).toContain('var(--surface-glass-chrome)');
    expect(nav.className).toContain('backdrop-blur-[var(--blur-chrome)]');
    expect(nav.className).toContain('rounded-[var(--radius-xl)]');
    expect(nav.className).not.toMatch(/border-r/);
  });

  it('cada item del menú muestra su ícono, marcado como decorativo', () => {
    render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

    const pedidosLink = screen.getByRole('link', { name: 'Pedidos' });
    const icon = pedidosLink.querySelector('svg');
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it.each(NAV_SECTIONS.flatMap((section) => section.items))(
    'el item "$label" renderiza su ícono decorativo ($icon)',
    ({ label }) => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      const link = screen.getByRole('link', { name: label });
      const icon = link.querySelector('svg');
      expect(icon).toBeInTheDocument();
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    },
  );

  it('el item activo se distingue por algo más que color', () => {
    render(<Sidebar role="admin" pathname="/productos" user={TEST_USER} />);

    const activeLink = screen.getByRole('link', { name: 'Productos' });
    const inactiveLink = screen.getByRole('link', { name: 'Pedidos' });

    expect(activeLink).toHaveAttribute('aria-current', 'page');
    expect(inactiveLink).not.toHaveAttribute('aria-current');
    // Marca no-cromática: el activo pesa distinto (negrita), no solo cambia de color.
    expect(activeLink.className).toMatch(/font-semibold/);
    expect(inactiveLink.className).not.toMatch(/font-semibold/);
  });

  it('muestra el nombre y el rol del usuario en la cabecera del sidebar', () => {
    render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

    expect(screen.getByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('admin')).toBeInTheDocument();
  });
});
