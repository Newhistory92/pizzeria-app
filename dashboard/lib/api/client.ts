import { ApiError, ForbiddenError, NotFoundError, SessionExpiredError } from './errors';

/**
 * Las opciones de `fetch` de siempre, más un `token` opcional: si viene, se
 * manda como `Authorization: Bearer <token>`. `apiFetch` no lee la sesión
 * guardada por su cuenta — quien lo llama (Task 6 en adelante) le pasa el
 * token que corresponda, así este módulo se queda framework-agnostic y sin
 * saber nada de `localStorage`.
 */
export type ApiRequestInit = RequestInit & { token?: string };

type AuthErrorListener = (error: Error) => void;

const authErrorListeners = new Set<AuthErrorListener>();

/**
 * Canal que consume la Task 8 (`SessionGate`): se suscribe para enterarse de
 * un 401/403 sin que `apiFetch` dependa de React ni de ningún componente en
 * particular. Devuelve la función para desuscribirse.
 */
export function onApiAuthError(cb: AuthErrorListener): () => void {
  authErrorListeners.add(cb);
  return () => {
    authErrorListeners.delete(cb);
  };
}

/** Emite a todos los suscriptos. `apiFetch` lo llama ante 401/403; los tests lo usan para simularlo. */
export function reportApiAuthError(error: Error): void {
  for (const listener of authErrorListeners) {
    listener(error);
  }
}

/**
 * Intenta leer `message` del cuerpo JSON de una respuesta de error. Si el
 * cuerpo está vacío o no es JSON, devuelve `null` en vez de propagar el
 * error de parseo — en ese caso el llamador usa el mensaje por defecto de
 * cada clase de error.
 */
async function readBackendMessage(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') {
      return (body as { message: string }).message;
    }
  } catch {
    // cuerpo vacío o no-JSON: no hay mensaje del backend para conservar.
  }
  return null;
}

/** Traduce un estado HTTP de error al error tipado correspondiente. */
function errorForStatus(status: number, backendMessage: string | null): ApiError {
  if (status === 401) {
    return backendMessage ? new SessionExpiredError(backendMessage) : new SessionExpiredError();
  }
  if (status === 403) {
    return backendMessage ? new ForbiddenError(backendMessage) : new ForbiddenError();
  }
  if (status === 404) {
    return backendMessage ? new NotFoundError(backendMessage) : new NotFoundError();
  }
  return new ApiError(status, backendMessage ?? `Error ${status}`);
}

/**
 * Pega al backend anteponiendo `NEXT_PUBLIC_API_URL`, maneja el token de
 * sesión y traduce cualquier estado de error a una de las clases de
 * `errors.ts`. Ante 401/403 además avisa por `reportApiAuthError`, para que
 * la Task 8 pueda sacar al usuario sin esperar a que venza el token.
 *
 * Un 2xx con el cuerpo vacío devuelve `undefined` sin intentar parsear JSON.
 */
export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const { token, headers, ...rest } = init;
  const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? '';

  const finalHeaders = new Headers(headers);
  if (token) {
    finalHeaders.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${baseUrl}${path}`, { ...rest, headers: finalHeaders });

  if (!response.ok) {
    const backendMessage = await readBackendMessage(response);
    const error = errorForStatus(response.status, backendMessage);
    if (response.status === 401 || response.status === 403) {
      reportApiAuthError(error);
    }
    throw error;
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}
