/**
 * Sesión del dashboard, guardada en `localStorage` (decisión fijada del
 * plan: el backend está en otro origen detrás de Cloudflare Tunnel y el
 * dashboard no tiene sesión de servidor, así que una cookie `httpOnly` no es
 * alcanzable sin agregar un proxy). El token es corto (12 h para personal) y
 * el backend revalida la lista blanca en cada request, así que dar de baja a
 * alguien corta el acceso sin importar el token guardado acá.
 */

export type Role = 'admin' | 'staff' | 'customer' | 'rider';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Session {
  accessToken: string;
  /** Vencimiento en epoch-millis, derivado del `exp` del JWT por `exchangeGoogleToken` (lib/auth/google.ts). */
  expiresAt: number;
  user: SessionUser;
}

export type SessionState = 'none' | 'active' | 'expiring' | 'expired';

const STORAGE_KEY = 'session';

/** Ventana de "por vencer": 30 minutos antes de `expiresAt`. */
const EXPIRING_WINDOW_MS = 30 * 60_000;

function hasLocalStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

function isSessionUser(value: unknown): value is SessionUser {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const user = value as Record<string, unknown>;
  return (
    typeof user.id === 'string' &&
    typeof user.email === 'string' &&
    typeof user.name === 'string' &&
    typeof user.role === 'string'
  );
}

/** Valida la forma mínima de una sesión antes de confiar en lo que vino de `localStorage`. */
function isSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const session = value as Record<string, unknown>;
  return (
    typeof session.accessToken === 'string' &&
    typeof session.expiresAt === 'number' &&
    isSessionUser(session.user)
  );
}

export function saveSession(session: Session): void {
  if (!hasLocalStorage()) {
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

/**
 * Lee la sesión guardada. Cualquier error leyendo o parseando lo guardado
 * (cuerpo ilegible, JSON roto, forma inesperada) devuelve `null` en vez de
 * propagar — una sesión corrupta se trata como "no hay sesión", nunca
 * rompe la pantalla.
 */
export function loadSession(): Session | null {
  if (!hasLocalStorage()) {
    return null;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  if (!hasLocalStorage()) {
    return;
  }
  localStorage.removeItem(STORAGE_KEY);
}

/** `expiring` cubre los 30 minutos previos al vencimiento (`EXPIRING_WINDOW_MS`). */
export function sessionState(session: Session | null, now: number): SessionState {
  if (!session) {
    return 'none';
  }
  const remainingMs = session.expiresAt - now;
  if (remainingMs <= 0) {
    return 'expired';
  }
  if (remainingMs <= EXPIRING_WINDOW_MS) {
    return 'expiring';
  }
  return 'active';
}
