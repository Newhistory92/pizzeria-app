import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { OrderDto } from '@/types/api';

/**
 * Task 8 de la rebanada 3 (seguimiento), §7.7 del spec: la calificación con
 * estrellas de un pedido entregado, en la misma pantalla que ya arma la
 * Task 7. Archivo nuevo (no `order-screen.test.tsx`) porque el brief de esta
 * tarea lo lista así — mismos mocks de `expo-router`/`store/cart`/
 * `store/session` que ese archivo, por la misma razón: la pantalla los
 * necesita para montar.
 */

let mockSearchParams: Record<string, string> = { id: 'ord-1' };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => mockSearchParams,
}));

jest.mock('@/store/cart', () => ({
  useCart: () => ({ restoreLastOrder: jest.fn() }),
}));

jest.mock('@/store/session', () => ({
  useSession: () => ({
    user: { id: 'user-1', email: 'cliente@example.com', name: 'Cliente', role: 'customer' },
    isHydrated: true,
    signIn: jest.fn(),
    signOut: jest.fn(),
  }),
}));

// Importado después de los jest.mock de arriba.
// eslint-disable-next-line import/first
import OrderScreen from '@/app/(customer)/order/[id]';

const BASE_ORDER: OrderDto = {
  id: 'ord-1',
  orderNumber: 1043,
  status: 'delivered',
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
  deliveryCode: 'AB12',
  statusHistory: [
    { status: 'pending_acceptance', at: '2026-12-28T19:00:00-03:00' },
    { status: 'accepted', at: '2026-12-28T19:45:00-03:00' },
    { status: 'on_the_way', at: '2026-12-28T20:03:00-03:00' },
    { status: 'delivered', at: '2026-12-28T20:12:00-03:00' },
  ],
  rating: null,
};

const AYER = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

/** Monta la pantalla con `BASE_ORDER` (más los overrides) y espera a que esté lista — mismo patrón que `order-screen.test.tsx`. */
async function pantallaLista(overrides: Partial<OrderDto> = {}) {
  const order = { ...BASE_ORDER, ...overrides };
  (api.order as jest.Mock).mockResolvedValue(order);
  await render(<OrderScreen />);
  await screen.findByText(`Pedido #${BASE_ORDER.orderNumber}`);
}

/**
 * Cada paso envuelto en su propio `act(async () => ...)`: un `fireEvent`
 * suelto no alcanza a que React aplique el cambio de estado antes del paso
 * siguiente (p. ej. el botón de enviar sigue viendo `stars === 0` si no se
 * espera a que la estrella presionada termine de re-renderizar) — mismo
 * patrón que ya usa `order-screen.test.tsx` para "al apretar 'volver a
 * chequear'".
 */
async function pressStar(n: number) {
  await act(async () => {
    fireEvent.press(screen.getByTestId(`order-rating-star-${n}`));
  });
}

async function writeComment(text: string) {
  await act(async () => {
    fireEvent.changeText(screen.getByTestId('order-rating-comment'), text);
  });
}

beforeEach(() => {
  mockSearchParams = { id: 'ord-1' };
  jest.spyOn(api, 'order');
  jest.spyOn(api, 'rateOrder').mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('OrderScreen — calificación', () => {
  it('ofrece calificar sólo un pedido entregado y sin calificar', async () => {
    await pantallaLista({ status: 'delivered', rating: null });

    expect(screen.getByTestId('order-rating-form')).toBeOnTheScreen();
  });

  it('no ofrece calificar un pedido en camino', async () => {
    await pantallaLista({ status: 'on_the_way' });

    expect(screen.queryByTestId('order-rating-form')).toBeNull();
  });

  it('manda las estrellas y el comentario', async () => {
    await pantallaLista({ status: 'delivered', rating: null });

    await pressStar(4);
    await writeComment('muy rica');
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(api.rateOrder).toHaveBeenCalledWith('ord-1', 4, 'muy rica'));
  });

  it('se puede calificar sin escribir nada', async () => {
    await pantallaLista({ status: 'delivered', rating: null });

    await pressStar(5);
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(api.rateOrder).toHaveBeenCalledWith('ord-1', 5, null));
  });

  it('dos toques seguidos mandan una sola calificación', async () => {
    await pantallaLista({ status: 'delivered', rating: null });

    await pressStar(3);
    // Los dos toques van en el mismo `act`: así los dos corren contra el
    // mismo render, sin que un re-render de por medio le muestre al segundo
    // que el primero ya está en vuelo — es justo el caso que el guard por
    // `ref` (no por estado) tiene que cubrir en `rating-form.tsx`. El aviso
    // de consola "overlapping act() calls" que esto imprime es ruido
    // esperado de ejercitar la carrera de verdad (el handler en vuelo del
    // primer toque sigue resolviendo mientras el segundo ya se despachó) —
    // sin este `act` que espera al final, el envío del primer toque queda
    // sin resolver del todo y se filtra al próximo test.
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(api.rateOrder).toHaveBeenCalledTimes(1));
  });

  it('un 409 no le muestra un error al cliente: el pedido ya está calificado', async () => {
    (api.rateOrder as jest.Mock).mockRejectedValue(new ApiError(409, 'ya fue calificado'));
    await pantallaLista({ status: 'delivered', rating: null });

    await pressStar(5);
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(screen.getByTestId('order-rating-given')).toBeOnTheScreen());
    expect(screen.queryByText(/no pudimos/i)).toBeNull();
  });

  it('un 409 muestra la calificación real guardada, no la que se tocó acá (Minor de la revisión final)', async () => {
    (api.rateOrder as jest.Mock).mockRejectedValue(new ApiError(409, 'ya fue calificado'));
    await pantallaLista({ status: 'delivered', rating: null });

    // La calificación real, guardada por otro dispositivo, puede ser
    // distinta a la que se tocó en éste — acá se tocan 5 estrellas pero el
    // otro aparato puso 3; el refetch tiene que traer la de verdad.
    (api.order as jest.Mock).mockResolvedValueOnce({
      ...BASE_ORDER,
      rating: { stars: 3, comment: 'de otro aparato', createdAt: AYER },
    });

    await pressStar(5);
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(screen.getByTestId('order-rating-given')).toBeOnTheScreen());
    expect(screen.getByTestId('order-rating-given')).toHaveTextContent('★ ★ ★ ☆ ☆', { exact: false });
  });

  it('un fallo real (no 409) muestra un error y se puede reintentar (Important 6 de la revisión final)', async () => {
    (api.rateOrder as jest.Mock).mockRejectedValueOnce(new ApiError(500, 'falló el servidor'));
    await pantallaLista({ status: 'delivered', rating: null });

    await pressStar(4);
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(screen.getByTestId('order-rating-error')).toBeOnTheScreen());
    // El formulario sigue ahí (no se perdió la estrella tocada): se puede
    // reintentar sin volver a elegir todo de nuevo.
    expect(screen.getByTestId('order-rating-form')).toBeOnTheScreen();

    (api.rateOrder as jest.Mock).mockResolvedValue(undefined);
    await act(async () => {
      fireEvent.press(screen.getByTestId('order-rating-submit'));
    });

    await waitFor(() => expect(screen.getByTestId('order-rating-given')).toBeOnTheScreen());
    expect(screen.queryByTestId('order-rating-error')).toBeNull();
  });

  it('muestra las estrellas ya puestas en vez del formulario', async () => {
    await pantallaLista({ status: 'delivered', rating: { stars: 4, comment: null, createdAt: AYER } });

    expect(screen.getByTestId('order-rating-given')).toBeOnTheScreen();
    expect(screen.queryByTestId('order-rating-form')).toBeNull();
  });
});
