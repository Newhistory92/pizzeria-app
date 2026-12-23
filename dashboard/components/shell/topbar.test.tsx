import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../../test/msw/server';
import { Topbar } from './topbar';
import type { SessionUser } from '../../lib/auth/session';
import type { StoreStatus } from '../../lib/orders/types';

const TOKEN = 't0k3n';

const TEST_USER: SessionUser = { id: 'u1', email: 'ana@pizzeria.test', name: 'Ana Gómez', role: 'admin' };

function mockStoreStatus(status: StoreStatus) {
  server.use(http.get('*/store/status', () => HttpResponse.json(status)));
}

function mockStoreStatusError() {
  server.use(http.get('*/store/status', () => HttpResponse.json({ message: 'falló' }, { status: 500 })));
}

function renderTopbar() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <Topbar user={TEST_USER} token={TOKEN} />
    </QueryClientProvider>,
  );
}

describe('Topbar', () => {
  it('muestra "Local abierto" cuando el backend dice que está abierto', async () => {
    mockStoreStatus({ open: true, acceptingOrders: true, minOrderAmountCents: 500000 });
    renderTopbar();

    expect(await screen.findByText('Local abierto')).toBeInTheDocument();
  });

  it('muestra "Local cerrado" cuando el backend dice que está cerrado', async () => {
    mockStoreStatus({ open: false, acceptingOrders: false, minOrderAmountCents: 500000 });
    renderTopbar();

    expect(await screen.findByText('Local cerrado')).toBeInTheDocument();
  });

  it('mientras no sabe el estado no afirma ninguno de los dos', () => {
    // Nunca resuelve dentro de esta prueba: la consulta queda en loading.
    server.use(http.get('*/store/status', () => new Promise(() => {})));
    renderTopbar();

    expect(screen.queryByText('Local abierto')).not.toBeInTheDocument();
    expect(screen.queryByText('Local cerrado')).not.toBeInTheDocument();
  });

  it('si la consulta falla no afirma que está abierto', async () => {
    mockStoreStatusError();
    renderTopbar();

    await waitFor(() => expect(screen.queryByText('Local abierto')).not.toBeInTheDocument());
    expect(screen.queryByText('Local abierto')).not.toBeInTheDocument();
  });
});
