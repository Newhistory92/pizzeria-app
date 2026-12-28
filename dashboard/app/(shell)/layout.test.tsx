import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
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

/**
 * Tarea 6: `Topbar` (dentro de `ShellChrome`) ahora corre su propia
 * `useQuery` de `['store-status']` — este test, a diferencia de la app real
 * (que envuelve todo en `QueryProvider` desde `app/layout.tsx`), monta
 * `ShellLayout` solo, así que necesita su propio `QueryClientProvider`. El
 * mock de `/store/status` evita que la consulta real dispare el
 * `onUnhandledFrame: 'error'` de MSW — a este test no le importa el estado
 * del local, solo que la capa de fondo se monte bien.
 */
function renderShellLayout(children: ReactNode) {
  server.use(http.get('*/store/status', () => HttpResponse.json({ open: true, acceptingOrders: true, minOrderAmountCents: 0 })));
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ShellLayout>{children}</ShellLayout>
    </QueryClientProvider>,
  );
}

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
    renderShellLayout(<div>contenido</div>);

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
    renderShellLayout(<div>contenido</div>);

    const backdrop = screen.getByTestId('shell-backdrop');
    expect(backdrop.className).toContain('pointer-events-none');
  });
});
