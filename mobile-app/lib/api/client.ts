/**
 * Cliente HTTP base para pegarle al backend. La URL sale de
 * `EXPO_PUBLIC_API_BASE_URL` (Expo sólo expone al bundle las env vars que
 * empiezan con `EXPO_PUBLIC_`) para que una tarea futura (Task 17) pueda
 * apuntar el teléfono al backend por red local sin tocar código.
 */

const DEFAULT_API_BASE_URL = 'http://localhost:3000';

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL;

/**
 * JWT de la sesión actual, a nivel de módulo (mismo patrón que
 * `API_BASE_URL`). `apiFetch` lo manda como `Authorization: Bearer <token>`
 * sólo cuando no es `null` — las pantallas de catálogo/vitrina (rebanada 1)
 * nunca lo necesitan, así que nunca llaman a `setAuthToken`.
 */
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

/**
 * Lectura del mismo `authToken` de arriba. La usa `order-socket.ts` (Task 5)
 * para mandar el JWT en el handshake de Socket.IO (`auth.token`), que no pasa
 * por `apiFetch` y por eso no lo ve como header `Authorization`.
 */
export function getAuthToken(): string | null {
  return authToken;
}

/**
 * Gancho global de "sesión invalidada" (mismo patrón módulo-con-estado-mutable
 * que `authToken`/`API_BASE_URL` arriba). `SessionProvider` (Task 4,
 * `store/session.tsx`) se suscribe acá con `setOnUnauthorized(signOut)`: así,
 * un 401 que llega en cualquier llamada — hecha por cualquier pantalla, en
 * cualquier momento, no sólo al abrir la app — cierra la sesión sin que esa
 * pantalla tenga que conocer `SessionProvider`.
 */
let onUnauthorized: (() => void) | null = null;

export function setOnUnauthorized(callback: (() => void) | null): void {
  onUnauthorized = callback;
}

/**
 * Error de respuesta HTTP no-2xx. `status` deja que las pantallas
 * distingan casos esperados (404 de `resolveZone` fuera de cobertura) de
 * fallas reales (500), sin tener que parsear el mensaje.
 */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * El `fetch` rechazó antes de llegar a una respuesta (sin red, backend
 * caído, timeout del sistema). Distinto de `ApiError`: no hay nada que
 * mostrar del backend, sólo ofrecer reintentar.
 */
export class NetworkError extends Error {
  constructor(message = 'No se pudo conectar con el servidor.', options?: ErrorOptions) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

/**
 * Important 3 de la revisión final: `fetch` nunca tenía timeout propio — un
 * túnel medio muerto (o cualquier otro pedido que se cuelga sin llegar a
 * resolver ni a rechazar) dejaba la promesa en el aire para siempre. Sin
 * esto, `useOrder` (`hooks/use-order.ts`) nunca entraba a su `catch` y la
 * pantalla seguía "viva" mintiendo. 15s: bastante por debajo de la recarga
 * periódica de 20s (§7.4 del spec) para que un pedido colgado falle y quede
 * libre antes de que llegue el siguiente intento programado, y bastante por
 * arriba de una request normal como para no abortar una respuesta lenta pero
 * sana.
 *
 * Minor 2 de la re-revisión del fix wave: ese mismo timeout sólo cubría
 * hasta que llegaran los headers — en Expo SDK 58, `fetch` es `expo/fetch`,
 * cuya promesa resuelve apenas llegan los headers, sin esperar a que el
 * cuerpo termine. `apiFetch` (más abajo) mantiene el mismo `AbortController`
 * activo hasta terminar de leer el cuerpo, así que un cuerpo que se cuelga a
 * mitad de camino también cae acá, no sólo una conexión que nunca llega a
 * responder.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const message = (body as { message?: unknown }).message;
      if (typeof message === 'string' && message.length > 0) {
        return message;
      }
      if (Array.isArray(message) && message.every((m) => typeof m === 'string')) {
        return (message as string[]).join(', ');
      }
    }
  } catch {
    // Cuerpo vacío o no-JSON: usamos el fallback de abajo.
  }
  return `Error ${response.status}`;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  // Minor 2 de la re-revisión del fix wave: el `clearTimeout` ya no corre en
  // un `finally` pegado al `fetch()` inicial — ese `finally` cancelaba el
  // timeout apenas llegaban los headers, así que un cuerpo que se cuelga a
  // mitad de camino (conexión abierta, headers recibidos, cuerpo que nunca
  // termina — lo que hace `expo/fetch` en el SDK 58, cuya promesa resuelve
  // con los headers sin esperar el cuerpo) quedaba completamente afuera del
  // timeout. Ahora el mismo `AbortController` sigue activo hasta terminar de
  // leer el cuerpo (ver el `try`/`finally` que envuelve toda la función):
  // si el timeout dispara mientras `response.text()` todavía espera, el
  // `abort()` también corta esa lectura.
  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...init?.headers,
        },
      });
    } catch (cause) {
      // Una señal abortada por el timeout de arriba cae acá igual que
      // cualquier otra falla de red: para quien llama no hay diferencia entre
      // "no se pudo conectar" y "tardó demasiado" — las dos veces lo único
      // que se puede hacer es ofrecer reintentar.
      throw new NetworkError(undefined, { cause });
    }

    if (!response.ok) {
      const message = await extractErrorMessage(response);
      if (response.status === 401) {
        onUnauthorized?.();
      }
      throw new ApiError(response.status, message);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    // Mismo caso que el 204 de arriba pero con otro status: `rateOrder`
    // (Task 8) le pega a `POST .../rating`, que responde 201 sin cuerpo.
    // `response.json()` directo tira ("Unexpected end of JSON input") con un
    // body vacío — sin este chequeo, un 201 exitoso se vería como un error de
    // parseo en vez del éxito que fue.
    let text: string;
    try {
      text = await response.text();
    } catch (cause) {
      // El `abort()` del timeout llegó mientras se leía el cuerpo (ver el
      // comentario de arriba) — incluso con los headers ya recibidos, esto
      // es la misma falla de red que cualquier otra: nada que mostrar del
      // backend, sólo ofrecer reintentar.
      throw new NetworkError(undefined, { cause });
    }
    if (text.length === 0) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timeoutId);
  }
}
