import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { GeneralSettings } from './general-settings';
import type { StoreSettings } from '../../lib/config/types';

const TOKEN = 't0k3n';

function baseSettings(overrides: Partial<StoreSettings> = {}): StoreSettings {
  return {
    id: 1,
    acceptingOrders: true,
    minOrderAmountCents: 125000,
    reportDayCutoffHour: 4,
    timezone: 'America/Argentina/Buenos_Aires',
    ...overrides,
  };
}

function mockStoreSettings(settings: StoreSettings) {
  server.use(http.get('*/admin/store-settings', () => HttpResponse.json(settings)));
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
}

function renderSettings(queryClient: QueryClient = createQueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <GeneralSettings token={TOKEN} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GeneralSettings', () => {
  it('muestra el mínimo en es-AR y lo guarda en centavos', async () => {
    mockStoreSettings(baseSettings({ minOrderAmountCents: 125000 }));
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/store-settings', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(baseSettings({ minOrderAmountCents: 200050 }));
      }),
    );

    renderSettings();

    const amountInput = await screen.findByLabelText(/monto mínimo de pedido/i);
    expect(amountInput).toHaveValue('1.250,00');

    fireEvent.change(amountInput, { target: { value: '2.000,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toEqual({ minOrderAmountCents: 200050 });
  });

  it('muestra "sin mínimo" cuando es 0', async () => {
    mockStoreSettings(baseSettings({ minOrderAmountCents: 0 }));

    renderSettings();

    await screen.findByLabelText(/monto mínimo de pedido/i);
    expect(screen.getByText(/sin mínimo/i)).toBeInTheDocument();
  });

  it('rechaza un monto que no es un número', async () => {
    mockStoreSettings(baseSettings({ minOrderAmountCents: 125000 }));
    let patchCalled = false;
    server.use(
      http.patch('*/admin/store-settings', () => {
        patchCalled = true;
        return HttpResponse.json(baseSettings());
      }),
    );

    renderSettings();

    const amountInput = await screen.findByLabelText(/monto mínimo de pedido/i);
    fireEvent.change(amountInput, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(patchCalled).toBe(false);
  });

  it('muestra la zona horaria y la hora de corte sin poder editarlas', async () => {
    mockStoreSettings(
      baseSettings({ timezone: 'America/Argentina/Buenos_Aires', reportDayCutoffHour: 4 }),
    );

    renderSettings();

    await screen.findByLabelText(/monto mínimo de pedido/i);

    expect(screen.getByText(/America\/Argentina\/Buenos_Aires/)).toBeInTheDocument();
    expect(screen.getByText(/hora de corte.*4/i)).toBeInTheDocument();
    expect(screen.getByText(/reportes ya calculados/i)).toBeInTheDocument();

    // Ningún input/select del día comercial: ni zona horaria ni hora de
    // corte son editables desde esta pantalla (decisión del dueño — ver
    // Task 11).
    expect(screen.queryByLabelText(/zona horaria/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/hora de corte/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    // El único input de toda la pantalla es el del monto mínimo.
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });
});
