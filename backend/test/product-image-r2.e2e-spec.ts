import 'dotenv/config';
import sharp from 'sharp';
import { ProductImageService } from '../src/modules/catalog/product-image.service';

/**
 * `ProductImageService` con las cuatro variables `R2_*` configuradas (sin
 * red: `fetch` se reemplaza por un mock) — mismo patrón que
 * `mercado-pago-client.e2e-spec.ts`: instancia directa de la clase (no hace
 * falta levantar el `AppModule` ni Postgres, nada acá toca la base), env
 * vars de R2 puestas a mano antes de construirla porque `loadEnv()` corre
 * en el inicializador de la propiedad. `test/product-image.e2e-spec.ts`
 * cubre la ruta a disco (sin estas variables), que sigue siendo la que
 * corre en el resto de la suite.
 */
describe('ProductImageService con R2 configurado (sin red)', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  const okResponse = (): Response =>
    ({ ok: true, status: 200, json: async () => ({ success: true }) }) as unknown as Response;

  const pizzaBuffer = (): Promise<Buffer> =>
    sharp({
      create: { width: 20, height: 20, channels: 3, background: { r: 200, g: 70, b: 40 } },
    })
      .jpeg()
      .toBuffer();

  beforeAll(() => {
    process.env.R2_ACCOUNT_ID = 'acc-123';
    process.env.R2_BUCKET = 'fotos-productos';
    process.env.R2_API_TOKEN = 'token-secreto';
    process.env.R2_PUBLIC_URL = 'https://pub-test.r2.dev/';
  });

  afterAll(() => {
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_BUCKET;
    delete process.env.R2_API_TOKEN;
    delete process.env.R2_PUBLIC_URL;
    global.fetch = realFetch;
  });

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue(okResponse());
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('sube detalle y tarjeta a R2 con PUT y Bearer token, y arma las URLs desde R2_PUBLIC_URL', async () => {
    const service = new ProductImageService();

    const result = await service.store(await pizzaBuffer(), 'image/jpeg');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      const [url, init] = call as [string, RequestInit];
      expect(url).toMatch(
        /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/acc-123\/r2\/buckets\/fotos-productos\/objects\/.+-(detail|card)\.webp$/,
      );
      expect(init.method).toBe('PUT');
      expect((init.headers as Record<string, string>).Authorization).toBe(
        'Bearer token-secreto',
      );
    }

    // `R2_PUBLIC_URL` con barra final: la URL final no debe quedar con `//`.
    expect(result.imageUrl).toMatch(/^https:\/\/pub-test\.r2\.dev\/[^/]+-detail\.webp$/);
    expect(result.imageThumbUrl).toMatch(/^https:\/\/pub-test\.r2\.dev\/[^/]+-card\.webp$/);
  });

  it('si Cloudflare responde con error, la subida falla en vez de devolver URLs rotas', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 } as unknown as Response);
    const service = new ProductImageService();

    await expect(service.store(await pizzaBuffer(), 'image/jpeg')).rejects.toThrow('403');
  });
});
