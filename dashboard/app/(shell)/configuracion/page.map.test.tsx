import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { FakeMap, lastMap, resetFakeGoogleMaps } from '../../../test/fake-google-maps';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { AdminZone } from '../../../lib/config/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

/** La pestaña de zonas con el `ZoneMap` REAL — `page.test.tsx` lo mockea entero. */
vi.mock(
  '@googlemaps/js-api-loader',
  async () => (await import('../../../test/fake-google-maps')).fakeLoaderModule,
);

import ConfiguracionPage from './page';

const CENTRO_PATH = [
  { lat: 1, lng: 1 },
  { lat: 1, lng: 2 },
  { lat: 2, lng: 2 },
];
const NORTE_PATH = [
  { lat: 5, lng: 5 },
  { lat: 5, lng: 6 },
  { lat: 6, lng: 6 },
];

function makeZone(overrides: Partial<AdminZone>): AdminZone {
  return {
    id: 'zone-1',
    name: 'Centro',
    polygon: 'POLYGON((1 1, 2 1, 2 2, 1 1))',
    deliveryFeeCents: 80000,
    etaMinMinutes: 20,
    etaMaxMinutes: 35,
    active: true,
    ...overrides,
  };
}

beforeEach(() => {
  resetFakeGoogleMaps();
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'fake-key');
  saveSession({
    accessToken: 't0k3n',
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: 'ana@pizzeria.com', name: 'Ana', role: 'admin' },
  });
});

afterEach(() => {
  clearSession();
  vi.unstubAllEnvs();
});

describe('/configuracion, pestaña Zonas con el ZoneMap real', () => {
  it('encuadra todas las zonas al abrir y sólo la elegida al seleccionarla', async () => {
    let zones = [
      makeZone({}),
      makeZone({ id: 'zone-2', name: 'Norte', polygon: 'POLYGON((5 5, 6 5, 6 6, 5 5))' }),
    ];
    server.use(
      http.get('*/admin/zones', () => HttpResponse.json(zones)),
      http.delete('*/admin/zones/zone-1', () => {
        zones = [{ ...zones[0], active: false }, zones[1]];
        return HttpResponse.json(zones[0]);
      }),
    );

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionGate>
          <ConfiguracionPage />
        </SessionGate>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));

    await waitFor(() => expect(FakeMap.instances).toHaveLength(1));
    const map = lastMap();
    await waitFor(() => expect(map.framedPoints()).toEqual([[...CENTRO_PATH, ...NORTE_PATH]]));

    fireEvent.click(screen.getByRole('button', { name: /Norte/ }));
    expect(map.framedPoints().slice(1)).toEqual([NORTE_PATH]);

    // Un cambio que no toca la selección ni las formas (desactivar OTRA zona
    // y el refetch que dispara) no le pisa al admin el paneo/zoom a mano.
    fireEvent.click(screen.getAllByRole('button', { name: 'Desactivar' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Inactiva')).toBeInTheDocument();
    expect(map.fitBounds).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: /Centro/ }));
    expect(map.framedPoints().slice(2)).toEqual([CENTRO_PATH]);
    expect(map.setCenter).not.toHaveBeenCalled();
  });
});
