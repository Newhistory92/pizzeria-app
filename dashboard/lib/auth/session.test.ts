import { beforeEach, describe, expect, it } from 'vitest';
import { clearSession, loadSession, saveSession, sessionState } from './session';
import type { Session } from './session';

/** Fábrica de sesiones para los tests: una sesión de admin válida salvo overrides. */
function aSession(overrides: Partial<Omit<Session, 'user'>> & { user?: Partial<Session['user']> } = {}): Session {
  const { user, ...rest } = overrides;
  return {
    accessToken: 'jwt',
    expiresAt: Date.now() + 1_000,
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

function now(): number {
  return Date.now();
}

function minutes(n: number): number {
  return now() + n * 60_000;
}

function hours(n: number): number {
  return now() + n * 60 * 60_000;
}

beforeEach(() => {
  clearSession();
});

describe('saveSession / loadSession', () => {
  it('guarda y recupera la sesión', () => {
    saveSession(aSession({ expiresAt: 1_000_000 }));
    expect(loadSession()?.expiresAt).toBe(1_000_000);
  });

  it('una sesión guardada ilegible se trata como inexistente', () => {
    localStorage.setItem('session', 'no es json');
    expect(loadSession()).toBeNull();
  });

  it('no hay sesión guardada: loadSession devuelve null', () => {
    expect(loadSession()).toBeNull();
  });

  it('clearSession borra la sesión guardada', () => {
    saveSession(aSession());
    clearSession();
    expect(loadSession()).toBeNull();
  });
});

describe('sessionState', () => {
  it('clasifica el estado según el vencimiento', () => {
    const s = aSession({ expiresAt: hours(2) });
    expect(sessionState(s, now())).toBe('active');
    expect(sessionState(aSession({ expiresAt: minutes(20) }), now())).toBe('expiring');
    expect(sessionState(aSession({ expiresAt: minutes(-1) }), now())).toBe('expired');
    expect(sessionState(null, now())).toBe('none');
  });
});
