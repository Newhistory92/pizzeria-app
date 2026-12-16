import { http, HttpResponse } from 'msw';
import type { HttpHandler } from 'msw';

/**
 * Handlers de MSW compartidos por todos los tests.
 *
 * Un solo handler por defecto (Task 7): desde que `CocinaBoardTablero`/
 * `PedidosBoardTablero` precargan `GET /admin/riders` sin `enabled` al
 * montar el tablero, CUALQUIER test que renderice `/cocina` o `/pedidos`
 * dispara esa llamada — tenga o no algo que ver con repartidores. Sin este
 * default, esos tests (la enorme mayoría) golpearían contra una ruta sin
 * mock. Los tests que SÍ les importa la respuesta de repartidores siguen
 * pisando este default con su propio `server.use(...)`, como ya hacían
 * antes de esta tarea.
 */
export const handlers: HttpHandler[] = [http.get('*/admin/riders', () => HttpResponse.json([]))];
