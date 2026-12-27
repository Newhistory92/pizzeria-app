import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { NetworkError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { OrderDto } from '@/types/api';

/**
 * Task 15 de la rebanada 2 (identidad y checkout): "pedido recibido" y
 * verificación del pago (§7.8/§7.13 del spec). Mockeamos `api.order`/
 * `api.syncPayment` directo (en vez de MSW) por el mismo motivo que
 * `checkout-quote.test.tsx` usa ese patrón para su sub-suite de
 * vencimiento: la escala de espera de `useOrder` corre bajo fake timers, y
 * avanzar el reloj simulado mientras una petición de red real está en vuelo
 * es frágil — mockeando `api` directo, la resolución es una promesa pura.
 */

let mockSearchParams: Record<string, string> = { id: 'ord-1' };
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: mockReplace }),
  useLocalSearchParams: () => mockSearchParams,
}));

const mockRestoreLastOrder = jest.fn().mockReturnValue(true);
jest.mock('@/store/cart', () => ({
  useCart: () => ({ restoreLastOrder: mockRestoreLastOrder }),
}));

// Importado después de los jest.mock de arriba.
// eslint-disable-next-line import/first
import OrderScreen from '@/app/(customer)/order/[id]';

const BASE_ORDER: OrderDto = {
  id: 'ord-1',
  orderNumber: 1043,
  status: 'pending_acceptance',
  paymentMethod: 'cash',
  paymentStatus: 'pending',
  subtotalCents: 572000,
  deliveryFeeCents: 160000,
  discountTotalCents: 0,
  totalCents: 632000,
  etaMinMinutes: 35,
  etaMaxMinutes: 50,
  address: { formattedAddress: 'Av. Siempre Viva 742', referenceNote: null },
  discounts: [],
  createdAt: new Date().toISOString(),
};

function syncCalls() {
  return (api.syncPayment as jest.Mock).mock.calls;
}

beforeEach(() => {
  mockSearchParams = { id: 'ord-1' };
  mockReplace.mockClear();
  mockRestoreLastOrder.mockClear();
  jest.spyOn(api, 'order');
  jest.spyOn(api, 'syncPayment');
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('OrderScreen — pedido recibido', () => {
  test('muestra número, estado y total', async () => {
    (api.order as jest.Mock).mockResolvedValue({ ...BASE_ORDER });

    await render(<OrderScreen />);

    expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
    expect(screen.getByText(/llega en 35–50 min/i)).toBeOnTheScreen();

    // Hallazgo del brief (Fallo 1): un pedido en efectivo nace en
    // `pending_acceptance`, nunca en `pending_payment` — este hook jamás
    // debería llamar a `syncPayment` para él.
    expect(api.syncPayment).not.toHaveBeenCalled();
  });

  test('con el pago sin confirmar dice verificando y consulta al servidor', async () => {
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });
    (api.syncPayment as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });

    await render(<OrderScreen />);

    expect(await screen.findByText(/verificando pago/i)).toBeOnTheScreen();
    await waitFor(() => expect(syncCalls().length).toBeGreaterThan(0));
  });

  test('nunca dice pagado sin que el servidor lo confirme', async () => {
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });
    // sync devuelve pending: la pantalla sigue en verificando.
    (api.syncPayment as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });

    await render(<OrderScreen />);

    expect(await screen.findByText(/verificando pago/i)).toBeOnTheScreen();
    expect(screen.queryByText(/pago confirmado/i)).toBeNull();
  });

  test('deja de reintentar al llegar al tope y ofrece volver a chequear', async () => {
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });
    // Siempre pending: agota el tope de reintentos sin resolverse nunca.
    (api.syncPayment as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });

    await render(<OrderScreen />);

    // La escala de espera suma ~60s hasta agotar el tope (ver
    // `hooks/use-order.ts`) — bajo fake timers, `findByText` los avanza sola.
    expect(await screen.findByText('volver a chequear', {}, { timeout: 65_000, interval: 1_000 })).toBeEnabled();
  });

  test('sin conexión distingue "no pudimos chequear" de "el pago falló"', async () => {
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
    });
    // Review Focus 4: syncPayment rechaza con NetworkError (sin conexión).
    (api.syncPayment as jest.Mock).mockRejectedValue(new NetworkError());

    await render(<OrderScreen />);

    expect(await screen.findByText(/no pudimos verificar el pago/i)).toBeOnTheScreen();
    expect(screen.queryByText(/el pago fue rechazado/i)).toBeNull();
  });

  test('un pedido vencido ofrece devolver todo al carrito', async () => {
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'expired',
    });

    await render(<OrderScreen />);

    fireEvent.press(await screen.findByText(/volver al carrito/i));

    expect(mockRestoreLastOrder).toHaveBeenCalled();
  });
});
