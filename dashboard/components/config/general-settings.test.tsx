import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { GeneralSettings } from './general-settings';
import { STORE_SETTINGS_KEY } from '../../lib/config/use-config';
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

  describe('al remontar con caché vieja', () => {
    const amount = () => screen.getByLabelText(/monto mínimo de pedido/i);

    it('no deja editar ni guardar hasta confirmar el valor, y adopta el nuevo', async () => {
      let respond: () => void = () => {};
      server.use(
        http.get('*/admin/store-settings', async () => {
          await new Promise<void>((resolve) => {
            respond = resolve;
          });
          return HttpResponse.json(baseSettings({ minOrderAmountCents: 300000 }));
        }),
      );
      const queryClient = createQueryClient();
      queryClient.setQueryData(STORE_SETTINGS_KEY, baseSettings());
      renderSettings(queryClient);

      expect(amount()).toHaveValue('1.250,00');
      expect(amount()).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

      await waitFor(() => {
        respond();
        expect(amount()).toHaveValue('3.000,00');
      });
      expect(amount()).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
    });

    it('si la confirmación falla no deja guardar y ofrece reintentar', async () => {
      server.use(http.get('*/admin/store-settings', () => HttpResponse.json({ message: 'x' }, { status: 500 })));
      const queryClient = createQueryClient();
      queryClient.setQueryData(STORE_SETTINGS_KEY, baseSettings());
      renderSettings(queryClient);

      expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo confirmar/i);
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

      mockStoreSettings(baseSettings({ minOrderAmountCents: 300000 }));
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled());
      expect(amount()).toHaveValue('3.000,00');
    });

    it('un refetch no pisa una edición sin guardar', async () => {
      mockStoreSettings(baseSettings());
      const queryClient = createQueryClient();
      renderSettings(queryClient);
      await screen.findByLabelText(/monto mínimo de pedido/i);
      fireEvent.change(amount(), { target: { value: '2.000,00' } });

      mockStoreSettings(baseSettings({ minOrderAmountCents: 300000, timezone: 'UTC' }));
      await act(() => queryClient.invalidateQueries({ queryKey: STORE_SETTINGS_KEY }));

      await screen.findByText(/zona horaria: UTC/i);
      expect(amount()).toHaveValue('2.000,00');
      expect(screen.getByText('Cambios sin guardar')).toBeInTheDocument();
    });

    it('un guardado exitoso escribe la respuesta en la caché', async () => {
      mockStoreSettings(baseSettings());
      const queryClient = createQueryClient();
      renderSettings(queryClient);
      await screen.findByLabelText(/monto mínimo de pedido/i);

      const saved = baseSettings({ minOrderAmountCents: 200000 });
      server.use(
        http.get('*/admin/store-settings', () => new Promise(() => {})),
        http.patch('*/admin/store-settings', () => HttpResponse.json(saved)),
      );
      fireEvent.change(amount(), { target: { value: '2000' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

      await waitFor(() => expect(queryClient.getQueryData(STORE_SETTINGS_KEY)).toEqual(saved));
      expect(amount()).toHaveValue('2.000,00');
    });
  });
});
