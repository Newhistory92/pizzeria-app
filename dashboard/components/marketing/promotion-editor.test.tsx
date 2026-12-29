import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { PromotionEditor } from './promotion-editor';
import type { AdminPromotionDto } from '../../lib/marketing/types';

// Mismo motivo que el resto de `components/**/*.test.tsx`: `apiFetch`
// necesita una base absoluta aunque estos tests no lleguen a pegarle a la
// red (la validación cliente corta antes).
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost');
afterAll(() => {
  vi.unstubAllEnvs();
});

const TOKEN = 't0k3n';

const PRODUCTS = [
  {
    id: 'prod-1',
    categoryId: 'cat-1',
    categoryName: 'Pizzas',
    name: 'Muzzarella',
    imageThumbUrl: null,
    active: true,
    deletedAt: null,
    fromPriceCents: 5_00,
    activeSizeCount: 2,
  },
];

/** `PromotionEditor` fetchea el listado de productos para el select de "Producto". */
function mockProducts() {
  server.use(http.get('*/admin/products', () => HttpResponse.json(PRODUCTS)));
}

function promo(overrides: Partial<AdminPromotionDto> = {}): AdminPromotionDto {
  return {
    id: 'promo-1',
    name: 'Promo verano',
    discountType: 'percent',
    discountPercent: 15,
    discountAmountCents: null,
    daysOfWeek: [1, 2, 3],
    startTime: '18:00',
    endTime: '23:00',
    active: true,
    imageUrl: null,
    imageThumbUrl: null,
    productId: null,
    ...overrides,
  };
}

function renderEditor(overrides: { promotion?: AdminPromotionDto | null } = {}) {
  mockProducts();
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <PromotionEditor token={TOKEN} promotion={overrides.promotion ?? null} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

describe('PromotionEditor', () => {
  it('con percent no deja mandar un monto fijo', () => {
    renderEditor();

    // El tipo por defecto es "Porcentaje": el campo de monto fijo ni
    // siquiera existe en el DOM, así que no hay forma de tipear ni de
    // mandar `discountAmountCents` mientras el tipo sea `percent`.
    expect(screen.getByLabelText('Porcentaje de descuento')).toBeInTheDocument();
    expect(screen.queryByLabelText('Monto fijo')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tipo de descuento'), { target: { value: 'fixed' } });

    // Al revés: con "Monto fijo" elegido, el campo de porcentaje desaparece.
    expect(screen.getByLabelText('Monto fijo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Porcentaje de descuento')).not.toBeInTheDocument();
  });

  it('rechaza una franja con inicio igual al fin', () => {
    const { onClose } = renderEditor();

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Promo happy hour' } });
    fireEvent.change(screen.getByLabelText('Porcentaje de descuento'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Días de la semana'), { target: { value: '1,2,3' } });
    fireEvent.change(screen.getByLabelText('Hora de inicio'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('Hora de fin'), { target: { value: '18:00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(
      screen.getByText('La hora de inicio tiene que ser distinta de la hora de fin.'),
    ).toHaveAttribute('role', 'alert');
    expect(onClose).not.toHaveBeenCalled();
  });

  // Regresión (revisión de Task 12, Important 1): el backend real devuelve
  // los horarios como "HH:MM:SS" (columna Postgres `TIME`), pero
  // `<input type="time">` sólo emite "HH:MM". Si sólo se normalizara al
  // comparar y no también al precargar (o viceversa), cambiar nada más que
  // uno de los dos campos a la misma hora que el otro (ya precargado con
  // segundos) tenía que seguir detectándose como franja ambigua.
  it('en modo edición, detecta la franja ambigua aunque los horarios precargados tengan segundos y el campo tocado no', () => {
    const { onClose } = renderEditor({
      promotion: promo({ startTime: '18:00:00', endTime: '23:00:00' }),
    });

    // Sólo se toca "Hora de fin", vía el mismo input nativo que el usuario
    // usaría — nunca "18:00:00" a mano, eso es lo que ya hacía la precarga.
    fireEvent.change(screen.getByLabelText('Hora de fin'), { target: { value: '18:00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(
      screen.getByText('La hora de inicio tiene que ser distinta de la hora de fin.'),
    ).toHaveAttribute('role', 'alert');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('rechaza días de semana repetidos', () => {
    const { onClose } = renderEditor();

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Promo happy hour' } });
    fireEvent.change(screen.getByLabelText('Porcentaje de descuento'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Días de la semana'), { target: { value: '1,1,2' } });
    fireEvent.change(screen.getByLabelText('Hora de inicio'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('Hora de fin'), { target: { value: '23:00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(screen.getByText('No repitas un mismo día.')).toHaveAttribute('role', 'alert');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('precarga los valores en modo edición', () => {
    renderEditor({
      promotion: promo({
        name: 'Promo verano',
        discountType: 'fixed',
        discountPercent: null,
        discountAmountCents: 50_00,
        daysOfWeek: [0, 6],
        startTime: '12:00',
        endTime: '15:00',
        active: false,
      }),
    });

    expect(screen.getByLabelText('Nombre')).toHaveValue('Promo verano');
    expect(screen.getByLabelText('Tipo de descuento')).toHaveValue('fixed');
    expect(screen.getByLabelText('Monto fijo')).toHaveValue('50');
    expect(screen.getByLabelText('Días de la semana')).toHaveValue('0,6');
    expect(screen.getByLabelText('Hora de inicio')).toHaveValue('12:00');
    expect(screen.getByLabelText('Hora de fin')).toHaveValue('15:00');
    expect(screen.getByLabelText('Activo')).not.toBeChecked();
  });

  it('al elegir un producto, lo manda en el alta', async () => {
    let sentBody: unknown = null;
    server.use(
      http.post('*/promotions-admin/promotions', async ({ request }) => {
        sentBody = await request.json();
        return HttpResponse.json(promo({ id: 'promo-nuevo', productId: 'prod-1' }));
      }),
    );

    const { onClose } = renderEditor();
    await waitFor(() => expect(screen.getByRole('option', { name: 'Muzzarella' })).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Promo muzza' } });
    fireEvent.change(screen.getByLabelText('Porcentaje de descuento'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Días de la semana'), { target: { value: '1,2,3' } });
    fireEvent.change(screen.getByLabelText('Hora de inicio'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('Hora de fin'), { target: { value: '23:00' } });
    fireEvent.change(screen.getByLabelText('Producto'), { target: { value: 'prod-1' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sentBody).toMatchObject({ productId: 'prod-1' });
  });

  it('sin elegir producto, el alta manda productId en null', async () => {
    let sentBody: unknown = null;
    server.use(
      http.post('*/promotions-admin/promotions', async ({ request }) => {
        sentBody = await request.json();
        return HttpResponse.json(promo({ id: 'promo-nuevo' }));
      }),
    );

    const { onClose } = renderEditor();

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Promo general' } });
    fireEvent.change(screen.getByLabelText('Porcentaje de descuento'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Días de la semana'), { target: { value: '1,2,3' } });
    fireEvent.change(screen.getByLabelText('Hora de inicio'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('Hora de fin'), { target: { value: '23:00' } });

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sentBody).toMatchObject({ productId: null });
  });

  it('precarga el producto vinculado en modo edición', async () => {
    renderEditor({ promotion: promo({ productId: 'prod-1' }) });
    await waitFor(() => expect(screen.getByLabelText('Producto')).toHaveValue('prod-1'));
  });
});
