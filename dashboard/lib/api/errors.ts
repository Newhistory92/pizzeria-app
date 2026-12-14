/**
 * Errores tipados para las respuestas de la API del backend.
 *
 * Las cuatro clases extienden `Error` y restauran la cadena de prototipos a
 * mano con `Object.setPrototypeOf` — al compilar a un target ES anterior a
 * ES2015 real (o al pasar por ciertos transpiladores), `extends Error` deja
 * el prototipo apuntando a `Error.prototype` en vez del de la subclase, y
 * `instanceof` deja de funcionar justo después de un `throw`/`catch` async,
 * que es exactamente cómo se usan estos errores en `apiFetch`.
 *
 * `SessionExpiredError`, `ForbiddenError` y `NotFoundError` heredan de
 * `ApiError` (comparten `status` fijo por clase) y pueden construirse sin
 * argumentos, con un mensaje en español por defecto — los tests de la
 * Task 8 las instancian así para simular el canal de auth. Cuando el backend
 * manda su propio `message`, ese mensaje llega sin modificar (interfaz en
 * español: el texto del backend nunca se reemplaza si existe).
 */

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export class SessionExpiredError extends ApiError {
  constructor(message = 'La sesión venció. Iniciá sesión de nuevo.') {
    super(401, message);
    this.name = 'SessionExpiredError';
    Object.setPrototypeOf(this, SessionExpiredError.prototype);
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = 'No tenés permiso para hacer esto.') {
    super(403, message);
    this.name = 'ForbiddenError';
    Object.setPrototypeOf(this, ForbiddenError.prototype);
  }
}

export class NotFoundError extends ApiError {
  constructor(message = 'No se encontró lo que buscabas.') {
    super(404, message);
    this.name = 'NotFoundError';
    Object.setPrototypeOf(this, NotFoundError.prototype);
  }
}
