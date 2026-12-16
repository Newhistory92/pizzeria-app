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
    expect(nav.className).toContain('var(--surface-chrome)');
    expect(nav.className).toContain('backdrop-blur-[var(--blur-chrome)]');
    expect(nav.className).toContain('rounded-[var(--radius-xl)]');
    expect(nav.className).not.toMatch(/border-r/);
  });
});
