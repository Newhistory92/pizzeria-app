import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, saveSession } from '../../lib/auth/session';
import type { Session } from '../../lib/auth/session';
import ShellLayout from './layout';

/**
 * `ShellLayout` monta `SessionGate` (necesita `useRouter()`) y `Sidebar`
 * (respaldo con `usePathname()`) — mismo límite que `sidebar.test.tsx` y
 * `session-gate.test.tsx`: esos hooks de `next/navigation` exigen un
 * `AppRouterContext` que no existe en un `render()` de React Testing
 * Library sin el framework completo.
 */
const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
  usePathname: () => '/pedidos',
}));

function aSession(): Session {
  return {
    accessToken: 'jwt',
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: 'ana@pizzeria.com', name: 'Ana', role: 'admin' },
  };
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
});

afterEach(() => {
  clearSession();
});

describe('ShellLayout — capa de fondo', () => {
  it('monta la capa de fondo detrás del contenido, oculta para lectores de pantalla', () => {
    saveSession(aSession());
    render(
      <ShellLayout>
        <div>contenido</div>
      </ShellLayout>,
    );

    expect(screen.getByText('contenido')).toBeInTheDocument();

    const backdrop = screen.getByTestId('shell-backdrop');
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');
    expect(backdrop.className).toContain('fixed');
    expect(backdrop.className).toContain('inset-0');

    // Tiene que quedar antes que el resto del shell en el DOM — así pinta
    // detrás (mismo orden de apilamiento que `body::before`, pero como nodo
    // real consultable).
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    expect(backdrop.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('la capa de fondo no intercepta clics', () => {
    saveSession(aSession());
    render(
      <ShellLayout>
        <div>contenido</div>
      </ShellLayout>,
    );

    const backdrop = screen.getByTestId('shell-backdrop');
    expect(backdrop.className).toContain('pointer-events-none');
  });
});
