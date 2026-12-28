/**
 * Captura de los requests interceptados por los handlers de MSW de
 * `test/handlers.ts`. Tareas futuras (cotización, pago) necesitan inspeccionar
 * qué mandó la app en el último request de prueba — qué body llevó
 * `createOrder`, cuántas veces se llamó a `/orders/quote`, etc. — sin que
 * cada una reinvente su propio mecanismo.
 *
 * Un handler que quiera que su request quede visible acá llama a
 * `recordRequest(request)` antes de responder. `recordRequest` clona el
 * `Request` (nunca el original) porque `Request#json()` sólo se puede leer
 * una vez, y el propio handler puede necesitar leer el body para construir
 * su respuesta.
 */

export interface RequestLogEntry {
  method: string;
  path: string;
  headers: Headers;
  json: () => Promise<unknown>;
}

const log: RequestLogEntry[] = [];

export function recordRequest(request: Request): void {
  const clone = request.clone();
  log.push({
    method: request.method,
    path: new URL(request.url).pathname,
    headers: request.headers,
    json: () => clone.json(),
  });
}

/** El request más reciente interceptado. Tira si todavía no se interceptó ninguno. */
export function lastRequest(): RequestLogEntry {
  const entry = log[log.length - 1];
  if (!entry) {
    throw new Error('No se interceptó ningún request todavía');
  }
  return entry;
}

/** Todos los requests interceptados a un path exacto, en el orden en que llegaron. */
export function requestsTo(path: string): RequestLogEntry[] {
  return log.filter((entry) => entry.path === path);
}

/** Vacía el log. `test/setup.ts` la llama en cada `afterEach`. */
export function clearRequestLog(): void {
  log.length = 0;
}
