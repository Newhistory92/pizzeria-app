import { http, HttpResponse } from 'msw';

import { apiFetch, ApiError, API_BASE_URL, NetworkError, REQUEST_TIMEOUT_MS, setAuthToken } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type {
  ActivePromotionDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicZoneDto,
  ResolveZoneResponse,
  StoreStatusResponse,
} from '@/types/api';

import { lastRequest, recordRequest } from './request-log';
import { server } from './server';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

describe('api client', () => {
  it('zones() pega a GET /zones y devuelve el cuerpo tipado', async () => {
    const body: PublicZoneDto[] = [
      { id: 'zone-1', name: 'Centro', deliveryFeeCents: 50000, etaMinMinutes: 20, etaMaxMinutes: 35 },
    ];
    server.use(http.get(url('/zones'), () => HttpResponse.json(body)));

    await expect(api.zones()).resolves.toEqual(body);
  });

  it('resolveZone() pega a GET /zones/resolve con lat/lng y devuelve el cuerpo tipado', async () => {
    const body: ResolveZoneResponse = {
      zoneId: 'zone-1',
      name: 'Centro',
      deliveryFeeCents: 50000,
      etaMinMinutes: 20,
      etaMaxMinutes: 35,
    };
    let receivedQuery = '';
    server.use(
      http.get(url('/zones/resolve'), ({ request }) => {
        receivedQuery = new URL(request.url).search;
        return HttpResponse.json(body);
      }),
    );

    await expect(api.resolveZone(-34.6, -58.4)).resolves.toEqual(body);
    expect(receivedQuery).toBe('?lat=-34.6&lng=-58.4');
  });

  it('storeStatus() pega a GET /store/status y devuelve el cuerpo tipado', async () => {
    const body: StoreStatusResponse = {
      open: true,
      acceptingOrders: true,
      minOrderAmountCents: 100000,
      closesAt: '23:00',
      opensAt: null,
    };
    server.use(http.get(url('/store/status'), () => HttpResponse.json(body)));

    await expect(api.storeStatus()).resolves.toEqual(body);
  });

  it('activePromotions() pega a GET /promotions/active y devuelve el cuerpo tipado', async () => {
    const body: ActivePromotionDto[] = [
      {
        id: 'promo-1',
        name: '2x1 martes',
        discountType: 'percent',
        discountPercent: 50,
        discountAmountCents: null,
        maxDiscountAmountCents: null,
        imageUrl: null,
        imageThumbUrl: null,
        productId: null,
      },
    ];
    server.use(http.get(url('/promotions/active'), () => HttpResponse.json(body)));

    await expect(api.activePromotions()).resolves.toEqual(body);
  });

  it('catalog() pega a GET /catalog y devuelve el cuerpo tipado', async () => {
    const body: PublicCatalogDto = {
      categories: [
        {
          id: 'cat-1',
          name: 'Pizzas',
          products: [
            {
              id: 'prod-1',
              name: 'Muzzarella',
              description: null,
              imageThumbUrl: null,
              allowsHalves: true,
              fromPriceCents: 800000,
            },
          ],
        },
      ],
      combos: [],
    };
    server.use(http.get(url('/catalog'), () => HttpResponse.json(body)));

    await expect(api.catalog()).resolves.toEqual(body);
  });

  it('product(id) pega a GET /catalog/products/:id y devuelve el cuerpo tipado con perSize', async () => {
    const body: ProductCustomizationDto = {
      id: 'prod-1',
      name: 'Muzzarella',
      description: null,
      imageUrl: null,
      imageThumbUrl: null,
      allowsHalves: true,
      sizes: [{ id: 'size-1', name: 'Chica', priceCents: 800000 }],
      crusts: [
        { id: 'crust-1', name: 'Tradicional', prices: [{ sizeId: 'size-1', sizeName: 'Chica', extraPriceCents: 0 }] },
      ],
      ingredients: [
        { id: 'ing-1', name: 'Aceitunas', perSize: [{ sizeId: 'size-1', removable: true }] },
      ],
      modifierGroups: [],
    };
    server.use(http.get(url('/catalog/products/prod-1'), () => HttpResponse.json(body)));

    const result = await api.product('prod-1');

    expect(result).toEqual(body);
    // La forma nueva de Task 4: `perSize`, no `sizeId`/`removable` a nivel raíz del ingrediente.
    expect(result.ingredients[0]).not.toHaveProperty('sizeId');
    expect(result.ingredients[0]).not.toHaveProperty('removable');
    expect(result.ingredients[0].perSize).toEqual([{ sizeId: 'size-1', removable: true }]);
  });

  it('un 500 levanta ApiError con el mensaje del backend', async () => {
    server.use(
      http.get(url('/store/status'), () =>
        HttpResponse.json({ statusCode: 500, message: 'Falló la base de datos' }, { status: 500 }),
      ),
    );

    await expect(api.storeStatus()).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
      message: 'Falló la base de datos',
    });
  });

  it('una respuesta sin red levanta NetworkError, distinguible de un ApiError', async () => {
    server.use(http.get(url('/store/status'), () => HttpResponse.error()));

    expect.assertions(2);
    try {
      await api.storeStatus();
    } catch (error) {
      expect(error).toBeInstanceOf(NetworkError);
      expect(error).not.toBeInstanceOf(ApiError);
    }
  });

  it('resolveZone con un punto fuera de cobertura (404) levanta un ApiError distinguible, no una falla genérica', async () => {
    server.use(
      http.get(url('/zones/resolve'), () =>
        HttpResponse.json({ statusCode: 404, message: 'Ninguna zona de entrega cubre ese punto' }, { status: 404 }),
      ),
    );

    expect.assertions(3);
    try {
      await api.resolveZone(0, 0);
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(404);
      expect((error as ApiError).message).toBe('Ninguna zona de entrega cubre ese punto');
    }
  });

  it('un 201 sin cuerpo no tira al parsear — Task 8: POST .../rating responde así', async () => {
    server.use(http.post(url('/orders/ord-1/rating'), () => new HttpResponse(null, { status: 201 })));

    await expect(api.rateOrder('ord-1', 5, null)).resolves.toBeUndefined();
  });

  afterEach(() => setAuthToken(null));

  it('manda Authorization cuando hay token de sesión', async () => {
    setAuthToken('jwt-de-prueba');

    await apiFetch('/auth/me');

    expect(lastRequest().headers.get('authorization')).toBe('Bearer jwt-de-prueba');
  });

  it('aborta un pedido colgado pasado el timeout (Important 3 de la revisión final)', async () => {
    // `fetch` nunca resuelve ni rechaza por su cuenta — sólo lo hace cuando
    // se dispara su propio `AbortSignal`, que es justo lo que `apiFetch`
    // tiene que armar y abortar pasado `REQUEST_TIMEOUT_MS`.
    jest.useFakeTimers();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    const pending = apiFetch('/zones').catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1_000);
    const error = await pending;

    expect(error).toBeInstanceOf(NetworkError);

    fetchSpy.mockRestore();
    jest.useRealTimers();
  });

  it('aborta cuando el cuerpo de la respuesta se cuelga a mitad de camino (Minor 2 de la re-revisión)', async () => {
    // A diferencia del test de arriba (conexión que nunca llega a responder),
    // acá `fetch` resuelve enseguida con una respuesta 200 — los headers
    // llegaron — pero `response.text()` nunca resuelve por su cuenta, sólo
    // cuando se aborta la misma señal que `apiFetch` le pasó a `fetch`. Antes
    // de este fix, `apiFetch` cancelaba el timeout apenas `fetch()` resolvía,
    // así que este cuerpo colgado nunca caía en ningún timeout.
    jest.useFakeTimers();
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_input: RequestInfo | URL, init?: RequestInit) => {
        const response = {
          ok: true,
          status: 200,
          text: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(new DOMException('Aborted', 'AbortError'));
              });
            }),
        } as unknown as Response;
        return Promise.resolve(response);
      },
    );

    const pending = apiFetch('/zones').catch((error: unknown) => error);
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1_000);
    const error = await pending;

    expect(error).toBeInstanceOf(NetworkError);

    fetchSpy.mockRestore();
    jest.useRealTimers();
  });

  it('no manda Authorization cuando no hay sesión', async () => {
    server.use(
      http.get(url('/catalog'), ({ request }) => {
        recordRequest(request);
        return HttpResponse.json({ categories: [], combos: [] });
      }),
    );
    setAuthToken(null);

    await apiFetch('/catalog');

    expect(lastRequest().headers.get('authorization')).toBeNull();
  });
});
