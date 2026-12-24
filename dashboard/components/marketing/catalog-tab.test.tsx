import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { CatalogTab } from './catalog-tab';

// Mismo motivo que `ingredient-panel.test.tsx`: `apiFetch` necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function mockLists(
  overrides: {
    promotions?: unknown[];
    coupons?: unknown[];
    combos?: unknown[];
    rewards?: unknown[];
  } = {},
) {
  server.use(
    http.get('*/promotions-admin/promotions', () => HttpResponse.json(overrides.promotions ?? [])),
    http.get('*/promotions-admin/coupons', () => HttpResponse.json(overrides.coupons ?? [])),
    http.get('*/admin/combos', () => HttpResponse.json(overrides.combos ?? [])),
    http.get('*/promotions-admin/rewards', () => HttpResponse.json(overrides.rewards ?? [])),
  );
}

function promotion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'promo-1',
    name: '2x1 martes',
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

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: 'coupon-1',
    code: 'BIENVENIDA10',
    discountType: 'percent',
    discountPercent: 10,
    discountAmountCents: null,
    maxDiscountAmountCents: null,
    minOrderAmountCents: 0,
    usageLimitPerUser: null,
    usageLimitTotal: null,
    validFrom: null,
    validTo: null,
    active: true,
    ...overrides,
  };
}

function combo(overrides: Record<string, unknown> = {}) {
  return {
    id: 'combo-1',
    name: 'Combo familiar',
    priceCents: 10_000_00,
    active: true,
    items: [],
    ...overrides,
  };
}

function reward(overrides: Record<string, unknown> = {}) {
  return {
    id: 'reward-1',
    name: 'Pizza gratis',
    stampsRequired: 10,
    description: 'Juntá 10 sellos',
    productId: null,
    sizeId: null,
    crustId: null,
    active: true,
    ...overrides,
  };
}

function renderTab(onOpenEditor = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CatalogTab token={TOKEN} onOpenEditor={onOpenEditor} />
    </QueryClientProvider>,
  );
  return { onOpenEditor, queryClient };
}

describe('CatalogTab', () => {
  it('muestra las cuatro secciones con su botón de alta', async () => {
    mockLists({
      promotions: [promotion()],
      coupons: [coupon()],
      combos: [combo()],
      rewards: [reward()],
    });

    renderTab();

    await screen.findByText('2x1 martes');
    expect(screen.getByText('BIENVENIDA10')).toBeInTheDocument();
    expect(screen.getByText('Combo familiar')).toBeInTheDocument();
    expect(screen.getByText('Pizza gratis')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Nueva promoción' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo cupón' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo combo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nuevo premio' })).toBeInTheDocument();
  });

  it('muestra también los inactivos (ABM, no "Cómo van")', async () => {
    mockLists({
      promotions: [promotion({ id: 'promo-2', name: 'Promo vieja', active: false })],
    });

    renderTab();

    await screen.findByText('Promo vieja');
    expect(screen.getByText('Inactivo')).toBeInTheDocument();
  });

  it('ningún control dice eliminar', async () => {
    mockLists({
      promotions: [promotion()],
      coupons: [coupon()],
      combos: [combo()],
      rewards: [reward({ active: false })],
    });

    renderTab();

    await screen.findByText('2x1 martes');
    await screen.findByText('Pizza gratis');

    // Barrido de TODO el texto renderizado, no solo un punto puntual.
    expect(screen.queryByText(/eliminar/i)).toBeNull();
    expect(document.body.textContent).not.toMatch(/eliminar/i);
    expect(document.body.textContent).not.toMatch(/no se puede deshacer/i);
  });

  it('desactivar pide confirmación en dos pasos y explica la consecuencia', async () => {
    mockLists({ promotions: [promotion()] });
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/promotions-admin/promotions/:id', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(promotion({ active: false }));
      }),
    );

    renderTab();

    await screen.findByText('2x1 martes');

    // Primer click: todavía no manda nada, sólo muestra la confirmación.
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(screen.getByText(/los pedidos ya hechos no se tocan/i)).toBeInTheDocument();
    expect(capturedBody).toBeNull();

    // Segundo click: ahora sí manda el PATCH { active: false }.
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(capturedBody).toEqual({ active: false }));
  });

  it('cancelar la confirmación no manda nada', async () => {
    mockLists({ promotions: [promotion()] });
    let patchCalled = false;
    server.use(
      http.patch('*/promotions-admin/promotions/:id', () => {
        patchCalled = true;
        return HttpResponse.json(promotion({ active: false }));
      }),
    );

    renderTab();

    await screen.findByText('2x1 martes');

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(screen.getByText(/los pedidos ya hechos no se tocan/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));

    // La confirmación se cierra y el botón "Desactivar" vuelve a aparecer.
    expect(screen.queryByText(/los pedidos ya hechos no se tocan/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(patchCalled).toBe(false);
  });

  it('abre el editor correcto según la sección', async () => {
    mockLists({
      promotions: [promotion()],
      coupons: [coupon()],
      combos: [combo()],
      rewards: [reward()],
    });

    const { onOpenEditor } = renderTab();

    await screen.findByText('2x1 martes');

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo cupón' }));
    expect(onOpenEditor).toHaveBeenLastCalledWith({ kind: 'coupon', id: null });

    fireEvent.click(screen.getByText('Combo familiar'));
    expect(onOpenEditor).toHaveBeenLastCalledWith({ kind: 'combo', id: 'combo-1' });

    fireEvent.click(screen.getByText('Pizza gratis'));
    expect(onOpenEditor).toHaveBeenLastCalledWith({ kind: 'reward', id: 'reward-1' });

    fireEvent.click(screen.getByText('2x1 martes'));
    expect(onOpenEditor).toHaveBeenLastCalledWith({ kind: 'promotion', id: 'promo-1' });

    fireEvent.click(screen.getByText('BIENVENIDA10'));
    expect(onOpenEditor).toHaveBeenLastCalledWith({ kind: 'coupon', id: 'coupon-1' });
  });

  it('reactivar no pide confirmación', async () => {
    mockLists({ promotions: [promotion({ active: false })] });
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/promotions-admin/promotions/:id', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(promotion({ active: true }));
      }),
    );

    renderTab();

    await screen.findByText('2x1 martes');

    fireEvent.click(screen.getByRole('button', { name: 'Reactivar' }));

    await waitFor(() => expect(capturedBody).toEqual({ active: true }));
  });

  // Finding 1 (revisión final del branch completo): un PATCH de "desactivar"
  // que falla no puede desaparecer en silencio — antes, el panel de
  // confirmación se cerraba de forma SINCRÓNICA apenas se disparaba el PATCH
  // (antes de que la mutación pudiera resolver), así que el único lugar
  // donde se pintaba el error ya no existía para cuando el error llegaba, y
  // la fila volvía a mostrar "Activo" como si nada hubiera pasado.
  it('un PATCH de desactivar que falla muestra el error en la fila, sin volver silenciosamente a "Activo"', async () => {
    mockLists({ promotions: [promotion()] });
    server.use(
      http.patch('*/promotions-admin/promotions/:id', () =>
        HttpResponse.json({ message: 'No se pudo desactivar' }, { status: 500 }),
      ),
    );

    renderTab();

    await screen.findByText('2x1 martes');

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    // El error aparece, visible, en la fila.
    expect(await screen.findByText(/no se pudo desactivar/i)).toBeInTheDocument();

    // La fila sigue mostrando "Activo": el fallo nunca se confunde con un
    // éxito silencioso. El panel de confirmación tampoco se cerró solo
    // (sigue ofreciendo "Confirmar"/"Volver" para reintentar o cancelar).
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Volver' })).toBeInTheDocument();
  });

  // Mismo problema que arriba pero para "Reactivar": nunca tuvo ninguna
  // superficie donde pintar un error — un PATCH fallido quedaba
  // completamente invisible.
  it('un PATCH de reactivar que falla muestra el error en la fila', async () => {
    mockLists({ promotions: [promotion({ active: false })] });
    server.use(
      http.patch('*/promotions-admin/promotions/:id', () =>
        HttpResponse.json({ message: 'No se pudo reactivar' }, { status: 500 }),
      ),
    );

    renderTab();

    await screen.findByText('2x1 martes');

    fireEvent.click(screen.getByRole('button', { name: 'Reactivar' }));

    expect(await screen.findByText(/no se pudo reactivar/i)).toBeInTheDocument();
    // Sigue "Inactivo": el fallo no se confunde con éxito.
    expect(screen.getByText('Inactivo')).toBeInTheDocument();
  });

  // Finding 1: el error de la fila A no puede filtrarse a la fila B de la
  // misma sección — cada una comparte el mismo `mutationError` del hook
  // (uno por `kind`), así que sin el rastreo por fila esto se filtraría.
  it('el error de desactivar una fila no se filtra a otra fila de la misma sección', async () => {
    mockLists({
      promotions: [promotion({ id: 'promo-1', name: 'Promo Uno' }), promotion({ id: 'promo-2', name: 'Promo Dos' })],
    });
    server.use(
      http.patch('*/promotions-admin/promotions/:id', ({ params }) => {
        if (params.id === 'promo-1') {
          return HttpResponse.json({ message: 'Falló esta' }, { status: 500 });
        }
        return HttpResponse.json(promotion({ id: 'promo-2', name: 'Promo Dos', active: false }));
      }),
    );

    renderTab();

    await screen.findByText('Promo Uno');
    const row1 = screen.getByText('Promo Uno').closest('li')!;
    const row2 = screen.getByText('Promo Dos').closest('li')!;

    fireEvent.click(within(row1).getByRole('button', { name: 'Desactivar' }));
    fireEvent.click(within(row1).getByRole('button', { name: 'Confirmar' }));

    await screen.findByText(/falló esta/i);
    expect(within(row1).queryByText(/falló esta/i)).toBeInTheDocument();
    expect(within(row2).queryByText(/falló esta/i)).toBeNull();

    // Ahora se dispara (y resuelve bien) la otra fila — el error viejo de la
    // fila 1 tampoco debería reaparecer pegado a la fila 2. Al resolver sin
    // error, su panel de confirmación se cierra solo (éxito).
    fireEvent.click(within(row2).getByRole('button', { name: 'Desactivar' }));
    fireEvent.click(within(row2).getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(within(row2).queryByRole('button', { name: 'Confirmar' })).toBeNull());
    expect(within(row2).queryByText(/falló esta/i)).toBeNull();
  });
});
