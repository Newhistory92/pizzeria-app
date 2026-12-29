import { fireEvent, render } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { API_BASE_URL } from '@/lib/api/client';
import { formatPriceARS } from '@/components/ui/price';
import type { ActivePromotionDto, PublicZoneDto, StoreStatusResponse } from '@/types/api';

import { server } from './server';

const mockPush = jest.fn();
// Important 1 de la revisión final: `useActiveOrder` ahora llama a
// `useFocusEffect` (re-exportado por `expo-router`) — sin este mock la
// pantalla ni montaría. Ningún test de este archivo ejercita el refetch en
// sí (eso vive en `active-order-banner.test.tsx`), así que alcanza con que
// no rompa el montaje.
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- mock, no es un componente de React
    require('react').useEffect(cb, [cb]);
  },
}));

const mockUseCart = jest.fn();
jest.mock('@/store/cart', () => ({
  ...jest.requireActual('@/store/cart'),
  useCart: () => mockUseCart(),
}));

// Task 9 de la rebanada 3 (seguimiento): el inicio ahora necesita
// `useSession()` (vía `useActiveOrder`, para la franja del pedido en
// curso) — mismo mock que `order-screen.test.tsx` usa para no tirar
// "useSession() necesita un <SessionProvider>". Sin usuario: ninguno de
// estos tests ejercita la franja (eso vive en `active-order-banner.test.tsx`),
// así que alcanza con una sesión sin loguear para que `useActiveOrder` no
// pida nada.
jest.mock('@/store/session', () => ({
  useSession: () => ({ user: null, isHydrated: true, signIn: jest.fn(), signOut: jest.fn() }),
}));

// Importado después de los jest.mock de arriba — la pantalla depende de
// expo-router, store/cart y store/session, todos interceptados.
// eslint-disable-next-line import/first
import HomeScreen from '@/app/(customer)/index';

function url(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const ZONE_CENTRO: PublicZoneDto = {
  id: 'zone-centro',
  name: 'Centro',
  deliveryFeeCents: 50000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
};

const OPEN_STATUS: StoreStatusResponse = {
  open: true,
  acceptingOrders: true,
  minOrderAmountCents: 100000,
  closesAt: '23:00',
  opensAt: null,
};

const CLOSED_BY_SCHEDULE_STATUS: StoreStatusResponse = {
  open: false,
  acceptingOrders: true,
  minOrderAmountCents: 100000,
  closesAt: null,
  opensAt: '18:00',
};

const PAUSED_STATUS: StoreStatusResponse = {
  open: true,
  acceptingOrders: false,
  minOrderAmountCents: 100000,
  closesAt: '23:00',
  opensAt: null,
};

const FREE_DELIVERY_PROMO: ActivePromotionDto = {
  id: 'promo-envio-gratis',
  name: 'Envío gratis en pedidos de fin de semana',
  discountType: 'free_delivery',
  discountPercent: null,
  discountAmountCents: null,
  maxDiscountAmountCents: null,
  imageUrl: null,
  imageThumbUrl: null,
  productId: null,
};

const PERCENT_PROMO_CON_FOTO: ActivePromotionDto = {
  id: 'promo-20-off',
  name: '20% off en combos',
  discountType: 'percent',
  discountPercent: 20,
  discountAmountCents: null,
  maxDiscountAmountCents: 200000,
  imageUrl: 'https://cdn.test/promo-20-off.webp',
  imageThumbUrl: 'https://cdn.test/promo-20-off-thumb.webp',
  productId: null,
};

function mockStoreStatus(status: StoreStatusResponse = OPEN_STATUS) {
  server.use(http.get(url('/store/status'), () => HttpResponse.json(status)));
}

function mockPromotions(promotions: ActivePromotionDto[] = []) {
  server.use(http.get(url('/promotions/active'), () => HttpResponse.json(promotions)));
}

function mockZonesList(zones: PublicZoneDto[] = [ZONE_CENTRO]) {
  server.use(http.get(url('/zones'), () => HttpResponse.json(zones)));
}

function mockCart(zoneId: string | null) {
  mockUseCart.mockReturnValue({
    cart: { items: [], comboIds: [], zoneId },
    isHydrated: true,
  });
}

beforeEach(() => {
  mockPush.mockClear();
  mockUseCart.mockReset();
  mockCart(null);
  mockPromotions([]);
  mockZonesList();
});

describe('HomeScreen', () => {
  it('muestra el logo de marca arriba de todo', async () => {
    mockStoreStatus(OPEN_STATUS);

    const { findByTestId } = await render(<HomeScreen />);

    await findByTestId('home-brand-logo-image');
  });

  it('abierto: dice "Abierto hasta las HH:MM" con closesAt', async () => {
    mockStoreStatus(OPEN_STATUS);

    const { findByText } = await render(<HomeScreen />);

    await findByText(/abierto hasta las 23:00/i);
  });

  it('cerrado por horario: dice que está cerrado y desde cuándo abre, con opensAt', async () => {
    mockStoreStatus(CLOSED_BY_SCHEDULE_STATUS);

    const { findByText, queryByText } = await render(<HomeScreen />);

    await findByText(/18:00/);
    expect(queryByText(/abierto hasta las/i)).not.toBeOnTheScreen();
  });

  it('cerrado sin próxima apertura (sin horarios cargados): no dice "null"', async () => {
    mockStoreStatus({ ...CLOSED_BY_SCHEDULE_STATUS, opensAt: null });

    const { findByTestId } = await render(<HomeScreen />);

    expect(await findByTestId('home-store-status-schedule')).toHaveTextContent('Cerrado por ahora.');
  });

  it('muestra cuántos productos hay en el carrito y lleva a él', async () => {
    mockStoreStatus(OPEN_STATUS);
    mockUseCart.mockReturnValue({
      cart: {
        items: [{ sizeId: 's', crustId: 'c', quantity: 2, halves: [] }],
        comboIds: ['combo'],
        zoneId: null,
      },
      isHydrated: true,
    });

    const { getByTestId } = await render(<HomeScreen />);

    expect(getByTestId('cart-bar-count')).toHaveTextContent('3 productos');
    await fireEvent.press(getByTestId('cart-bar'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/cart');
  });

  it('pausado (acceptingOrders: false): mensaje distinto al de cerrado por horario', async () => {
    mockStoreStatus(PAUSED_STATUS);

    const { findByText, queryByText, getByTestId } = await render(<HomeScreen />);

    // Sigue diciendo que está abierto por horario (closesAt) — el pausado es
    // un estado aparte.
    await findByText(/abierto hasta las 23:00/i);

    const pausedMessage = getByTestId('home-store-status-paused');
    expect(pausedMessage).toBeOnTheScreen();
    // El mensaje de pausado no debe ser el mismo texto que el de "cerrado
    // por horario" (no hay ningún opensAt en este caso, así que tampoco
    // podría confundirse con ese texto).
    expect(queryByText(/abre a las/i)).not.toBeOnTheScreen();
  });

  it('con zona elegida: muestra nombre, costo de envío y rango de ETA', async () => {
    mockStoreStatus(OPEN_STATUS);
    mockZonesList([ZONE_CENTRO]);
    mockCart('zone-centro');

    const { findByText } = await render(<HomeScreen />);

    await findByText('Centro');
    await findByText(formatPriceARS(ZONE_CENTRO.deliveryFeeCents));
    await findByText(/20.{1,3}35 min/);
  });

  it('con una promo de envío gratis vigente dice "Envío gratis", no el costo de la zona', async () => {
    mockStoreStatus(OPEN_STATUS);
    mockZonesList([ZONE_CENTRO]);
    mockCart('zone-centro');
    mockPromotions([FREE_DELIVERY_PROMO]);

    const { findByText, getByTestId, queryByText } = await render(<HomeScreen />);

    await findByText('Centro');
    expect(getByTestId('home-zone-fee')).toHaveTextContent('Envío gratis');
    expect(queryByText(formatPriceARS(ZONE_CENTRO.deliveryFeeCents))).not.toBeOnTheScreen();
  });

  it('sin zona elegida: invita a elegirla, y el menú sigue accesible', async () => {
    mockStoreStatus(OPEN_STATUS);
    mockCart(null);

    const { getByTestId } = await render(<HomeScreen />);

    expect(getByTestId('home-zone-invite')).toBeOnTheScreen();
    expect(getByTestId('home-choose-zone-button')).toBeOnTheScreen();

    const menuButton = getByTestId('home-menu-button');
    expect(menuButton).toBeOnTheScreen();
    expect(menuButton.props.accessibilityState?.disabled).not.toBe(true);
  });

  it('una promoción con foto se muestra como banner del carrusel, no como línea de aviso', async () => {
    mockStoreStatus(OPEN_STATUS);
    mockPromotions([PERCENT_PROMO_CON_FOTO]);

    const { findByTestId, queryByText } = await render(<HomeScreen />);

    await findByTestId(`promo-banner-${PERCENT_PROMO_CON_FOTO.id}-image`);
    // El inicio ya no tiene el aviso de texto plano de promos (se sacó al
    // mover el carrusel acá) — el nombre de la promo no debería aparecer
    // como texto suelto, sólo como `accessibilityLabel` del banner.
    expect(queryByText(PERCENT_PROMO_CON_FOTO.name)).toBeNull();
  });

  it('muestra el botón de cuenta, que lleva a "Mi cuenta"', async () => {
    mockStoreStatus(OPEN_STATUS);

    const { getByTestId } = await render(<HomeScreen />);

    await fireEvent.press(getByTestId('home-account-button'));
    expect(mockPush).toHaveBeenCalledWith('/(customer)/account');
  });

  it('con el local cerrado, el acceso al menú sigue disponible', async () => {
    mockStoreStatus(CLOSED_BY_SCHEDULE_STATUS);

    const { findByText, getByTestId } = await render(<HomeScreen />);

    await findByText(/18:00/);

    const menuButton = getByTestId('home-menu-button');
    expect(menuButton.props.accessibilityState?.disabled).not.toBe(true);

    await fireEvent.press(menuButton);
    expect(mockPush).toHaveBeenCalled();
  });
});
