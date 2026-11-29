import 'dotenv/config';
import {
  MercadoPagoHttpClient,
  toMercadoPagoDate,
} from '../src/modules/payments/mercado-pago.client';

/**
 * Tests enfocados del cliente HTTP real de Mercado Pago (sin red: `fetch`
 * se reemplaza por un mock). El resto de los specs reemplaza el cliente
 * entero (`overrideProvider(MERCADO_PAGO_CLIENT)`), así que ninguno mira el
 * body que efectivamente sale hacia la API — que es justo lo que importa
 * para el vencimiento de la preferencia (final review, Critical 2) y para
 * el estado del reembolso (Important 2).
 */
describe('MercadoPagoHttpClient (sin red)', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  const jsonResponse = (body: unknown): Response =>
    ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = realFetch;
  });

  it('la preferencia vence en orders.expires_at y usa binary_mode', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ id: 'pref-1', init_point: 'https://mp/checkout/pref-1' }),
    );
    const client = new MercadoPagoHttpClient();
    const antes = Date.now();
    const expiresAt = new Date(antes + 30 * 60 * 1000);

    const pref = await client.createPreference({
      orderId: 'order-1',
      totalCents: 870000,
      description: 'Pedido order-1',
      expiresAt,
    });

    expect(pref).toEqual({ id: 'pref-1', initPoint: 'https://mp/checkout/pref-1' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/checkout\/preferences$/);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      binary_mode: true,
      expires: true,
      expiration_date_to: toMercadoPagoDate(expiresAt),
      external_reference: 'order-1',
      items: [{ quantity: 1, unit_price: 8700 }],
    });
    // Formato con offset explícito, no la `Z` de toISOString().
    expect(body.expiration_date_to).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+00:00$/,
    );
    const desde = new Date(body.expiration_date_from).getTime();
    expect(desde).toBeGreaterThanOrEqual(antes - 1000);
    expect(desde).toBeLessThan(expiresAt.getTime());
  });
});
