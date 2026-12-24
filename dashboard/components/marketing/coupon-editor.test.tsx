import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { CouponEditor } from './coupon-editor';
import type { AdminCouponDto } from '../../lib/marketing/types';

// Mismo motivo que el resto de `components/**/*.test.tsx`: `apiFetch`
// necesita una base absoluta.
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

function cupon(overrides: Partial<AdminCouponDto> = {}): AdminCouponDto {
  return {
    id: 'cup-1',
    code: 'VERANO',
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

function renderEditor(overrides: { coupon?: AdminCouponDto | null } = {}) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CouponEditor token={TOKEN} coupon={overrides.coupon ?? null} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

/** Completa lo mínimo para que `handleSave` no bloquee por validación (alta, tipo percent por defecto). */
function fillRequiredFields({ code = 'DESC10' }: { code?: string } = {}) {
  fireEvent.change(screen.getByLabelText('Código'), { target: { value: code } });
  fireEvent.change(screen.getByLabelText('Porcentaje de descuento'), { target: { value: '10' } });
}

describe('CouponEditor', () => {
  it('muestra el 409 del código duplicado sobre el campo del código', async () => {
    const message = 'Ya existe un cupón con ese código.';
    server.use(http.post('*/promotions-admin/coupons', () => HttpResponse.json({ message }, { status: 409 })));

    const { onClose } = renderEditor();
    fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    const alert = await screen.findByText(message);
    expect(alert).toHaveAttribute('role', 'alert');
    // El mensaje aparece pegado al campo "Código" — nunca como banner
    // general: `getByText` ya falla si apareciera duplicado en dos lugares.
    expect(screen.getByLabelText('Código').closest('label')).toContainElement(alert);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('al cambiar el tipo manda sólo el tipo nuevo y su valor', async () => {
    let patchBody: unknown = null;
    server.use(
      http.patch('*/promotions-admin/coupons/:id', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );

    const { onClose } = renderEditor({ coupon: cupon({ discountType: 'percent', discountPercent: 10 }) });

    fireEvent.change(screen.getByLabelText('Tipo de descuento'), { target: { value: 'fixed' } });
    fireEvent.change(screen.getByLabelText('Monto fijo'), { target: { value: '50' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patchBody).toMatchObject({ discountType: 'fixed', discountAmountCents: 50_00 });
    // El backend ya pone en null el valor del tipo viejo al cambiar el tipo
    // — el PATCH no tiene por qué mandar `discountPercent` en absoluto.
    expect(patchBody).not.toHaveProperty('discountPercent');
  });

  // Regresión (revisión de Task 12, Important 2): el backend interpreta una
  // fecha pelada ("YYYY-MM-DD") como medianoche UTC. Si "desde" y "hasta"
  // usaran la misma medianoche, un cupón de un solo día (mismo "desde" que
  // "hasta") sería rechazado por el backend (`validTo` tiene que ser
  // ESTRICTAMENTE posterior a `validFrom`) — acá se verifica que el form
  // ancla "desde" al principio del día y "hasta" al final de ESE MISMO día,
  // así que un cupón de un día es representable y la request sale.
  it('manda la vigencia como inicio y fin del día elegido, y permite un cupón de un solo día', async () => {
    let createBody: unknown = null;
    server.use(
      http.post('*/promotions-admin/coupons', async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json(cupon());
      }),
    );

    const { onClose } = renderEditor();
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Válido desde'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('Válido hasta'), { target: { value: '2026-12-31' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(
      screen.queryByText('La fecha "hasta" no puede ser anterior a la fecha "desde".'),
    ).not.toBeInTheDocument();
    expect(createBody).toEqual(
      expect.objectContaining({ validFrom: '2026-12-31T00:00:00.000Z', validTo: '2026-12-31T23:59:59.999Z' }),
    );
  });

  // Regresión (revisión de Task 12, Important 2): el backend sólo toca
  // `valid_from`/`valid_to` si la clave está presente en el body del PATCH
  // (`validFromTouched = body?.validFrom !== undefined`). Antes de este
  // fix, el form reenviaba siempre las dos fechas en cada guardado — editar
  // CUALQUIER otro campo corría en silencio la vigencia real a medianoche/
  // fin de día UTC aunque nadie hubiera tocado una fecha.
  it('al editar sin tocar las fechas de vigencia, el PATCH no las reenvía', async () => {
    let patchBody: unknown = null;
    server.use(
      http.patch('*/promotions-admin/coupons/:id', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json(cupon());
      }),
    );

    const { onClose } = renderEditor({
      coupon: cupon({ validFrom: '2026-01-01T00:00:00.000Z', validTo: '2026-12-31T23:59:59.999Z' }),
    });

    // Sólo se toca "Activo" — nunca las fechas.
    fireEvent.click(screen.getByLabelText('Activo'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(patchBody).not.toHaveProperty('validFrom');
    expect(patchBody).not.toHaveProperty('validTo');
    expect(patchBody).toMatchObject({ active: false });
  });

  it('un guardado fallido deja el modal abierto y no llama onClose', async () => {
    server.use(
      http.post('*/promotions-admin/coupons', () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
    );

    const { onClose } = renderEditor();
    fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await screen.findByText('boom');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
