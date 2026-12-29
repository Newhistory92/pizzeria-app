import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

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

// Hallazgo I2 de la revisión final — ver el mismo mock en
// `checkout-payment.test.tsx`: `order/[id].tsx` ahora necesita `useSession()`.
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
  deliveryCode: 'AB12',
  // Task 7: una fila de `accepted` ya cumplida a las 19:45 — mismos valores
  // que `order-timeline.test.ts` (Task 4), para poder reusar sus horas
  // exactas acá. El `status` de arriba se queda en `pending_acceptance` a
  // propósito: lo que importa para `trackingSteps`/`estimatedWindow` es el
  // historial, no el estado actual, y los tests viejos de este archivo
  // dependen de que ese `status` por defecto siga siendo `pending_acceptance`.
  statusHistory: [
    { status: 'pending_acceptance', at: '2026-12-28T19:00:00-03:00' },
    { status: 'accepted', at: '2026-12-28T19:45:00-03:00' },
  ],
  rating: null,
};

function syncCalls() {
  return (api.syncPayment as jest.Mock).mock.calls;
}

/**
 * Monta la pantalla con `BASE_ORDER` (más los overrides) y espera a que esté
 * lista — Task 7. Mismo mecanismo que el resto del archivo (`jest.spyOn` +
 * `mockResolvedValue` sobre `api.order`), sólo empaquetado en un helper para
 * no repetirlo en cada test nuevo.
 */
async function pantallaLista(overrides: Partial<OrderDto> = {}) {
  const order = { ...BASE_ORDER, ...overrides };
  (api.order as jest.Mock).mockResolvedValue(order);
  // Si el `status` de arriba es `pending_payment`, `useOrder` dispara su
  // propio lazo de verificación (Task 15) — sin mockear `syncPayment` acá
  // también, ese `POST .../payment/sync` pasaría por MSW y traería el
  // `fakeOrder` de `test/handlers.ts` (en `pending_acceptance`, un estado
  // vivo), pisando el `status` que este test eligió a propósito. Mismo
  // motivo que el mock equivalente de `order-live.test.ts`.
  (api.syncPayment as jest.Mock).mockResolvedValue(order);
  await render(<OrderScreen />);
  await screen.findByText(`Pedido #${BASE_ORDER.orderNumber}`);
}

/**
 * Simula que la red se cae: `api.order` empieza a fallar y el reloj avanza
 * lo suficiente (90 s) para que el hook (`useOrder`, Task 6) marque el
 * pedido como viejo — el umbral real es 45 s (`ORDER_STALE_THRESHOLD_MS`).
 */
async function caerLaRed() {
  (api.order as jest.Mock).mockRejectedValue(new NetworkError('sin red'));
  await jest.advanceTimersByTimeAsync(90_000);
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
  test('muestra la animación de carga mientras llega el pedido', async () => {
    let resolveOrder!: (order: OrderDto) => void;
    (api.order as jest.Mock).mockReturnValue(
      new Promise<OrderDto>((resolve) => {
        resolveOrder = resolve;
      }),
    );

    await render(<OrderScreen />);

    expect(screen.getByTestId('order-loading')).toBeOnTheScreen();

    resolveOrder({ ...BASE_ORDER });
    expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
    expect(screen.queryByTestId('order-loading')).toBeNull();
  });

  test('muestra número, estado y total', async () => {
    (api.order as jest.Mock).mockResolvedValue({ ...BASE_ORDER });

    await render(<OrderScreen />);

    expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
    // Fix de revisión (§7.5 del spec, Task 7): antes de que el local
    // confirme no se muestra NINGUNA hora — ni la ventana nueva ni la vieja
    // duración cruda ("Llega en 35–50 min") que esta pantalla mostraba acá
    // antes de esta tarea; esa duración es justo lo que el diseño pide
    // reemplazar, no algo que conviva con la ventana nueva.
    expect(screen.queryByText(/llega/i)).toBeNull();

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

  test('al apretar "volver a chequear" se nota que está chequeando', async () => {
    // El botón reconsultaba de verdad, pero nada cambiaba en pantalla: el
    // texto "Verificando pago…" ya estaba antes y seguía después, así que
    // parecía que apretarlo no hacía nada.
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

    const button = await screen.findByText(
      'volver a chequear',
      {},
      { timeout: 65_000, interval: 1_000 },
    );

    await act(async () => {
      fireEvent.press(button);
    });

    expect(screen.getByTestId('order-recheck')).toBeDisabled();
    expect(screen.getByText('chequeando…')).toBeOnTheScreen();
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

  test('con el pago rechazado de verdad deja de reintentar sin esperar al cron de expiración', async () => {
    // Fix round 1 (revisión, hallazgo Important confirmado contra el
    // backend): `confirmFromProvider` sólo avanza `status` cuando Mercado
    // Pago aprueba — si rechaza, `status` se queda en `'pending_payment'` y
    // sólo el cron de expiración lo mueve, hasta 30 minutos después.
    // `paymentStatus` sí refleja el rechazo de inmediato, así que la
    // pantalla tiene que mirarlo y no quedarse "verificando" ni reintentando.
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
      paymentStatus: 'pending',
    });
    (api.syncPayment as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'pending_payment',
      paymentStatus: 'rejected',
    });

    await render(<OrderScreen />);

    expect(await screen.findByText(/el pago fue rechazado/i)).toBeOnTheScreen();
    expect(screen.queryByText(/verificando pago/i)).toBeNull();

    // No debería seguir reintentando solo: avanzamos bastante más que el
    // primer reintento (2s) y seguimos viendo un único llamado a sync.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(syncCalls().length).toBe(1);

    // Tampoco se queda sin salida: ofrece devolver el pedido al carrito,
    // igual que un pedido vencido/rechazado por el local.
    expect(screen.getByText(/volver al carrito/i)).toBeOnTheScreen();

    // Hallazgo Important de la revisión del PR #27: antes de este arreglo
    // ninguna rama de la línea de estado se cumplía con un pago rechazado
    // (`order.status` sigue en `'pending_payment'`), así que no quedaba
    // ningún texto en `order-status`, y el ETA seguía mostrándose junto al
    // error como si el pedido fuera a llegar igual.
    expect(screen.getByTestId('order-status')).toHaveTextContent(/rechazado/i);
    expect(screen.queryByText(/llega en/i)).toBeNull();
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

  test('un pedido vencido no muestra la ventana de ETA (Minor de la revisión final)', async () => {
    (api.order as jest.Mock).mockResolvedValue({
      ...BASE_ORDER,
      paymentMethod: 'mercadopago',
      status: 'expired',
    });

    await render(<OrderScreen />);

    await screen.findByText('Pedido #1043');
    expect(screen.queryByText(/llega en/i)).toBeNull();
  });

  test('Minor de la revisión final: si no se pudo cargar el pedido, ofrece reintentar', async () => {
    (api.order as jest.Mock).mockRejectedValue(new NetworkError());

    await render(<OrderScreen />);

    const retryButton = await screen.findByTestId('order-load-retry');

    (api.order as jest.Mock).mockResolvedValue({ ...BASE_ORDER });
    await fireEvent.press(retryButton);

    expect(await screen.findByText('Pedido #1043')).toBeOnTheScreen();
  });
});

/**
 * Task 7 de la rebanada 3 (seguimiento), §7.7 del spec: los pasos, el
 * tiempo estimado, el código de entrega y el aviso de "viejo" en esta misma
 * pantalla, ya enganchados a `trackingSteps`/`estimatedWindow`/
 * `statusHeadline` (Task 4) e `isStale`/`lastUpdatedLabel` (Task 6).
 */
describe('OrderScreen — seguimiento', () => {
  beforeEach(() => {
    // `isRunningLate` compara contra la hora real del dispositivo
    // (`new Date()` adentro de la pantalla) — sin fijarla, estos tests
    // dependerían de a qué hora del día se corre la suite. La fijamos entre
    // `accepted` (19:45) y el fin de la ventana (19:55–20:05 con la zona
    // 10–20 min que usan estos tests) para que la ventana se vea "a tiempo"
    // salvo que el test mueva el reloj a propósito.
    jest.setSystemTime(new Date('2026-12-28T19:50:00-03:00'));
  });

  test('muestra los tres pasos, con la hora de los cumplidos', async () => {
    await pantallaLista();

    expect(screen.getByTestId('order-step-confirmado')).toHaveTextContent('19:45');
    expect(screen.getByTestId('order-step-entregado')).toBeOnTheScreen();
  });

  test('el titular no dice "listo" aunque el pedido esté listo', async () => {
    await pantallaLista({ status: 'ready' });

    expect(screen.getByTestId('order-status')).toHaveTextContent('El local está preparando tu pedido.');
    expect(screen.queryByText(/listo/i)).toBeNull();
  });

  test('muestra el tiempo estimado como dos horas, recién con el pedido confirmado', async () => {
    // Mismos valores que `order-timeline.test.ts` (accepted 19:45, zona
    // 10–20 min) para llegar a la ventana exacta del brief.
    await pantallaLista({ status: 'accepted', etaMinMinutes: 10, etaMaxMinutes: 20 });

    expect(screen.getByTestId('order-eta')).toHaveTextContent('Llega entre 19:55 y 20:05');
  });

  test('no muestra horas mientras el local no confirmó', async () => {
    await pantallaLista({ status: 'pending_acceptance' });

    expect(screen.queryByTestId('order-eta')).toBeNull();
    // Fix de revisión (§7.5 del spec): tampoco la vieja duración cruda —
    // antes de la confirmación no hay ninguna hora, ni la nueva ni la vieja.
    expect(screen.queryByText(/llega/i)).toBeNull();
  });

  test('pasada la hora de arriba del rango, el aviso de demora reemplaza la ventana (nunca las dos juntas)', async () => {
    // Fix de revisión (§7.5 del spec): "seguir mostrando 'llega entre 20:05
    // y 20:15' a las 20:40 es burlarse del cliente" — el aviso reemplaza la
    // ventana, no se le suma.
    await pantallaLista({ status: 'accepted', etaMinMinutes: 10, etaMaxMinutes: 20 });

    // A las 19:50 (fijada en el `beforeEach`), todavía no pasó ni el inicio
    // de la ventana (19:55) — se ve la ventana normal, sin aviso de demora.
    expect(screen.getByTestId('order-eta')).toHaveTextContent('Llega entre 19:55 y 20:05');
    expect(screen.queryByTestId('order-running-late')).toBeNull();

    // Pasa la hora de arriba del rango (20:05) y, con ella, una recarga en
    // vivo (Task 6, cada 20 s) que fuerza un nuevo render con la hora nueva.
    await act(async () => {
      jest.setSystemTime(new Date('2026-12-28T20:10:00-03:00'));
      await jest.advanceTimersByTimeAsync(20_000);
    });

    expect(screen.getByTestId('order-running-late')).toBeOnTheScreen();
    expect(screen.queryByTestId('order-eta')).toBeNull();
    expect(screen.queryByText(/llega entre/i)).toBeNull();
  });

  test('muestra la animación del repartidor sólo mientras el pedido está en camino', async () => {
    await pantallaLista({ status: 'on_the_way' });

    expect(screen.getByTestId('order-on-the-way-animation')).toBeOnTheScreen();
  });

  test('no muestra la animación del repartidor en otros estados', async () => {
    await pantallaLista({ status: 'accepted' });

    expect(screen.queryByTestId('order-on-the-way-animation')).toBeNull();
  });

  test('muestra el código de entrega una vez confirmado el pedido', async () => {
    await pantallaLista({ status: 'accepted', deliveryCode: 'K7M4' });

    expect(screen.getByTestId('order-delivery-code')).toHaveTextContent('K7M4');
  });

  test('no muestra el código mientras se verifica el pago', async () => {
    await pantallaLista({ status: 'pending_payment' });

    expect(screen.queryByTestId('order-delivery-code')).toBeNull();
  });

  test('no muestra el código una vez entregado el pedido', async () => {
    await pantallaLista({ status: 'delivered' });

    expect(screen.queryByTestId('order-delivery-code')).toBeNull();
  });

  test('no dibuja los pasos en los tres estados terminales de fracaso', async () => {
    // Fix de revisión (§7.6 del spec): "en los tres estados terminales de
    // fracaso no se dibujan los pasos" — el texto que ya existe (rechazado,
    // cancelado, vencido) dice todo lo que hay que decir.
    await pantallaLista({ status: 'expired', paymentMethod: 'mercadopago' });

    expect(screen.queryByTestId('order-timeline')).toBeNull();
  });

  test('avisa cuando los datos quedaron viejos', async () => {
    await pantallaLista();

    await act(async () => {
      await caerLaRed();
    });

    expect(screen.getByTestId('order-stale')).toBeOnTheScreen();
  });

  test('muestra la dirección de entrega debajo del total (Important 7 de la revisión final)', async () => {
    await pantallaLista({ address: { formattedAddress: 'Av. Libertador 1234', referenceNote: null } });

    expect(screen.getByTestId('order-address')).toHaveTextContent('Av. Libertador 1234');
  });

  test('el código de entrega lleva la leyenda para el repartidor (Important 7 de la revisión final)', async () => {
    await pantallaLista({ status: 'accepted', deliveryCode: 'K7M4' });

    expect(screen.getByText(/decíselo al repartidor/i)).toBeOnTheScreen();
  });

  test('la pantalla sigue mostrando todo lo suyo envuelta en un scroll (Important 8 de la revisión final)', async () => {
    // No hay forma de verificar desde un test unitario que el teclado deja
    // de tapar el campo de comentario en un dispositivo real — eso queda
    // pendiente de verificación manual (ver el informe de esta tarea). Esto
    // sólo confirma que el cambio de layout (envolver todo en `ScrollView`)
    // no se comió ningún testID existente.
    await pantallaLista({ status: 'delivered', rating: null });

    expect(screen.getByText('Pedido #1043')).toBeOnTheScreen();
    expect(screen.getByTestId('order-total')).toBeOnTheScreen();
    expect(screen.getByTestId('order-address')).toBeOnTheScreen();
    expect(screen.getByTestId('order-rating-form')).toBeOnTheScreen();
  });
});
