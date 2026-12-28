import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => {
  localStorage.clear();
});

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

  describe('colapsar', () => {
    it('el botón de colapsar dice qué va a hacer y refleja el estado', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      // Expandido de entrada: el botón ofrece colapsar, y aria-expanded
      // refleja que el sidebar está expandido.
      const button = screen.getByRole('button', { name: /colapsar/i });
      expect(button).toHaveAttribute('aria-expanded', 'true');

      act(() => {
        button.click();
      });

      // Ya colapsado: el MISMO control ahora ofrece expandir, y
      // aria-expanded pasa a reflejar que el sidebar está colapsado.
      const toggledButton = screen.getByRole('button', { name: /expandir/i });
      expect(toggledButton).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: /colapsar/i })).not.toBeInTheDocument();
    });

    it('colapsado sigue mostrando los íconos y oculta las etiquetas de texto', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      act(() => {
        screen.getByRole('button', { name: /colapsar/i }).click();
      });

      // Los íconos de cada item siguen en el DOM y visibles.
      const pedidosLink = screen.getByRole('link', { name: 'Pedidos' });
      expect(pedidosLink.querySelector('svg')).toBeInTheDocument();

      // El texto del item, la etiqueta de la sección y el nombre/rol del
      // usuario quedan ocultos visualmente (sr-only), no removidos del DOM.
      const itemLabelText = screen.getByText('Pedidos', { selector: 'span' });
      expect(itemLabelText).toHaveClass('sr-only');

      const sectionLabelText = screen.getByText('Operación');
      expect(sectionLabelText).toHaveClass('sr-only');

      expect(screen.getByText('Ana Gómez')).toHaveClass('sr-only');
      expect(screen.getByText('admin')).toHaveClass('sr-only');

      // El ancho pasa a usar el token angosto.
      const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
      expect(nav.className).toContain('var(--layout-sidebar-width-collapsed)');
    });

    it('colapsado, cada item conserva su nombre accesible', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      act(() => {
        screen.getByRole('button', { name: /colapsar/i }).click();
      });

      // El nombre accesible del link no desaparece con el texto visible —
      // sigue siendo ubicable por el mismo `name` que en modo expandido.
      for (const label of ['Pedidos', 'Productos', 'Stock', 'Finanzas', 'Marketing', 'Configuración']) {
        expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
      }
    });

    // M1: avatar, botón de colapsar e íconos de menú colapsados dependen
    // únicamente del `px-1` del `<nav>` como inset horizontal (segunda
    // vuelta — la primera, con `px-4`, no dejaba margen real para que
    // `mx-auto` centrara el círculo contra un contenedor más angosto que
    // él) — ninguno de los tres suma su propio padding encima (jsdom no
    // mide layout real, así que esto sólo cubre la regresión de clases; la
    // alineación real se midió a mano con `getBoundingClientRect()` en un
    // navegador, ver el reporte de esta tarea).
    it('colapsado, el botón de colapsar usa el mismo tratamiento de círculo que los íconos de menú', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      act(() => {
        screen.getByRole('button', { name: /colapsar/i }).click();
      });

      const toggleButton = screen.getByRole('button', { name: /expandir/i });
      expect(toggleButton.className).toMatch(/w-fit mx-auto rounded-full/);
      expect(toggleButton.className).not.toMatch(/px-3/);

      const pedidosLink = screen.getByRole('link', { name: 'Pedidos' });
      expect(pedidosLink.className).toMatch(/w-fit mx-auto rounded-full/);

      const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
      expect(nav.className).toMatch(/px-1/);
      expect(nav.className).not.toMatch(/px-4/);
    });

    it('expandido, el `<nav>` conserva el padding horizontal ancho', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
      expect(nav.className).toMatch(/px-4/);
      expect(nav.className).not.toMatch(/px-1\b/);
    });

    it('colapsado, la cabecera de usuario deja de sumar su propio padding horizontal y se centra', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      const header = screen.getByText('Ana Gómez').closest('div')?.parentElement;
      expect(header?.className).toContain('px-3');
      expect(header?.className).not.toMatch(/justify-center/);

      act(() => {
        screen.getByRole('button', { name: /colapsar/i }).click();
      });

      expect(header?.className).not.toMatch(/px-3/);
      expect(header?.className).toMatch(/justify-center/);
    });

    it('colapsado, el wrapper de nombre/rol sale del flujo del flex (sr-only él mismo)', () => {
      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);

      const nameWrapper = screen.getByText('Ana Gómez').closest('div');
      expect(nameWrapper?.className).not.toMatch(/sr-only/);

      act(() => {
        screen.getByRole('button', { name: /colapsar/i }).click();
      });

      expect(nameWrapper?.className).toMatch(/sr-only/);
    });

    it('recuerda el estado colapsado si se vuelve a montar (p. ej. tras recargar la página)', () => {
      const { unmount } = render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);
      act(() => {
        screen.getByRole('button', { name: /colapsar/i }).click();
      });
      unmount();

      render(<Sidebar role="admin" pathname="/pedidos" user={TEST_USER} />);
      expect(screen.getByRole('button', { name: /expandir/i })).toBeInTheDocument();
    });
  });
});
