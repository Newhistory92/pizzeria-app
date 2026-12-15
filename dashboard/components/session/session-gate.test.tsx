import { renderToStaticMarkup } from 'react-dom/server';
import { act, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionGate } from './session-gate';
import { clearSession, saveSession } from '../../lib/auth/session';
import type { Session } from '../../lib/auth/session';
import { reportApiAuthError } from '../../lib/api/client';
import { ForbiddenError } from '../../lib/api/errors';
import { server } from '../../test/msw/server';

/** Mismo intervalo que usa `session-gate.tsx` (`REEVALUATE_INTERVAL_MS`) — no se exporta, así que los tests lo replican para saber cuánto avanzar el reloj falso. */
const REEVALUATE_INTERVAL_MS = 30_000;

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
  // Red de seguridad: si algún test de abajo deja timers falsos activos
  // (por ejemplo por una aserción que falla antes del `finally`), no debe
  // filtrarse a los tests siguientes del archivo.
  vi.useRealTimers();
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

  /**
   * Revisión final (Important, finding 2). Reemplaza al viejo test de
   * "Review Focus 1" que afirmaba lo contrario: antes, CUALQUIER 403 que
   * `apiFetch` reportara por el canal compartido echaba al usuario, sin
   * importar de qué endpoint viniera. Eso es un problema a escala de
   * integración: `RolesGuard` también devuelve 403 para un simple descalce
   * de rol en un endpoint puntual (staff pegándole a algo de admin), y ese
   * caso no es una revocación — forzar un logout global por eso es mucho
   * peor que dejar fallar esa única acción. Ahora el canal compartido
   * (`reportApiAuthError`) ya no decide `forbidden`: sólo lo hace el propio
   * sondeo de `/auth/me` del gate (test de abajo). Esto simula "una
   * pantalla cualquiera hizo un llamado que volvió con 403" y confirma que
   * el gate se queda como estaba.
   */
  it('un 403 reportado por una llamada cualquiera NO fuerza el logout global', async () => {
    saveSession(aSession({ expiresAt: hours(5) }));
    render(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );
    expect(screen.getByText('tablero')).toBeInTheDocument();

    act(() => {
      reportApiAuthError(new ForbiddenError());
    });

    expect(screen.queryByText(/ya no tenés acceso/i)).not.toBeInTheDocument();
    expect(screen.getByText('tablero')).toBeInTheDocument();
  });

  /**
   * Revisión final (Important, finding 2), la otra mitad del test de
   * arriba: la ÚNICA fuente autoritativa de "esto es una revocación real"
   * es un 403 de `GET /auth/me` en particular — el propio backend lo
   * documenta así (`AuthController.me`). El gate la repregunta por su
   * cuenta en el mismo timer del finding 1, así que acá se simula ese 403
   * con MSW y se avanza el reloj falso hasta el próximo tick.
   */
  it('el sondeo periódico a GET /auth/me con 403 sí fuerza el bloqueo "forbidden"', async () => {
    server.use(http.get('*/auth/me', () => new HttpResponse(null, { status: 403 })));
    vi.useFakeTimers();
    try {
      saveSession(aSession({ expiresAt: hours(5) }));
      render(
        <SessionGate>
          <div>tablero</div>
        </SessionGate>,
      );
      expect(screen.getByText('tablero')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(REEVALUATE_INTERVAL_MS + 1_000);
      });

      expect(screen.getByText(/ya no tenés acceso/i)).toBeInTheDocument();
      expect(screen.queryByText('tablero')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * Finding 1 de la revisión final: el caso real que motivó el timer es una
   * pantalla que queda en primer plano y en foco todo un turno (p. ej.
   * cocina, si todo le llega por socket) sin hacer ningún llamado a la API
   * — así que ni `visibilitychange` ni `focus` se disparan nunca de nuevo
   * después del montaje. Acá se monta con una sesión a 25 minutos de
   * vencer y se avanza el reloj falso sin disparar NINGÚN evento de
   * visibilidad/foco: el único camino para que aparezca el bloqueo es el
   * `setInterval` en sí.
   */
  it('un timer periódico bloquea la pantalla aunque la pestaña nunca cambie de visibilidad ni foco', () => {
    vi.useFakeTimers();
    try {
      saveSession(aSession({ expiresAt: minutes(25) }));
      render(
        <SessionGate>
          <div>tablero</div>
        </SessionGate>,
      );
      expect(screen.getByText('tablero')).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(26 * 60_000);
      });

      expect(screen.queryByText('tablero')).not.toBeInTheDocument();
      expect(screen.getByText(/sesión vencida/i)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * Finding 3 de la revisión final (hidratación): el primer render de
   * `SessionGate` no puede depender de `localStorage` — en el server ese
   * API no existe, así que un primer render que sí lo leyera (el viejo
   * `useState(evaluateSession)`) producía una salida distinta en servidor
   * y cliente, y React descartaba el árbol al hidratar. `renderToStaticMarkup`
   * no corre efectos (igual que un render de servidor real): si el primer
   * render es seguro, tiene que dar exactamente la misma salida haya o no
   * una sesión guardada. Acá se verifica con los dos casos.
   */
  it('el primer render no depende de localStorage (equivalente a SSR vs. primer pintado del cliente)', () => {
    saveSession(aSession({ expiresAt: hours(5) }));
    const withSession = renderToStaticMarkup(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );

    clearSession();
    const withoutSession = renderToStaticMarkup(
      <SessionGate>
        <div>tablero</div>
      </SessionGate>,
    );

    expect(withSession).toBe(withoutSession);
    expect(withSession).toBe('');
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
