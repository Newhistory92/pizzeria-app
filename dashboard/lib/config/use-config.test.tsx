import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { server } from '../../test/msw/server';
import { useBusinessHours, useStaffEmails, useStoreSettings, useZones } from './use-config';
import type { AdminZone, BusinessHoursEntry, StaffAllowedEmail, StoreSettings } from './types';

// Mismo motivo que `lib/marketing/api.test.ts`: `apiFetch` necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function renderWithClient<T>(callback: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const { result } = renderHook(callback, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return { result, queryClient };
}

describe('useStoreSettings', () => {
  it('resuelve con la configuración del local', async () => {
    const settings: StoreSettings = {
      id: 1,
      acceptingOrders: true,
      minOrderAmountCents: 500000,
      reportDayCutoffHour: 4,
      timezone: 'America/Argentina/Buenos_Aires',
    };
    server.use(http.get('*/admin/store-settings', () => HttpResponse.json(settings)));

    const { result } = renderWithClient(() => useStoreSettings(TOKEN));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(settings);
  });

  it('expone el error cuando el endpoint falla con 500', async () => {
    server.use(
      http.get('*/admin/store-settings', () =>
        HttpResponse.json({ message: 'No se pudo cargar la configuración' }, { status: 500 }),
      ),
    );

    const { result } = renderWithClient(() => useStoreSettings(TOKEN));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).not.toBeNull();
  });
});

describe('useBusinessHours', () => {
  it('resuelve con los horarios de atención', async () => {
    const hours: BusinessHoursEntry[] = [
      { id: 'h1', dayOfWeek: 1, openTime: '18:00', closeTime: '23:30' },
    ];
    server.use(http.get('*/admin/business-hours', () => HttpResponse.json(hours)));

    const { result } = renderWithClient(() => useBusinessHours(TOKEN));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(hours);
  });
});

describe('useZones', () => {
  it('resuelve con las zonas de entrega', async () => {
    const zones: AdminZone[] = [
      {
        id: 'z1',
        name: 'Centro',
        polygon: 'POLYGON((0 0,0 1,1 1,1 0,0 0))',
        deliveryFeeCents: 100000,
        etaMinMinutes: 20,
        etaMaxMinutes: 40,
        active: true,
      },
    ];
    server.use(http.get('*/admin/zones', () => HttpResponse.json(zones)));

    const { result } = renderWithClient(() => useZones(TOKEN));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(zones);
  });
});

describe('useStaffEmails', () => {
  it('resuelve con la lista blanca de personal', async () => {
    const emails: StaffAllowedEmail[] = [
      {
        id: 's1',
        email: 'ana@pizzeria.com',
        role: 'staff',
        active: true,
        invitedBy: null,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    server.use(http.get('*/admin/staff-emails', () => HttpResponse.json(emails)));

    const { result } = renderWithClient(() => useStaffEmails(TOKEN));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(emails);
  });
});
