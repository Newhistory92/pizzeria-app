import { api } from '@/lib/api/endpoints';
import type { CreateOrderBody, QuoteOrderBody } from '@/types/api';

import { lastRequest } from './request-log';

const quoteBody: QuoteOrderBody = {
  addressId: 'addr-1',
  items: [
    {
      sizeId: 'size-1',
      crustId: 'crust-1',
      quantity: 1,
      halves: [{ productId: 'prod-1', removedIngredientIds: [], addedOptionIds: [] }],
    },
  ],
};

const createBody: CreateOrderBody = {
  idempotencyKey: 'idem-1',
  addressId: 'addr-1',
  paymentMethod: 'cash',
  items: quoteBody.items,
};

describe('endpoints de checkout (identidad y pedido)', () => {
  it('cada llamado pega en su ruta y devuelve su DTO', async () => {
    await expect(api.loginWithGoogle('google-id-token')).resolves.toEqual(
      expect.objectContaining({ accessToken: expect.any(String) }),
    );
    await expect(api.me()).resolves.toEqual(expect.objectContaining({ id: expect.any(String) }));
    await expect(
      api.createAddress({
        label: 'Casa',
        lat: -34.6,
        lng: -58.4,
        formattedAddress: 'Av. Siempre Viva 742',
      }),
    ).resolves.toEqual(expect.objectContaining({ id: 'addr-1' }));
    await expect(api.addresses()).resolves.toEqual([expect.objectContaining({ id: 'addr-1' })]);
    await expect(api.quoteOrder(quoteBody)).resolves.toEqual(
      expect.objectContaining({ quoteToken: expect.any(String) }),
    );
    await expect(api.createOrder(createBody)).resolves.toEqual(
      expect.objectContaining({ orderNumber: 1043 }),
    );
    await expect(api.order('ord-1')).resolves.toEqual(expect.objectContaining({ id: 'ord-1' }));
    await expect(api.syncPayment('ord-1')).resolves.toEqual(
      expect.objectContaining({ paymentStatus: 'approved' }),
    );
    await expect(api.loyalty()).resolves.toEqual(expect.objectContaining({ stamps: 7 }));
  });

  it('createOrder manda POST con el body tal cual', async () => {
    await api.createOrder(createBody);

    expect(await lastRequest().json()).toEqual(createBody);
  });
});
