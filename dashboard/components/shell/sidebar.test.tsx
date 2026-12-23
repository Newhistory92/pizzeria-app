import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

describe('Sidebar', () => {
  it('el dueño ve todas las secciones', () => {
    render(<Sidebar role="admin" />);
    for (const label of ['Pedidos', 'Productos', 'Stock', 'Finanzas', 'Marketing', 'Configuración']) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
    }
  });

  it('cocina solo ve Pedidos', () => {
    render(<Sidebar role="staff" />);
    expect(screen.getByRole('link', { name: 'Pedidos' })).toBeInTheDocument();
    for (const label of ['Finanzas', 'Marketing', 'Stock', 'Configuración']) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument();
    }
  });

  it('marca la sección actual', () => {
    render(<Sidebar role="admin" pathname="/productos" />);
    expect(screen.getByRole('link', { name: 'Productos' })).toHaveAttribute('aria-current', 'page');
  });

  it('el sidebar flota: superficie de vidrio, radio xl y sin borde pegado al margen', () => {
    render(<Sidebar role="admin" pathname="/pedidos" />);

    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    expect(nav.className).toContain('var(--surface-glass-chrome)');
    expect(nav.className).toContain('backdrop-blur-[var(--blur-chrome)]');
    expect(nav.className).toContain('rounded-[var(--radius-xl)]');
    expect(nav.className).not.toMatch(/border-r/);
  });

  it('cada item del menú muestra su ícono, marcado como decorativo', () => {
    render(<Sidebar role="admin" pathname="/pedidos" />);

    const pedidosLink = screen.getByRole('link', { name: 'Pedidos' });
    const icon = pedidosLink.querySelector('svg');
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('el item activo se distingue por algo más que color', () => {
    render(<Sidebar role="admin" pathname="/productos" />);

    const activeLink = screen.getByRole('link', { name: 'Productos' });
    const inactiveLink = screen.getByRole('link', { name: 'Pedidos' });

    expect(activeLink).toHaveAttribute('aria-current', 'page');
    expect(inactiveLink).not.toHaveAttribute('aria-current');
    // Marca no-cromática: el activo pesa distinto (negrita), no solo cambia de color.
    expect(activeLink.className).toMatch(/font-semibold/);
    expect(inactiveLink.className).not.toMatch(/font-semibold/);
  });

  it('muestra el nombre y el rol del usuario en la cabecera del sidebar', () => {
    render(
      <Sidebar
        role="admin"
        pathname="/pedidos"
        user={{ id: 'u1', email: 'ana@pizzeria.test', name: 'Ana Gómez', role: 'admin' }}
      />,
    );

    expect(screen.getByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('admin')).toBeInTheDocument();
  });
});
