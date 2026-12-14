import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionGate } from './session-gate';
import { clearSession, saveSession } from '../../lib/auth/session';
import type { Session } from '../../lib/auth/session';
import { reportApiAuthError } from '../../lib/api/client';
import { ForbiddenError } from '../../lib/api/errors';

/**
 * `SessionGate` usa `useRouter()` de `next/navigation` para mandar a
 * `/login` cuando no hay sesión — mismo límite que `login.test.tsx` y
 * `sidebar.test.tsx`: ese hook exige un `AppRouterContext` montado, que no
 * existe en un `render()` de React Testing Library sin el framework
 * completo. `redirectSpy` reemplaza a `push`.
 */
const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

/** Fábrica de sesiones para los tests: una sesión de admin activa salvo overrides. */
function aSession(overrides: Partial<Omit<Session, 'user'>> & { user?: Partial<Session['user']> } = {}): Session {
  const { user, ...rest } = overrides;
  return {
    accessToken: 'jwt',
    expiresAt: Date.now() + 60 * 60_000,
    ...rest,
    user: {
      id: 'u1',
      email: 'ana@pizzeria.com',
      name: 'Ana',
      role: 'admin',
      ...user,
    },
  };
}

function minutes(n: number): number {
  return Date.now() + n * 60_000;
}

function hours(n: number): number {
  return Date.now() + n * 60 * 60_000;
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
});

afterEach(() => {
  clearSession();
});

describe('SessionGate', () => {
  it('sin sesión manda al login', () => {
    render(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );
    expect(screen.queryByText('tablero')).not.toBeInTheDocument();
    expect(redirectSpy).toHaveBeenCalledWith('/login');
  });

  // Review Focus 2
  it('con el token vencido bloquea la pantalla, no muestra datos viejos', () => {
    saveSession(aSession({ expiresAt: minutes(-1) }));
    render(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );
    expect(screen.queryByText('tablero')).not.toBeInTheDocument();
    expect(screen.getByText(/sesión vencida/i)).toBeInTheDocument();
  });

  it('avisa antes de vencer sin tapar el tablero', () => {
    saveSession(aSession({ expiresAt: minutes(20) }));
    render(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );
    expect(screen.getByText('tablero')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/vence/i);
  });

  // Review Focus 1
  it('un 403 del backend echa al usuario aunque su token no haya vencido', async () => {
    saveSession(aSession({ expiresAt: hours(5) }));
    render(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );
    act(() => {
      reportApiAuthError(new ForbiddenError());
    });
    expect(await screen.findByText(/ya no tenés acceso/i)).toBeInTheDocument();
    expect(screen.queryByText('tablero')).not.toBeInTheDocument();
  });

  it('staff en una ruta de admin ve un cartel, no una pantalla en blanco', () => {
    saveSession(aSession({ user: { role: 'staff' } }));
    render(
      <SessionGate requiredRoles={['admin']}>
        <div>finanzas</div>
      </SessionGate>,
    );
    expect(screen.queryByText('finanzas')).not.toBeInTheDocument();
    expect(screen.getByText(/no tenés permiso/i)).toBeInTheDocument();
  });

  /**
   * Cobertura extra del Review Focus 2: el mecanismo que importa no es "el
   * token ya estaba vencido al montar" (eso ya lo cubre el test de arriba)
   * sino "se venció MIENTRAS la pestaña estaba en segundo plano, sin que
   * ningún timer dormido corriera, y el bloqueo tiene que aparecer apenas
   * la pestaña vuelve a primer plano". Por eso acá se monta con una sesión
   * todavía activa, se sobreescribe el storage como si el reloj hubiera
   * avanzado de fondo, y recién después se dispara `visibilitychange`.
   */
  it('al volver de segundo plano con el token ya vencido mientras tanto, bloquea de inmediato', () => {
    saveSession(aSession({ expiresAt: minutes(5) }));
    render(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );
    expect(screen.getByText('tablero')).toBeInTheDocument();

    saveSession(aSession({ expiresAt: minutes(-1) }));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(screen.queryByText('tablero')).not.toBeInTheDocument();
    expect(screen.getByText(/sesión vencida/i)).toBeInTheDocument();
  });
});
