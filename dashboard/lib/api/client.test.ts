import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../test/msw/server';
import { apiFetch, onApiAuthError, reportApiAuthError } from './client';
import { ForbiddenError, NotFoundError, SessionExpiredError } from './errors';

describe('apiFetch', () => {
  it('devuelve el cuerpo parseado en un 200', async () => {
    server.use(http.get('*/store/status', () => HttpResponse.json({ open: true })));
    await expect(apiFetch('/store/status')).resolves.toEqual({ open: true });
  });

  it('un 2xx con el cuerpo vacío devuelve undefined sin intentar parsear JSON', async () => {
    server.use(http.delete('*/admin/products/1', () => new HttpResponse(null, { status: 204 })));
    await expect(apiFetch('/admin/products/1', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('un 401 es SessionExpiredError', async () => {
    server.use(http.get('*/admin/orders', () => new HttpResponse(null, { status: 401 })));
    await expect(apiFetch('/admin/orders')).rejects.toBeInstanceOf(SessionExpiredError);
  });

  it('un 403 es ForbiddenError', async () => {
    server.use(http.get('*/admin/finance/report', () => new HttpResponse(null, { status: 403 })));
    await expect(apiFetch('/admin/finance/report')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('conserva el mensaje del backend en un 400', async () => {
    server.use(
      http.post('*/admin/riders', () =>
        HttpResponse.json({ message: 'El usuario no está habilitado como repartidor' }, { status: 400 })),
    );
    await expect(apiFetch('/admin/riders', { method: 'POST' })).rejects.toThrow(
      'El usuario no está habilitado como repartidor',
    );
  });

  it('manda el token cuando hay sesión', async () => {
    let authHeader: string | null = null;
    server.use(
      http.get('*/auth/me', ({ request }) => {
        authHeader = request.headers.get('authorization');
        return HttpResponse.json({ id: 'u1' });
      }),
    );
    await apiFetch('/auth/me', { token: 'jwt-123' });
    expect(authHeader).toBe('Bearer jwt-123');
  });
});

describe('errores de API', () => {
  it('un 404 es NotFoundError', async () => {
    server.use(http.get('*/admin/products/999', () => new HttpResponse(null, { status: 404 })));
    await expect(apiFetch('/admin/products/999')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('canal onApiAuthError/reportApiAuthError', () => {
  it('apiFetch avisa a los suscriptos ante un 401', async () => {
    server.use(http.get('*/admin/secret', () => new HttpResponse(null, { status: 401 })));
    const received: Error[] = [];
    const unsubscribe = onApiAuthError((e) => received.push(e));

    await expect(apiFetch('/admin/secret')).rejects.toBeInstanceOf(SessionExpiredError);

    expect(received).toHaveLength(1);
    expect(received[0]).toBeInstanceOf(SessionExpiredError);
    unsubscribe();
  });

  // Revisión final (Important, finding 2): un 403 YA NO avisa por el canal
  // compartido — a diferencia de un 401, un 403 puede ser un simple
  // descalce de rol en un endpoint puntual (no una revocación), y forzar un
  // logout global por eso es mucho peor que dejar fallar esa única acción.
  // El 403 sigue propagándose como `ForbiddenError` para que lo maneje
  // quien hizo ese llamado puntual; solo `SessionGate`, al repreguntar
  // `GET /auth/me` por su cuenta, decide si ESE 403 en particular es una
  // revocación real.
  it('apiFetch YA NO avisa a los suscriptos ante un 403 (solo lo propaga)', async () => {
    server.use(http.get('*/admin/other-secret', () => new HttpResponse(null, { status: 403 })));
    const received: Error[] = [];
    const unsubscribe = onApiAuthError((e) => received.push(e));

    await expect(apiFetch('/admin/other-secret')).rejects.toBeInstanceOf(ForbiddenError);

    expect(received).toHaveLength(0);
    unsubscribe();
  });

  it('un suscriptor desuscripto no recibe más avisos', async () => {
    server.use(http.get('*/admin/yet-another-secret', () => new HttpResponse(null, { status: 401 })));
    const received: Error[] = [];
    const unsubscribe = onApiAuthError((e) => received.push(e));
    unsubscribe();

    await expect(apiFetch('/admin/yet-another-secret')).rejects.toBeInstanceOf(SessionExpiredError);

    expect(received).toHaveLength(0);
  });

  it('reportApiAuthError emite manualmente, como lo usan los tests de la Task 8', () => {
    const received: Error[] = [];
    const unsubscribe = onApiAuthError((e) => received.push(e));

    reportApiAuthError(new ForbiddenError());

    expect(received).toHaveLength(1);
    expect(received[0]).toBeInstanceOf(ForbiddenError);
    unsubscribe();
  });
});
