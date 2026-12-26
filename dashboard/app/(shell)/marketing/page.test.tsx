import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { Session, Role } from '../../../lib/auth/session';
import type { MarketingSummary, MarketingSummaryRow } from '../../../lib/marketing/types';
import { reportDateFor } from '../../../lib/marketing/period';
import { PROMOTIONS_KEY } from '../../../lib/marketing/use-marketing';
import MarketingPage from './page';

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

function summaryRow(overrides: Partial<MarketingSummaryRow> = {}): MarketingSummaryRow {
  return {
    kind: 'promotion',
    sourceId: 'promo-1',
    name: 'Promo Uno',
    active: true,
    resignedCents: 1000,
    orderCount: 3,
    lifetimeUsed: null,
    usageLimitTotal: null,
    ...overrides,
  };
}

function buildSummary(overrides: Partial<MarketingSummary> = {}): MarketingSummary {
  return {
    period: { kind: 'daily', from: '2026-03-09', to: '2026-03-09' },
    currentBusinessDate: '2026-03-10',
    rows: [],
    combos: null,
    totalResignedCents: 0,
    ...overrides,
  };
}

function promotionDto(overrides: Record<string, unknown> = {}) {
  return {
    id: 'promo-1',
    name: 'Promo Uno',
    discountType: 'percent',
    discountPercent: 50,
    discountAmountCents: null,
    daysOfWeek: [2],
    startTime: '00:00',
    endTime: '23:59',
    active: true,
    ...overrides,
  };
}

/** Listas vacías por defecto para los cuatro ABM — se pisan con `server.use` cuando a un test le importa su contenido. */
function mockEmptyLists() {
  server.use(
    http.get('*/promotions-admin/promotions', () => HttpResponse.json([])),
    http.get('*/promotions-admin/coupons', () => HttpResponse.json([])),
    http.get('*/admin/combos', () => HttpResponse.json([])),
    http.get('*/promotions-admin/rewards', () => HttpResponse.json([])),
  );
}

/** Mockea el resumen con un `currentBusinessDate` fijo, sin importar `period`/`date` pedidos. */
function mockSummary(summary: MarketingSummary) {
  server.use(http.get('*/admin/marketing/summary', () => HttpResponse.json(summary)));
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <MarketingPage />
      </SessionGate>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
  mockEmptyLists();
});

afterEach(() => {
  clearSession();
  vi.useRealTimers();
});

describe('/marketing', () => {
  it('un usuario sin rol admin no ve la pantalla', async () => {
    saveSession(aSession('staff'));
    const summarySpy = vi.fn();
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summarySpy();
        return HttpResponse.json(buildSummary());
      }),
    );

    renderPage();

    expect(await screen.findByText(/no tenés permiso/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Marketing' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    // Le da tiempo a cualquier llamado que pudiera haber quedado en vuelo.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(summarySpy).not.toHaveBeenCalled();
  });

  it('abre en la pestaña Cómo van, con el período en ayer', async () => {
    saveSession(aSession('admin'));
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(buildSummary());
      }),
    );

    renderPage();

    const comoVanTab = await screen.findByRole('tab', { name: 'Cómo van' });
    expect(comoVanTab).toHaveAttribute('aria-selected', 'true');

    const cargaTab = screen.getByRole('tab', { name: 'Carga' });
    expect(cargaTab).toHaveAttribute('aria-selected', 'false');

    const ayerButton = await screen.findByRole('button', { name: 'Ayer' });
    expect(ayerButton).toHaveAttribute('aria-pressed', 'true');

    // Espera a que termine también la segunda pata de la cadena del día
    // comercial (ver el test dedicado más abajo) — así ningún fetch queda
    // en vuelo filtrándose hacia el test siguiente.
    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
  });

  it('la primera consulta va sin date y las siguientes usan el currentBusinessDate del servidor', async () => {
    saveSession(aSession('admin'));
    const requests: Array<{ period: string | null; date: string | null }> = [];
    server.use(
      http.get('*/admin/marketing/summary', ({ request }) => {
        const url = new URL(request.url);
        requests.push({ period: url.searchParams.get('period'), date: url.searchParams.get('date') });
        return HttpResponse.json(buildSummary());
      }),
    );

    renderPage();

    await waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(2));

    expect(requests[0]).toEqual({ period: 'daily', date: null });
    const expectedYesterday = reportDateFor('ayer', '2026-03-10');
    expect(requests[1]).toEqual({ period: 'daily', date: expectedYesterday });
  });

  it('no usa el reloj del browser para elegir el día', async () => {
    // Reloj fijado bien lejos del `currentBusinessDate` que devuelve el
    // mock del servidor — si el componente usara `new Date()`/`Date.now()`
    // en algún lado para decidir qué día es, el `date` pedido reflejaría
    // este año (2030), nunca el día anterior al 2026-03-10 del servidor.
    // Se fija el reloj ANTES de crear la sesión (y `SessionGate` usa
    // `Date.now()` para decidir si venció): así `expiresAt` queda calculado
    // sobre el mismo reloj falso y la sesión no aparece ya vencida.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-05-05T12:00:00Z'));
    saveSession(aSession('admin'));

    const requests: Array<string | null> = [];
    server.use(
      http.get('*/admin/marketing/summary', ({ request }) => {
        const url = new URL(request.url);
        requests.push(url.searchParams.get('date'));
        return HttpResponse.json(buildSummary({ currentBusinessDate: '2026-03-10' }));
      }),
    );

    renderPage();

    await waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(2));

    const expectedYesterday = reportDateFor('ayer', '2026-03-10');
    expect(expectedYesterday).toBe('2026-03-09');
    expect(requests[1]).toBe('2026-03-09');
    // Ninguno de los dos pedidos pudo haber salido del reloj falso (2030).
    expect(requests.some((date) => date?.startsWith('2030'))).toBe(false);
  });

  it('cambiar de pestaña no vuelve a pedir el resumen', async () => {
    saveSession(aSession('admin'));
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(buildSummary());
      }),
    );

    renderPage();

    // Espera a que termine la cadena de dos consultas (bootstrap + 'ayer').
    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
    const callsAfterBootstrap = summaryCalls;

    fireEvent.click(screen.getByRole('tab', { name: 'Carga' }));
    await screen.findByRole('button', { name: 'Nueva promoción' });

    fireEvent.click(screen.getByRole('tab', { name: 'Cómo van' }));
    await screen.findByRole('button', { name: 'Ayer' });

    fireEvent.click(screen.getByRole('tab', { name: 'Carga' }));
    await screen.findByRole('button', { name: 'Nueva promoción' });

    // Deja pasar un instante por si quedó algo en vuelo.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(summaryCalls).toBe(callsAfterBootstrap);
  });

  it('remonta el editor en cada apertura', async () => {
    saveSession(aSession('admin'));
    mockSummary(buildSummary());

    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Carga' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Nueva promoción' }));

    const nameInput = await screen.findByLabelText('Nombre');
    expect(nameInput).toHaveValue('');

    fireEvent.change(nameInput, { target: { value: 'Promo temporal sin guardar' } });
    expect(screen.getByLabelText('Nombre')).toHaveValue('Promo temporal sin guardar');

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(await screen.findByRole('button', { name: 'Nueva promoción' }));

    const reopenedNameInput = await screen.findByLabelText('Nombre');
    expect(reopenedNameInput).toHaveValue('');
  });

  it('remonta el editor al pasar directamente de una entidad a otra', async () => {
    saveSession(aSession('admin'));
    const rows = [
      summaryRow({ sourceId: 'promo-1', name: 'Promo Uno' }),
      summaryRow({ sourceId: 'promo-2', name: 'Promo Dos' }),
    ];
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(buildSummary({ rows }));
      }),
      http.get('*/promotions-admin/promotions', () =>
        HttpResponse.json([
          promotionDto({ id: 'promo-1', name: 'Promo Uno' }),
          promotionDto({ id: 'promo-2', name: 'Promo Dos' }),
        ]),
      ),
    );

    renderPage();

    // Espera a que termine la cadena del día comercial (las dos consultas)
    // ANTES de tocar la tabla: `summaryQuery.data` queda `undefined` un
    // instante al cambiar de clave de query (bootstrap `''` -> fecha real),
    // lo que remonta `PerformanceTab`/`DiscountTable` — clickear una fila
    // obtenida antes de eso agarraría un nodo ya desmontado.
    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
    await screen.findByText('Promo Uno');

    fireEvent.click(screen.getByText('Promo Uno'));

    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveValue('Promo Uno'));

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Promo Uno MODIFICADA SIN GUARDAR' } });

    fireEvent.click(screen.getByText('Promo Dos'));

    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveValue('Promo Dos'));
  });

  it('no abre en modo alta mientras la lista de la entidad todavía no cargó', async () => {
    saveSession(aSession('admin'));
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(buildSummary({ rows: [summaryRow({ sourceId: 'promo-1', name: 'Promo Uno' })] }));
      }),
    );

    let resolvePromotions: (value: unknown[]) => void = () => {};
    const promotionsPromise = new Promise<unknown[]>((resolve) => {
      resolvePromotions = resolve;
    });
    server.use(
      http.get('*/promotions-admin/promotions', async () => {
        const list = await promotionsPromise;
        return HttpResponse.json(list);
      }),
    );

    renderPage();

    // Espera a que la cadena del día comercial termine (ver el mismo
    // comentario en el test de "remontar al pasar de una entidad a otra")
    // antes de clickear la fila, para no agarrar un nodo ya desmontado.
    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
    fireEvent.click(await screen.findByText('Promo Uno'));

    // Mientras la lista de promociones sigue en vuelo, el editor NUNCA se
    // abre en modo alta (ver el comentario de `lookupEditorEntity`) — se
    // ve un overlay de carga en su lugar, y "Nueva promoción"/el campo
    // "Nombre" (que un alta mostraría de entrada) no aparecen.
    await screen.findByText('Cargando…');
    expect(screen.queryByText('Nueva promoción')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument();

    resolvePromotions([promotionDto({ id: 'promo-1', name: 'Promo Uno' })]);

    // Apenas la lista resuelve con la entidad real, el editor se monta en
    // modo EDICIÓN con sus datos reales — nunca quedó, ni por un instante
    // visible, mostrando el formulario de alta.
    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveValue('Promo Uno'));
    expect(screen.getByText('Editar promoción')).toBeInTheDocument();
  });

  it('no abre en modo alta si la lista de la entidad falló al cargar', async () => {
    saveSession(aSession('admin'));
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(buildSummary({ rows: [summaryRow({ sourceId: 'promo-1', name: 'Promo Uno' })] }));
      }),
      http.get('*/promotions-admin/promotions', () => HttpResponse.json({ message: 'error' }, { status: 500 })),
    );

    renderPage();

    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
    fireEvent.click(await screen.findByText('Promo Uno'));

    // La lista falló (500): nunca se cae a "alta" por no encontrar el id
    // — se ve un error explícito, con forma de cerrar, y "Nueva
    // promoción"/el campo "Nombre" jamás aparecen.
    const errorOverlay = await screen.findByRole('alert');
    expect(errorOverlay).toHaveTextContent(/no se pudo cargar/i);
    expect(screen.queryByText('Nueva promoción')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  // Finding 2 (revisión final del branch completo): un refetch EN SEGUNDO
  // PLANO que falla (`isError: true`) mientras `query.data` sigue teniendo
  // la respuesta exitosa anterior NO puede destruir un editor ya abierto
  // con algo tipeado sin guardar — la entidad sigue ahí, en `data`, aunque
  // la query también esté en `error` por encima.
  it('un refetch de fondo fallido no reemplaza el editor abierto por el overlay de error (la entidad sigue en `data`)', async () => {
    saveSession(aSession('admin'));
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(buildSummary({ rows: [summaryRow({ sourceId: 'promo-1', name: 'Promo Uno' })] }));
      }),
      http.get('*/promotions-admin/promotions', () =>
        HttpResponse.json([promotionDto({ id: 'promo-1', name: 'Promo Uno' })]),
      ),
    );

    const { queryClient } = renderPage();

    // Espera a que termine la cadena del día comercial (mismo motivo que en
    // los otros tests de este archivo) antes de clickear la fila.
    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
    fireEvent.click(await screen.findByText('Promo Uno'));

    const nameInput = await screen.findByLabelText('Nombre');
    await waitFor(() => expect(nameInput).toHaveValue('Promo Uno'));

    fireEvent.change(nameInput, { target: { value: 'Promo Uno SIN GUARDAR TODAVÍA' } });

    // Ahora la lista de promociones falla — pero sólo en el REFETCH, nunca
    // reemplazando el `data` ya resuelto en la caché de React Query (v5
    // conserva `data` ante un refetch fallido, nunca lo vacía).
    server.use(
      http.get('*/promotions-admin/promotions', () =>
        HttpResponse.json({ message: 'falló el refetch' }, { status: 500 }),
      ),
    );

    await act(async () => {
      await queryClient.refetchQueries({ queryKey: PROMOTIONS_KEY });
    });

    // El editor real sigue montado, con lo tipeado intacto — nunca el
    // overlay de error, y nunca el formulario de alta vacío.
    expect(screen.getByLabelText('Nombre')).toHaveValue('Promo Uno SIN GUARDAR TODAVÍA');
    expect(screen.getByText('Editar promoción')).toBeInTheDocument();
    expect(screen.queryByText(/no se pudo cargar esta entidad/i)).not.toBeInTheDocument();
  });

  // Finding 3 (revisión final del branch completo): con `retry: false` en
  // el `QueryClient`, una consulta de resumen fallida no puede dejar al
  // admin sin ningún control para volver a otro período, ni para
  // reintentar el mismo — el selector tiene que seguir montado y
  // clickeable, y tiene que haber un "Reintentar" visible.
  it('una consulta de resumen fallida no deja sin forma de volver: el selector y "Reintentar" siguen ahí', async () => {
    saveSession(aSession('admin'));
    server.use(http.get('*/admin/marketing/summary', () => HttpResponse.json({ message: 'error' }, { status: 500 })));

    renderPage();

    const errorMsg = await screen.findByRole('alert');
    expect(errorMsg).toHaveTextContent(/no se pudo cargar el resumen/i);

    // El selector de período sigue montado y clickeable pese al error.
    expect(screen.getByRole('button', { name: 'Ayer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Semana' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mes' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Semana' }));
    // Cambiar de período dispara una consulta NUEVA (otra clave) — sigue
    // fallando (mismo mock), pero el selector nunca desaparece.
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Semana' })).toHaveAttribute('aria-pressed', 'true');

    // "Reintentar" también está disponible y es clickeable.
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Ayer' })).toBeInTheDocument();
  });

  // Finding 5 (revisión final del branch completo): las filas de la
  // sección de combos de "Cómo van" no eran clickeables — a diferencia de
  // las otras tres entidades, tocar una fila de combo no abría ningún
  // editor.
  it('clickear una fila de combo en "Cómo van" abre el editor de ese combo', async () => {
    saveSession(aSession('admin'));
    let summaryCalls = 0;
    server.use(
      http.get('*/admin/marketing/summary', () => {
        summaryCalls += 1;
        return HttpResponse.json(
          buildSummary({
            combos: [{ comboId: 'combo-1', name: 'Combo Familiar', active: true, unitsSold: 3, revenueCents: 10_000 }],
          }),
        );
      }),
      http.get('*/admin/combos', () =>
        HttpResponse.json([{ id: 'combo-1', name: 'Combo Familiar', priceCents: 15_000, active: true, items: [] }]),
      ),
    );

    renderPage();

    // Espera a que termine la cadena del día comercial (mismo motivo que en
    // los tests de arriba) antes de clickear, para no agarrar un nodo que la
    // remontada por cambio de queryKey ya desmontó.
    await waitFor(() => expect(summaryCalls).toBeGreaterThanOrEqual(2));
    fireEvent.click(await screen.findByText('Combo Familiar'));

    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveValue('Combo Familiar'));
    expect(screen.getByText('Editar combo')).toBeInTheDocument();
  });
});
