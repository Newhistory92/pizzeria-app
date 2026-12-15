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
 * Canal que consume `SessionGate` (Task 8): se suscribe para enterarse de un
 * 401 sin que `apiFetch` dependa de React ni de ningún componente en
 * particular. Devuelve la función para desuscribirse.
 *
 * Revisión final (Important, finding 2): este canal ya NO lleva 403.
 * `RolesGuard` devuelve 403 tanto para una revocación real (empleado dado de
 * baja) como para un simple descalce de rol en un endpoint puntual (staff
 * pegándole a algo de admin), y hasta este fix `apiFetch` reportaba
 * cualquiera de los dos acá, lo que forzaba un logout global ante el
 * segundo caso — mucho peor que dejar fallar esa única acción. La única
 * fuente autoritativa de "esto es una revocación" es un 403 de
 * `GET /auth/me` en particular (el propio backend lo documenta así, ver
 * `AuthController.me`), y `SessionGate` la repregunta por su cuenta en su
 * timer — así que es el único lugar que puede decidir `forbidden`. Un 403
 * de cualquier otro llamado ahora se propaga como `ForbiddenError` normal,
 * sin pasar por acá, para que lo maneje quien hizo ese llamado puntual.
 */
export function onApiAuthError(cb: AuthErrorListener): () => void {
  authErrorListeners.add(cb);
  return () => {
    authErrorListeners.delete(cb);
  };
}

/** Emite a todos los suscriptos. `apiFetch` lo llama ante un 401; los tests lo usan para simularlo. */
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
 * `errors.ts`. Ante un 401 además avisa por `reportApiAuthError`, para que
 * `SessionGate` pueda sacar al usuario sin esperar a que venza el token —
 * un 403 ya no avisa por acá (revisión final, finding 2: ver el comentario
 * de `onApiAuthError` sobre por qué un 403 arbitrario no debe forzar un
 * logout global).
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
    if (response.status === 401) {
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
