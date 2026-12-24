import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { HoursEditor } from './hours-editor';
import { BUSINESS_HOURS_KEY, STORE_STATUS_KEY } from '../../lib/config/use-config';
import type { BusinessHoursEntry } from '../../lib/config/types';

const TOKEN = 't0k3n';

function mockBusinessHours(entries: BusinessHoursEntry[]) {
  server.use(http.get('*/admin/business-hours', () => HttpResponse.json(entries)));
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
}

function renderEditor(queryClient: QueryClient = createQueryClient()) {
  const result = render(
    <QueryClientProvider client={queryClient}>
      <HoursEditor token={TOKEN} />
    </QueryClientProvider>,
  );
  return { queryClient, ...result };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HoursEditor', () => {
  it('no deja guardar mientras no se conoce el horario vigente', async () => {
    let putCalled = false;
    server.use(
      http.put('*/admin/business-hours', () => {
        putCalled = true;
        return HttpResponse.json([]);
      }),
    );

    // Fase 1: el GET queda colgado (nunca resuelve) — ni Guardar ni inputs
    // editables pueden aparecer sin saber todavía el horario vigente.
    server.use(http.get('*/admin/business-hours', () => new Promise(() => {})));
    const { unmount } = renderEditor();

    await waitFor(() => {
      expect(screen.getByText(/cargando/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/hora de apertura/i)).not.toBeInTheDocument();
    unmount();

    // Fase 2: el GET falla — se muestra el error y "Reintentar", pero sigue
    // sin haber ninguna forma de guardar.
    server.use(
      http.get('*/admin/business-hours', () =>
        HttpResponse.json({ message: 'No se pudo cargar el horario' }, { status: 500 }),
      ),
    );
    renderEditor();

    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo cargar/i);
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/hora de apertura/i)).not.toBeInTheDocument();

    expect(putCalled).toBe(false);
  });

  it('muestra el horario vigente, con los días sin fila como cerrados', async () => {
    mockBusinessHours([{ id: 'e1', dayOfWeek: 2, openTime: '19:30:00', closeTime: '00:30:00' }]);
    renderEditor();

    const openInput = await screen.findByLabelText('martes: hora de apertura');
    expect(openInput).toHaveValue('19:30');
    expect(screen.getByLabelText('martes: hora de cierre')).toHaveValue('00:30');

    expect(screen.getAllByText('Cerrado')).toHaveLength(6);
  });

  it('etiqueta las franjas que cruzan la medianoche', async () => {
    mockBusinessHours([{ id: 'e1', dayOfWeek: 2, openTime: '19:30:00', closeTime: '00:30:00' }]);
    renderEditor();

    await screen.findByLabelText('martes: hora de apertura');
    expect(screen.getByText(/cierra a las 00:30 del día siguiente.*miércoles/i)).toBeInTheDocument();
  });

  it('una franja que cierra al día siguiente fuera de la madrugada dice la hora y no "madrugada"', async () => {
    mockBusinessHours([{ id: 'e1', dayOfWeek: 2, openTime: '20:00:00', closeTime: '19:00:00' }]);
    renderEditor();

    await screen.findByLabelText('martes: hora de apertura');
    expect(screen.getByText(/cierra a las 19:00 del día siguiente/i)).toBeInTheDocument();
    expect(screen.queryByText(/madrugada/i)).not.toBeInTheDocument();
  });

  it('guarda solo los días abiertos', async () => {
    mockBusinessHours([{ id: 'e1', dayOfWeek: 2, openTime: '19:30:00', closeTime: '00:30:00' }]);
    let capturedBody: unknown = null;
    server.use(
      http.put('*/admin/business-hours', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json([]);
      }),
    );

    renderEditor();
    await screen.findByLabelText('martes: hora de apertura');

    fireEvent.click(screen.getByLabelText('lunes: abierto'));
    fireEvent.change(screen.getByLabelText('lunes: hora de apertura'), { target: { value: '20:00' } });
    fireEvent.change(screen.getByLabelText('lunes: hora de cierre'), { target: { value: '23:00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toEqual({
      hours: [
        { dayOfWeek: 1, openTime: '20:00', closeTime: '23:00' },
        { dayOfWeek: 2, openTime: '19:30', closeTime: '00:30' },
      ],
    });
  });

  it('rechaza cierre igual a apertura sin mandar nada', async () => {
    mockBusinessHours([]);
    let putCalled = false;
    server.use(
      http.put('*/admin/business-hours', () => {
        putCalled = true;
        return HttpResponse.json([]);
      }),
    );

    renderEditor();
    await screen.findByLabelText('lunes: abierto');

    fireEvent.click(screen.getByLabelText('lunes: abierto'));
    fireEvent.change(screen.getByLabelText('lunes: hora de apertura'), { target: { value: '20:00' } });
    fireEvent.change(screen.getByLabelText('lunes: hora de cierre'), { target: { value: '20:00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(
      await screen.findByText('La hora de cierre no puede ser igual a la de apertura'),
    ).toBeInTheDocument();
    expect(putCalled).toBe(false);
  });

  it('refresca el estado del local al guardar', async () => {
    mockBusinessHours([{ id: 'e1', dayOfWeek: 2, openTime: '19:30:00', closeTime: '23:00:00' }]);
    server.use(
      http.put('*/admin/business-hours', () =>
        HttpResponse.json([{ id: 'e1', dayOfWeek: 2, openTime: '19:30:00', closeTime: '23:00:00' }]),
      ),
    );

    const queryClient = createQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    renderEditor(queryClient);

    await screen.findByLabelText('martes: hora de apertura');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: STORE_STATUS_KEY }),
      ),
    );
  });

  describe('al remontar con caché vieja', () => {
    const OLD: BusinessHoursEntry[] = [
      { id: 'e1', dayOfWeek: 1, openTime: '19:00:00', closeTime: '23:00:00' },
      { id: 'e2', dayOfWeek: 2, openTime: '19:00:00', closeTime: '23:00:00' },
    ];
    const NEW: BusinessHoursEntry[] = [OLD[0], { ...OLD[1], openTime: '20:30:00' }];

    it('no deja editar ni guardar hasta confirmar el horario, y adopta el nuevo', async () => {
      let respond: () => void = () => {};
      server.use(
        http.get('*/admin/business-hours', async () => {
          await new Promise<void>((resolve) => {
            respond = resolve;
          });
          return HttpResponse.json(NEW);
        }),
      );
      const queryClient = createQueryClient();
      queryClient.setQueryData(BUSINESS_HOURS_KEY, OLD);
      renderEditor(queryClient);

      expect(screen.getByLabelText('martes: hora de apertura')).toHaveValue('19:00');
      expect(screen.getByLabelText('martes: hora de apertura')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

      await waitFor(() => {
        respond();
        expect(screen.getByLabelText('martes: hora de apertura')).toHaveValue('20:30');
      });
      expect(screen.getByLabelText('martes: hora de apertura')).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
      expect(screen.queryByText('Cambios sin guardar')).not.toBeInTheDocument();
    });

    it('si la confirmación falla sigue sin dejar guardar, y "Reintentar" la destraba', async () => {
      server.use(http.get('*/admin/business-hours', () => HttpResponse.json({ message: 'x' }, { status: 500 })));
      const queryClient = createQueryClient();
      queryClient.setQueryData(BUSINESS_HOURS_KEY, OLD);
      renderEditor(queryClient);

      expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo confirmar/i);
      expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

      mockBusinessHours(NEW);
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

      await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled());
      expect(screen.getByLabelText('martes: hora de apertura')).toHaveValue('20:30');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('con ediciones sin guardar conserva lo editado y toma lo nuevo en los días sin tocar', async () => {
      mockBusinessHours(OLD);
      const { queryClient } = renderEditor();
      await screen.findByLabelText('lunes: hora de apertura');
      fireEvent.change(screen.getByLabelText('lunes: hora de apertura'), { target: { value: '18:00' } });

      mockBusinessHours(NEW);
      await act(() => queryClient.invalidateQueries({ queryKey: BUSINESS_HOURS_KEY }));

      await waitFor(() => expect(screen.getByLabelText('martes: hora de apertura')).toHaveValue('20:30'));
      expect(screen.getByLabelText('lunes: hora de apertura')).toHaveValue('18:00');
      expect(screen.getByText('Cambios sin guardar')).toBeInTheDocument();
    });

    it('un guardado exitoso escribe la respuesta en la caché', async () => {
      mockBusinessHours(OLD);
      const { queryClient } = renderEditor();
      await screen.findByLabelText('martes: hora de apertura');

      // El refetch posterior queda colgado: lo que se ve en la caché sólo
      // puede venir de la respuesta del PUT.
      server.use(
        http.get('*/admin/business-hours', () => new Promise(() => {})),
        http.put('*/admin/business-hours', () => HttpResponse.json(NEW)),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

      await waitFor(() => expect(queryClient.getQueryData(BUSINESS_HOURS_KEY)).toEqual(NEW));
      expect(screen.getByLabelText('martes: hora de apertura')).toHaveValue('20:30');
    });
  });
});
