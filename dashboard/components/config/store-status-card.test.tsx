import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { StoreStatusCard, storeStatusLabel } from './store-status-card';
import type { StoreStatus } from '../../lib/orders/types';
import type { Role, Session } from '../../lib/auth/session';

const TOKEN = 't0k3n';

// `StoreStatusCard` recibe solo `{ token }` (la interfaz exacta del plan):
// el rol para decidir si se muestra el control de pausa/reanudación sale de
// `useGateSession()`, no de una prop — mismo mecanismo que ya usan las
// páginas admin-only (`app/(shell)/marketing/page.tsx` y afines), nunca
// antes consumido por un componente hoja. Se mockea acá para poder variar
// el rol sin tener que levantar un `SessionGate` real con `localStorage`.
const mockUseGateSession = vi.fn<() => Session | null>();
vi.mock('../session/session-gate', () => ({
  useGateSession: () => mockUseGateSession(),
}));

function sessionFor(role: Role): Session {
  return {
    accessToken: TOKEN,
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: 'admin@local.test', name: 'Admin', role },
  };
}

function mockStoreStatus(status: StoreStatus) {
  server.use(http.get('*/store/status', () => HttpResponse.json(status)));
}

function renderCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <StoreStatusCard token={TOKEN} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockUseGateSession.mockReturnValue(sessionFor('admin'));
});

afterEach(() => {
  mockUseGateSession.mockReset();
});

describe('storeStatusLabel', () => {
  it('abierto y tomando pedidos', () => {
    const result = storeStatusLabel({ open: true, acceptingOrders: true, minOrderAmountCents: 0 });
    expect(result.title).toBe('Tomando pedidos');
  });

  it('abierto pero pausado a mano — el detail aclara que el horario sigue abierto', () => {
    const result = storeStatusLabel({ open: true, acceptingOrders: false, minOrderAmountCents: 0 });
    expect(result.title).toBe('Pausado a mano');
    expect(result.detail).toContain('sigue abierto');
  });

  it('cerrado por horario, tomando pedidos — el detail dice que no hace falta pausar', () => {
    const result = storeStatusLabel({ open: false, acceptingOrders: true, minOrderAmountCents: 0 });
    expect(result.title).toBe('Cerrado por horario');
    expect(result.detail).toContain('no hace falta pausar');
  });

  it('cerrado por horario y pausado a mano — el detail aclara que reanudar solo no alcanza', () => {
    const result = storeStatusLabel({ open: false, acceptingOrders: false, minOrderAmountCents: 0 });
    expect(result.title).toBe('Cerrado por horario y pausado a mano');
    expect(result.detail).toContain('reanudar solo no alcanza');
  });
});

describe('StoreStatusCard', () => {
  it('muestra el título y, al tomar pedidos, un botón para pausar que refresca el estado al terminar', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    let pauseCalled = false;
    server.use(
      http.post('*/admin/orders/pause', () => {
        pauseCalled = true;
        mockStoreStatus({ open: true, acceptingOrders: false, minOrderAmountCents: 500000 });
        return HttpResponse.json({ ok: true });
      }),
    );

    renderCard();

    expect(await screen.findByText('Tomando pedidos')).toBeInTheDocument();
    const pauseButton = await screen.findByRole('button', { name: 'Pausar la toma de pedidos' });

    await act(async () => {
      pauseButton.click();
    });

    await waitFor(() => expect(pauseCalled).toBe(true));
    expect(await screen.findByText('Pausado a mano')).toBeInTheDocument();
  });

  it('muestra el error cuando pausar falla, y el botón vuelve a quedar habilitado', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    let resolvePause: (value: unknown) => void = () => {};
    const pausePromise = new Promise((resolve) => {
      resolvePause = resolve;
    });
    server.use(
      http.post('*/admin/orders/pause', async () => {
        await pausePromise;
        return HttpResponse.json({ message: 'No se pudo pausar la tienda' }, { status: 500 });
      }),
    );

    renderCard();
    const pauseButton = await screen.findByRole('button', { name: 'Pausar la toma de pedidos' });

    act(() => {
      pauseButton.click();
    });

    await waitFor(() => expect(pauseButton).toBeDisabled());

    act(() => {
      resolvePause(undefined);
    });

    expect(await screen.findByText('No se pudo pausar la tienda')).toBeInTheDocument();
    await waitFor(() => expect(pauseButton).not.toBeDisabled());
  });

  it('no muestra ninguna hora concreta — el bloque solo afirma lo que afirma el backend', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    const { container } = renderCard();

    await screen.findByText('Tomando pedidos');

    expect(container.textContent ?? '').not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('una sesión staff ve el estado pero no el control de pausar/reanudar', async () => {
    mockUseGateSession.mockReturnValue(sessionFor('staff'));
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });

    renderCard();

    expect(await screen.findByText('Tomando pedidos')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pausar|reanudar/i })).not.toBeInTheDocument();
  });
});
