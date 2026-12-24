import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { KitchenHeader } from './kitchen-header';
import type { StoreStatus } from '../../lib/orders/types';

const TOKEN = 't0k3n';

/** `KitchenHeader` usa `useRouter()` para "Salir" — mismo límite que `session-gate.test.tsx`. */
const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

function mockStoreStatus(status: StoreStatus) {
  server.use(http.get('*/store/status', () => HttpResponse.json(status)));
}

function renderHeader(role: 'admin' | 'staff' | 'customer' | 'rider' = 'admin') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <KitchenHeader token={TOKEN} role={role} connection="connected" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  redirectSpy.mockClear();
  vi.useRealTimers();
});

describe('KitchenHeader', () => {
  it('muestra abierto y aceptando pedidos', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    renderHeader();

    expect(await screen.findByText('Abierto · Aceptando pedidos')).toBeInTheDocument();
  });

  it('distingue cerrado por horario de pausado a mano', async () => {
    mockStoreStatus({ open: false, acceptingOrders: false, minOrderAmountCents: 500000 });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <KitchenHeader token={TOKEN} role="admin" connection="connected" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Cerrado por horario')).toBeInTheDocument();

    mockStoreStatus({ open: true, acceptingOrders: false, minOrderAmountCents: 500000 });
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['store-status'] });
    });

    expect(await screen.findByText('Pausado a mano')).toBeInTheDocument();
  });

  it('pausa y reanuda la toma de pedidos', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    let pauseCalled = false;
    let resumeCalled = false;
    server.use(
      http.post('*/admin/orders/pause', () => {
        pauseCalled = true;
        mockStoreStatus({ open: true, acceptingOrders: false, minOrderAmountCents: 500000 });
        return HttpResponse.json({ ok: true });
      }),
      http.post('*/admin/orders/resume', () => {
        resumeCalled = true;
        mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
        return HttpResponse.json({ ok: true });
      }),
    );

    renderHeader();
    const pauseButton = await screen.findByRole('button', { name: 'Pausar' });

    await act(async () => {
      pauseButton.click();
    });
    await waitFor(() => expect(pauseCalled).toBe(true));

    const resumeButton = await screen.findByRole('button', { name: 'Reanudar' });
    expect(await screen.findByText('Pausado a mano')).toBeInTheDocument();

    await act(async () => {
      resumeButton.click();
    });
    await waitFor(() => expect(resumeCalled).toBe(true));
    expect(await screen.findByText('Abierto · Aceptando pedidos')).toBeInTheDocument();
  });

  it('staff no ve el botón de pausar', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    renderHeader('staff');
    expect(await screen.findByText('Abierto · Aceptando pedidos')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pausar|reanudar/i })).not.toBeInTheDocument();
  });

  it('no ofrece pausar/reanudar a un rol sin permiso', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    renderHeader('rider');
    await screen.findByText('Abierto · Aceptando pedidos');
    expect(screen.queryByRole('button', { name: 'Pausar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reanudar' })).not.toBeInTheDocument();
  });

  it('muestra el reloj y el indicador en vivo según la conexión', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <KitchenHeader token={TOKEN} role="admin" connection="connected" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('● En vivo')).toBeInTheDocument();
    expect(screen.queryByText('Sin conexión')).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider client={queryClient}>
        <KitchenHeader token={TOKEN} role="admin" connection="disconnected" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Sin conexión')).toBeInTheDocument();
    expect(screen.queryByText('● En vivo')).not.toBeInTheDocument();
  });

  it('el reloj se actualiza por segundo', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    vi.useFakeTimers({ now: new Date('2026-12-15T10:00:00.000Z') });
    try {
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })}
        >
          <KitchenHeader token={TOKEN} role="admin" connection="connected" />
        </QueryClientProvider>,
      );

      // El reloj no depende del `store-status` en vuelo: no hace falta
      // esperar ningún fetch para leer su valor inicial.
      const initial = screen.getByTestId('kitchen-clock').textContent;

      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      expect(screen.getByTestId('kitchen-clock').textContent).not.toBe(initial);
    } finally {
      vi.useRealTimers();
    }
  });

  it('"Salir" limpia la sesión y manda a /login', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    renderHeader();

    const exitButton = await screen.findByRole('button', { name: 'Salir' });
    exitButton.click();

    expect(redirectSpy).toHaveBeenCalledWith('/login');
  });

  /**
   * Revisión final (Minor, finding 5): antes de este fix, una falla de
   * `pauseOrders` era una promesa rechazada sin manejar — nada en pantalla,
   * contra la regla del proyecto de que "la falla queda a la vista". Prueba
   * el camino de error: el mensaje del backend aparece y el botón se
   * deshabilita mientras el pedido está en vuelo.
   */
  it('muestra un error inline si pausar falla, y deshabilita el botón mientras está en vuelo', async () => {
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

    renderHeader();
    const pauseButton = await screen.findByRole('button', { name: 'Pausar' });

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
});
