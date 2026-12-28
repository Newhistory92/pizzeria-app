import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse, delay } from 'msw';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { Session, Role } from '../../../lib/auth/session';
import type { FinanceReport, FinanceSeries, FinanceSeriesDay } from '../../../lib/finance/types';
import FinanzasPage from './page';

// Mismo motivo que el resto de los tests del dominio de finanzas: `apiFetch`
// necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

const TOKEN = 't0k3n';

function aSession(role: Role): Session {
  return {
    accessToken: TOKEN,
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: 'ana@pizzeria.com', name: 'Ana', role },
  };
}

function ventas(totalCents: number, pedidos: number) {
  return {
    subtotalCents: totalCents,
    deliveryFeeCents: 0,
    discountTotalCents: 0,
    totalCents,
    pedidos,
  };
}

/** Reporte de prueba, con `margenCents` configurable — mismo default que `summary-tab.test.tsx`. */
function reporte(overrides: Partial<FinanceReport> = {}, margenCents = 62_400_00): FinanceReport {
  return {
    period: { kind: 'daily', from: '2026-12-22', to: '2026-12-22' },
    ventas: ventas(184_250_00, 47),
    comisionCents: 0,
    comisionSinDato: 0,
    reembolsosCents: 0,
    costoInsumosCents: 78_900_00,
    costoInsumosSinDato: 0,
    pedidosSinConsumo: 0,
    mermaCents: 0,
    gastosCents: 20_000_00,
    gastosPorCategoria: [{ category: 'servicios', amountCents: 20_000_00 }],
    descuentosPorCausa: [],
    comprasCents: 0,
    margenCents,
    previous: {
      period: { kind: 'daily', from: '2026-12-21', to: '2026-12-21' },
      ventas: ventas(170_000_00, 42),
      comisionCents: 0,
      comisionSinDato: 0,
      reembolsosCents: 0,
      costoInsumosCents: 77_000_00,
      costoInsumosSinDato: 0,
      pedidosSinConsumo: 0,
      mermaCents: 0,
      gastosCents: 18_000_00,
      gastosPorCategoria: [{ category: 'servicios', amountCents: 18_000_00 }],
      descuentosPorCausa: [],
      comprasCents: 0,
      margenCents: 55_500_00,
    },
    ...overrides,
  };
}

function diaSerie(overrides: Partial<FinanceSeriesDay> = {}): FinanceSeriesDay {
  return {
    date: '2026-12-22',
    ventasCents: 184_250_00,
    costosCents: 78_900_00,
    margenCents: 62_400_00,
    tieneGastos: true,
    ...overrides,
  };
}

function serie(currentBusinessDate: string, days: FinanceSeriesDay[] = [diaSerie()]): FinanceSeries {
  return { days, currentBusinessDate };
}

/** Mockea `/admin/finance/series` con una respuesta fija, sin importar `from`/`to`. */
function mockSeries(response: FinanceSeries) {
  server.use(http.get('*/admin/finance/series', () => HttpResponse.json(response)));
}

/** Mockea `/admin/finance/report`, devolviendo lo que indique `responseFor(period, date)`. `'error'` responde 500. */
function mockReport(responseFor: (period: string, date: string) => FinanceReport | 'error') {
  const spy = vi.fn();
  server.use(
    http.get('*/admin/finance/report', ({ request }) => {
      const url = new URL(request.url);
      const period = url.searchParams.get('period') ?? '';
      const date = url.searchParams.get('date') ?? '';
      spy(period, date);
      const result = responseFor(period, date);
      if (result === 'error') {
        return HttpResponse.json({ message: 'boom' }, { status: 500 });
      }
      return HttpResponse.json(result);
    }),
  );
  return spy;
}

function mockExpenses(expenses: unknown[] = []) {
  server.use(http.get('*/admin/finance/expenses', () => HttpResponse.json(expenses)));
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <FinanzasPage />
      </SessionGate>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
  mockExpenses([]);
});

afterEach(() => {
  clearSession();
});

describe('/finanzas', () => {
  it('un staff ve "No tenés permiso", nunca el margen', async () => {
    saveSession(aSession('staff'));
    const reportSpy = mockReport(() => reporte());
    mockSeries(serie('2026-12-23'));

    renderPage();

    expect(await screen.findByText(/no tenés permiso/i)).toBeInTheDocument();
    expect(screen.queryByText(/margen/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Finanzas' })).not.toBeInTheDocument();

    // Le da tiempo a cualquier llamado que pudiera haber quedado en vuelo.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reportSpy).not.toHaveBeenCalled();
  });

  it('arranca en la pestaña Resumen y en el período "Ayer"', async () => {
    saveSession(aSession('admin'));
    mockSeries(serie('2026-12-23'));
    mockReport(() => reporte());

    renderPage();

    const resumenTab = await screen.findByRole('tab', { name: 'Resumen' });
    expect(resumenTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Detalle' })).toHaveAttribute('aria-selected', 'false');

    const ayerOption = screen.getByRole('radio', { name: 'Ayer' });
    expect(ayerOption).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Semana' })).toHaveAttribute('aria-checked', 'false');
  });

  it('cambiar de pestaña no dispara una segunda llamada al reporte', async () => {
    // La pantalla arranca `seriesRange` con el reloj del navegador (ver el
    // comentario grande de `page.tsx` sobre el chicken-and-egg de
    // `currentBusinessDate`) y lo corrige en cuanto el servidor contesta con
    // el día comercial real. Si el reloj real del test runner no coincide
    // con el `currentBusinessDate` fijo de este fixture ('2026-12-23'), esa
    // corrección dispara un refetch de la serie — y, de paso, un refetch del
    // reporte por el ciclo enabled→disabled→enabled del query (ver abajo) —
    // antes de que el test llegue a cambiar de pestaña, rompiendo la cuenta
    // que este test quiere verificar. Fijar el reloj evita esa corrección y
    // deja el escenario en el caso común que el test realmente ejercita.
    vi.useFakeTimers({ now: new Date('2026-12-23T12:00:00.000Z') });
    try {
      saveSession(aSession('admin'));
      mockSeries(serie('2026-12-23'));
      const reportSpy = mockReport(() => reporte());

      renderPage();

      await vi.waitFor(() => expect(screen.getByText('$ 62.400')).toBeInTheDocument());
      expect(reportSpy).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('tab', { name: 'Detalle' }));
      await vi.waitFor(() => expect(screen.getByText('Cómo se arma el margen')).toBeInTheDocument());

      fireEvent.click(screen.getByRole('tab', { name: 'Resumen' }));
      await vi.waitFor(() => expect(screen.getByText('$ 62.400')).toBeInTheDocument());

      expect(reportSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cambiar de período pide el reporte de ese período', async () => {
    saveSession(aSession('admin'));
    mockSeries(serie('2026-12-23'));
    const reportSpy = mockReport((period) =>
      period === 'weekly' ? reporte({}, 99_900_00) : reporte({}, 62_400_00),
    );

    renderPage();

    await screen.findByText('$ 62.400');
    expect(reportSpy).toHaveBeenCalledWith('daily', expect.any(String));
    expect(reportSpy).not.toHaveBeenCalledWith('weekly', expect.any(String));

    fireEvent.click(screen.getByRole('radio', { name: 'Semana' }));

    await screen.findByText('$ 99.900');
    expect(reportSpy).toHaveBeenCalledWith('weekly', expect.any(String));
    // El margen de "Ayer" ya no debería seguir en pantalla.
    expect(screen.queryByText('$ 62.400')).not.toBeInTheDocument();
  });

  it('mientras carga no muestra un margen en cero', async () => {
    saveSession(aSession('admin'));
    server.use(
      http.get('*/admin/finance/series', async () => {
        await delay('infinite');
        return HttpResponse.json(serie('2026-12-23'));
      }),
    );
    mockReport(() => reporte());

    renderPage();

    expect(await screen.findByText(/cargando/i)).toBeInTheDocument();
    expect(screen.queryByText('$ 0')).not.toBeInTheDocument();
    expect(screen.queryByText(/^\$ /)).not.toBeInTheDocument();
  });

  it('si el reporte falla lo dice, y no muestra números viejos como si fueran de este período', async () => {
    saveSession(aSession('admin'));
    mockSeries(serie('2026-12-23'));
    mockReport((period) => (period === 'weekly' ? 'error' : reporte({}, 62_400_00)));

    renderPage();

    await screen.findByText('$ 62.400');

    fireEvent.click(screen.getByRole('radio', { name: 'Semana' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('$ 62.400')).not.toBeInTheDocument());
  });

  // Important finding 3 (reviewer): alta, edición y borrado de un gasto
  // desde la pantalla, incluyendo un DELETE que falla.
  describe('alta, edición y borrado de un gasto', () => {
    function unGasto(overrides: Record<string, unknown> = {}) {
      return {
        id: 'expense-1',
        category: 'alquiler',
        amountCents: 50_000,
        description: 'Alquiler de enero',
        date: '2026-12-22',
        ...overrides,
      };
    }

    it('permite cargar un gasto nuevo desde el botón global', async () => {
      saveSession(aSession('admin'));
      mockSeries(serie('2026-12-23'));
      mockReport(() => reporte());
      mockExpenses([]);

      let createdBody: unknown = null;
      server.use(
        http.post('*/admin/finance/expenses', async ({ request }) => {
          createdBody = await request.json();
          return HttpResponse.json({ id: 'new-1', ...(createdBody as object) });
        }),
      );

      renderPage();

      await screen.findByText('$ 62.400');
      fireEvent.click(screen.getByRole('button', { name: 'Cargar gasto' }));

      fireEvent.change(await screen.findByLabelText('Monto'), { target: { value: '500' } });
      fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Factura de luz' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(createdBody).toMatchObject({ amountCents: 50_000, description: 'Factura de luz' });
    });

    it('permite editar un gasto existente desde la lista de Detalle', async () => {
      saveSession(aSession('admin'));
      mockSeries(serie('2026-12-23'));
      mockReport(() => reporte());
      mockExpenses([unGasto()]);

      let patchedBody: unknown = null;
      server.use(
        http.patch('*/admin/finance/expenses/:id', async ({ request }) => {
          patchedBody = await request.json();
          return HttpResponse.json({ ...unGasto(), ...(patchedBody as object) });
        }),
      );

      renderPage();
      fireEvent.click(await screen.findByRole('tab', { name: 'Detalle' }));

      fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
      fireEvent.change(await screen.findByLabelText('Descripción'), {
        target: { value: 'Alquiler actualizado' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(patchedBody).toMatchObject({ description: 'Alquiler actualizado' });
    });

    it('permite borrar un gasto existente', async () => {
      saveSession(aSession('admin'));
      mockSeries(serie('2026-12-23'));
      mockReport(() => reporte());
      mockExpenses([unGasto()]);
      server.use(http.delete('*/admin/finance/expenses/:id', () => HttpResponse.json({ ok: true })));

      renderPage();
      fireEvent.click(await screen.findByRole('tab', { name: 'Detalle' }));
      await screen.findByText(/Alquiler de enero/);

      fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
      // Tras la baja, el refetch de la lista (disparado por la invalidación
      // por prefijo de `useExpenseMutations`) trae la ventana ya sin el
      // gasto borrado.
      mockExpenses([]);
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar eliminación' }));

      await waitFor(() => expect(screen.queryByText(/Alquiler de enero/)).not.toBeInTheDocument());
      expect(await screen.findByText(/no hay gastos cargados/i)).toBeInTheDocument();
    });

    it('un DELETE que falla muestra el error y no deja duplicar el pedido', async () => {
      saveSession(aSession('admin'));
      mockSeries(serie('2026-12-23'));
      mockReport(() => reporte());
      mockExpenses([unGasto()]);

      let deleteCalls = 0;
      server.use(
        http.delete('*/admin/finance/expenses/:id', async () => {
          deleteCalls += 1;
          await delay(20);
          return HttpResponse.json({ message: 'boom' }, { status: 500 });
        }),
      );

      renderPage();
      fireEvent.click(await screen.findByRole('tab', { name: 'Detalle' }));
      await screen.findByText(/Alquiler de enero/);

      fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
      const confirmButton = screen.getByRole('button', { name: 'Confirmar eliminación' });
      fireEvent.click(confirmButton);

      // Mientras el DELETE está en vuelo, el botón de confirmar queda
      // deshabilitado: un doble click no dispara un segundo DELETE.
      await waitFor(() => expect(confirmButton).toBeDisabled());

      expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo eliminar/i);
      // El gasto sigue en la lista: un DELETE fallido no lo da de baja en silencio.
      expect(screen.getByText(/Alquiler de enero/)).toBeInTheDocument();
      expect(deleteCalls).toBe(1);
    });
  });
});
