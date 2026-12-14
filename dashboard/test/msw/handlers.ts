import type { HttpHandler } from 'msw';

/**
 * Handlers de MSW compartidos por los tests.
 *
 * Vacío por ahora: esta tarea solo deja el server de MSW listo para que las
 * tareas siguientes (cliente de API, auth) agreguen sus propios handlers.
 */
export const handlers: HttpHandler[] = [];
