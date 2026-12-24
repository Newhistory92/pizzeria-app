import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { ZoneList } from './zone-list';
import type { AdminZone } from '../../lib/config/types';
import { formatMoneyFromCents } from '../../lib/format/money';

const TOKEN = 't0k3n';

function makeZone(overrides: Partial<AdminZone> = {}): AdminZone {
  return {
    id: 'zone-1',
    name: 'Centro',
    polygon: 'POLYGON((-68.54 -31.54, -68.53 -31.54, -68.53 -31.53, -68.54 -31.54))',
    deliveryFeeCents: 80000,
    etaMinMinutes: 20,
    etaMaxMinutes: 35,
    active: true,
    ...overrides,
  };
}

function renderList(zones: AdminZone[], overrides: Partial<Parameters<typeof ZoneList>[0]> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const onSelect = overrides.onSelect ?? vi.fn();
  const onEdit = overrides.onEdit ?? vi.fn();
  const onNew = overrides.onNew ?? vi.fn();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ZoneList
        token={TOKEN}
        zones={zones}
        selectedZoneId={overrides.selectedZoneId ?? null}
        onSelect={onSelect}
        onEdit={onEdit}
        onNew={onNew}
      />
    </QueryClientProvider>,
  );
  return { ...utils, onSelect, onEdit, onNew };
}

describe('ZoneList', () => {
  it('muestra costo, ETA y estado de cada zona', () => {
    const active = makeZone({ id: 'zone-1', name: 'Centro', deliveryFeeCents: 80000, etaMinMinutes: 20, etaMaxMinutes: 35, active: true });
    const inactive = makeZone({
      id: 'zone-2',
      name: 'Periferia',
      deliveryFeeCents: 120000,
      etaMinMinutes: 40,
      etaMaxMinutes: 55,
      active: false,
    });

    renderList([active, inactive]);

    expect(screen.getByText('Centro')).toBeInTheDocument();
    expect(screen.getByText(formatMoneyFromCents(80000))).toBeInTheDocument();
    expect(screen.getByText('20–35 min')).toBeInTheDocument();
    expect(screen.getByText('Inactiva')).toBeInTheDocument();
  });

  it('avisa que desactivar no borra', async () => {
    const zone = makeZone({ id: 'zone-1', active: true });
    let deactivateCalled = false;
    server.use(
      http.delete('*/admin/zones/zone-1', () => {
        deactivateCalled = true;
        return HttpResponse.json({ ok: true });
      }),
    );

    renderList([zone]);

    const deactivateButton = screen.getByRole('button', { name: 'Desactivar' });
    act(() => {
      deactivateButton.click();
    });

    const explanation = await screen.findByText(/deja de resolverse para pedidos nuevos/i);
    expect(explanation.textContent ?? '').toMatch(/direcciones.*(siguen apuntándola|ya la tienen asignada)/i);
    // Nunca lenguaje de borrado/pérdida de datos.
    expect(explanation.textContent ?? '').not.toMatch(/eliminar|borrar|se pierde/i);

    const confirmButton = screen.getByRole('button', { name: 'Confirmar' });
    await act(async () => {
      confirmButton.click();
    });

    await waitFor(() => expect(deactivateCalled).toBe(true));
  });

  it('reactiva con un PATCH active: true', async () => {
    const zone = makeZone({ id: 'zone-2', active: false });
    let receivedBody: unknown = null;
    server.use(
      http.patch('*/admin/zones/zone-2', async ({ request }) => {
        receivedBody = await request.json();
        return HttpResponse.json({ ...zone, active: true });
      }),
    );

    renderList([zone]);

    const reactivateButton = screen.getByRole('button', { name: 'Reactivar' });
    await act(async () => {
      reactivateButton.click();
    });

    await waitFor(() => expect(receivedBody).toEqual({ active: true }));
  });

  it('muestra el error de la fila cuando el PATCH falla', async () => {
    const zone = makeZone({ id: 'zone-2', active: false });
    server.use(
      http.patch('*/admin/zones/zone-2', () =>
        HttpResponse.json({ message: 'No se pudo reactivar la zona' }, { status: 500 }),
      ),
    );

    renderList([zone]);

    const reactivateButton = screen.getByRole('button', { name: 'Reactivar' });
    act(() => {
      reactivateButton.click();
    });

    await waitFor(() => expect(reactivateButton).toBeDisabled());

    expect(await screen.findByText('No se pudo reactivar la zona')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reactivar' })).not.toBeDisabled());
  });

  it('selecciona y edita', () => {
    const zone = makeZone({ id: 'zone-1', name: 'Centro' });
    const { onSelect, onEdit } = renderList([zone]);

    act(() => {
      screen.getByRole('button', { name: /Centro/ }).click();
    });
    expect(onSelect).toHaveBeenCalledWith('zone-1');

    act(() => {
      screen.getByRole('button', { name: 'Editar' }).click();
    });
    expect(onEdit).toHaveBeenCalledWith(zone);
  });

  it('el botón "Nueva zona" llama a onNew', () => {
    const { onNew } = renderList([]);
    act(() => {
      screen.getByRole('button', { name: /Nueva zona/i }).click();
    });
    expect(onNew).toHaveBeenCalled();
  });
});
