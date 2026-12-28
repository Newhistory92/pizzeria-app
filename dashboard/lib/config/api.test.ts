import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import {
  createStaffEmail,
  createZone,
  deactivateZone,
  fetchBusinessHours,
  fetchStaffEmails,
  fetchStoreSettings,
  fetchZones,
  replaceBusinessHours,
  updateStaffEmail,
  updateStoreSettings,
  updateZone,
} from './api';

// Mismo criterio que `lib/marketing/api.test.ts`: `apiFetch` antepone
// `NEXT_PUBLIC_API_URL` al path, así que hace falta un host absoluto.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

/** Registra método, URL (path + query), headers y body de cada request que llega al handler. */
function captureRequest(method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, body: object = {}) {
  const seen: { url: string; authorization: string | null; body: unknown }[] = [];
  server.use(
    http[method](`http://localhost${path}`, async ({ request }) => {
      let parsedBody: unknown = null;
      try {
        parsedBody = await request.clone().json();
      } catch {
        parsedBody = null;
      }
      seen.push({
        url: new URL(request.url).pathname + new URL(request.url).search,
        authorization: request.headers.get('Authorization'),
        body: parsedBody,
      });
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

describe('fetchStoreSettings / updateStoreSettings', () => {
  it('pide la configuración del local con GET /admin/store-settings', async () => {
    const seen = captureRequest('get', '/admin/store-settings', { id: 1 });
    await fetchStoreSettings(TOKEN);
    expect(seen).toEqual([
      { url: '/admin/store-settings', authorization: `Bearer ${TOKEN}`, body: null },
    ]);
  });

  it('actualiza la configuración con PATCH /admin/store-settings', async () => {
    const seen = captureRequest('patch', '/admin/store-settings', { id: 1 });
    await updateStoreSettings(TOKEN, { acceptingOrders: false, minOrderAmountCents: 500 });
    expect(seen).toEqual([
      {
        url: '/admin/store-settings',
        authorization: `Bearer ${TOKEN}`,
        body: { acceptingOrders: false, minOrderAmountCents: 500 },
      },
    ]);
  });
});

describe('fetchBusinessHours / replaceBusinessHours', () => {
  it('pide los horarios con GET /admin/business-hours', async () => {
    const seen = captureRequest('get', '/admin/business-hours', []);
    await fetchBusinessHours(TOKEN);
    expect(seen).toEqual([
      { url: '/admin/business-hours', authorization: `Bearer ${TOKEN}`, body: null },
    ]);
  });

  it('reemplaza los horarios con PUT /admin/business-hours envolviendo el array en { hours }', async () => {
    const seen = captureRequest('put', '/admin/business-hours', []);
    const hours = [
      { dayOfWeek: 1, openTime: '18:00', closeTime: '23:00' },
      { dayOfWeek: 2, openTime: '18:00', closeTime: '23:00' },
    ];
    await replaceBusinessHours(TOKEN, hours);
    expect(seen).toEqual([
      { url: '/admin/business-hours', authorization: `Bearer ${TOKEN}`, body: { hours } },
    ]);
  });
});

describe('ABM de zonas de entrega', () => {
  it('pide las zonas con GET /admin/zones', async () => {
    const seen = captureRequest('get', '/admin/zones', []);
    await fetchZones(TOKEN);
    expect(seen).toEqual([{ url: '/admin/zones', authorization: `Bearer ${TOKEN}`, body: null }]);
  });

  it('crea una zona con POST /admin/zones', async () => {
    const seen = captureRequest('post', '/admin/zones', { id: 'z1' });
    const input = {
      name: 'Centro',
      polygon: 'POLYGON((0 0, 0 1, 1 1, 1 0, 0 0))',
      deliveryFeeCents: 30000,
      etaMinMinutes: 20,
      etaMaxMinutes: 40,
      active: true,
    };
    await createZone(TOKEN, input);
    expect(seen).toEqual([
      { url: '/admin/zones', authorization: `Bearer ${TOKEN}`, body: input },
    ]);
  });

  it('actualiza una zona con PATCH /admin/zones/:id', async () => {
    const seen = captureRequest('patch', '/admin/zones/z1', { id: 'z1' });
    await updateZone(TOKEN, 'z1', { active: false });
    expect(seen).toEqual([
      { url: '/admin/zones/z1', authorization: `Bearer ${TOKEN}`, body: { active: false } },
    ]);
  });

  it('desactiva una zona con DELETE /admin/zones/:id', async () => {
    const seen = captureRequest('delete', '/admin/zones/z1', { ok: true });
    const result = await deactivateZone(TOKEN, 'z1');
    expect(seen).toEqual([
      { url: '/admin/zones/z1', authorization: `Bearer ${TOKEN}`, body: null },
    ]);
    expect(result).toEqual({ ok: true });
  });
});

describe('ABM de lista blanca de personal', () => {
  it('pide la lista con GET /admin/staff-emails', async () => {
    const seen = captureRequest('get', '/admin/staff-emails', []);
    await fetchStaffEmails(TOKEN);
    expect(seen).toEqual([
      { url: '/admin/staff-emails', authorization: `Bearer ${TOKEN}`, body: null },
    ]);
  });

  it('crea una invitación con POST /admin/staff-emails', async () => {
    const seen = captureRequest('post', '/admin/staff-emails', { id: 's1' });
    await createStaffEmail(TOKEN, { email: 'nueva@pizzeria.com', role: 'staff' });
    expect(seen).toEqual([
      {
        url: '/admin/staff-emails',
        authorization: `Bearer ${TOKEN}`,
        body: { email: 'nueva@pizzeria.com', role: 'staff' },
      },
    ]);
  });

  it('actualiza con PATCH /admin/staff-emails/:email', async () => {
    const seen = captureRequest('patch', '/admin/staff-emails/alguien%40pizzeria.com', { id: 's1' });
    await updateStaffEmail(TOKEN, 'alguien@pizzeria.com', { active: false });
    expect(seen).toEqual([
      {
        url: '/admin/staff-emails/alguien%40pizzeria.com',
        authorization: `Bearer ${TOKEN}`,
        body: { active: false },
      },
    ]);
  });

  it('escapa el email en la URL', async () => {
    const seen = captureRequest('patch', '/admin/staff-emails/a%2Bb%40x.com', { id: 's1' });
    await updateStaffEmail(TOKEN, 'a+b@x.com', { role: 'admin' });
    expect(seen).toEqual([
      {
        url: '/admin/staff-emails/a%2Bb%40x.com',
        authorization: `Bearer ${TOKEN}`,
        body: { role: 'admin' },
      },
    ]);
  });
});
