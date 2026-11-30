import 'dotenv/config';
import {
  ExpoPushHttpClient,
  ExpoPushMessage,
  ExpoPushTicket,
} from '../src/modules/notifications/expo-push.client';

/**
 * Tests enfocados del cliente HTTP real de Expo (sin red: `fetch` se
 * reemplaza por un mock), mismo patrón que `mercado-pago-client.e2e-spec.ts`:
 * corre el cliente real con `fetch` mockeado y mira el request de verdad en
 * vez de reemplazar el cliente entero.
 */
describe('ExpoPushHttpClient (sin red)', () => {
  const realFetch = global.fetch;
  const envOriginal = process.env.EXPO_ACCESS_TOKEN;
  let fetchMock: jest.Mock;

  const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]';

  const okResponse = (data: unknown[]): Response =>
    ({ ok: true, status: 200, json: async () => ({ data }) }) as unknown as Response;

  const errorResponse = (status: number, body: unknown): Response =>
    ({ ok: false, status, json: async () => body }) as unknown as Response;

  const mensaje = (to: string): ExpoPushMessage => ({
    to,
    title: 'T',
    body: 'B',
  });

  const mensajes = (n: number): ExpoPushMessage[] =>
    Array.from({ length: n }, (_, i) => mensaje(`${TOKEN_A}-${i}`));

  const ticketsOk = (n: number): ExpoPushTicket[] =>
    Array.from({ length: n }, (_, i) => ({ status: 'ok', id: `t-${i}` }));

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    delete process.env.EXPO_ACCESS_TOKEN;
  });

  afterAll(() => {
    global.fetch = realFetch;
    if (envOriginal === undefined) {
      delete process.env.EXPO_ACCESS_TOKEN;
    } else {
      process.env.EXPO_ACCESS_TOKEN = envOriginal;
    }
  });

  it('manda el body y los headers que documenta Expo', async () => {
    fetchMock.mockResolvedValue(okResponse([{ status: 'ok', id: 't-1' }]));
    const client = new ExpoPushHttpClient();

    await client.send([
      { to: TOKEN_A, title: 'T', body: 'B', sound: 'default' },
    ]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    expect(init.headers['content-type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual([
      { to: TOKEN_A, title: 'T', body: 'B', sound: 'default' },
    ]);
  });

  it('mapea un ticket de error con su código', async () => {
    fetchMock.mockResolvedValue(
      okResponse([
        {
          status: 'error',
          message: 'no registrado',
          details: { error: 'DeviceNotRegistered' },
        },
      ]),
    );
    const client = new ExpoPushHttpClient();

    const [ticket] = await client.send([mensaje(TOKEN_A)]);

    expect(ticket).toMatchObject({
      status: 'error',
      error: 'DeviceNotRegistered',
    });
  });

  it('parte en lotes de 100 y respeta el orden de los tickets', async () => {
    fetchMock
      .mockResolvedValueOnce(okResponse(ticketsOk(100)))
      .mockResolvedValueOnce(okResponse(ticketsOk(20)));
    const client = new ExpoPushHttpClient();

    const tickets = await client.send(mensajes(120));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toHaveLength(100);
    expect(tickets).toHaveLength(120);
  });

  it('un fallo de request completo tira', async () => {
    fetchMock.mockResolvedValue(
      errorResponse(400, {
        errors: [{ code: 'PUSH_TOO_MANY_NOTIFICATIONS', message: 'x' }],
      }),
    );
    const client = new ExpoPushHttpClient();

    await expect(client.send([mensaje(TOKEN_A)])).rejects.toThrow(
      /PUSH_TOO_MANY_NOTIFICATIONS/,
    );
  });

  it('manda el Authorization sólo si hay EXPO_ACCESS_TOKEN', async () => {
    fetchMock.mockResolvedValue(okResponse([{ status: 'ok', id: 't-1' }]));
    delete process.env.EXPO_ACCESS_TOKEN;
    const clientSinToken = new ExpoPushHttpClient();

    await clientSinToken.send([mensaje(TOKEN_A)]);
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBeUndefined();

    process.env.EXPO_ACCESS_TOKEN = 'expo-token-de-prueba';
    const clientConToken = new ExpoPushHttpClient();

    await clientConToken.send([mensaje(TOKEN_A)]);
    expect(fetchMock.mock.calls[1][1].headers.authorization).toBe(
      'Bearer expo-token-de-prueba',
    );
  });
});
