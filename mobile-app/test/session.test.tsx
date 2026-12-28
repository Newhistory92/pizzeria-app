import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

// No hay implementación web real de `expo-secure-store` y los tests corren en
// Node/jsdom: la mockeamos como módulo nativo, mismo patrón que
// `@react-native-async-storage/async-storage` (ver `jest.config.js`).
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

import * as SecureStore from 'expo-secure-store';

import { API_BASE_URL } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { CartProvider, useCart, type CartItem } from '@/store/cart';
import { SessionProvider, useSession } from '@/store/session';

import { server } from './server';

const url = (path: string) => `${API_BASE_URL}${path}`;

const SOME_ITEM: CartItem = {
  sizeId: 'size-1',
  crustId: 'crust-1',
  quantity: 1,
  halves: [{ productId: 'product-1', removedIngredientIds: [], addedOptionIds: [] }],
};

/** Mismo molde que un `SecureStore` real: guarda lo que se le pide, entre renders. */
let fakeSecureStore: Record<string, string> = {};

beforeEach(() => {
  fakeSecureStore = {};
  (SecureStore.getItemAsync as jest.Mock).mockReset();
  (SecureStore.setItemAsync as jest.Mock).mockReset();
  (SecureStore.deleteItemAsync as jest.Mock).mockReset();
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(fakeSecureStore[key] ?? null),
  );
  (SecureStore.setItemAsync as jest.Mock).mockImplementation((key: string, value: string) => {
    fakeSecureStore[key] = value;
    return Promise.resolve();
  });
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation((key: string) => {
    delete fakeSecureStore[key];
    return Promise.resolve();
  });
});

test('guarda el token y lo restaura al reabrir', async () => {
  const first = await renderHook(() => useSession(), { wrapper: SessionProvider });
  await waitFor(() => expect(first.result.current.isHydrated).toBe(true));
  expect(first.result.current.user).toBeNull();

  await act(async () => {
    await first.result.current.signIn('jwt-de-prueba');
  });
  expect(first.result.current.user?.id).toBe('user-1');

  await first.unmount();

  // Reabrir la app: un montaje nuevo, sin nada en memoria, lee el token que
  // quedó persistido y recompone `user` solo.
  const second = await renderHook(() => useSession(), { wrapper: SessionProvider });
  await waitFor(() => expect(second.result.current.isHydrated).toBe(true));
  expect(second.result.current.user?.id).toBe('user-1');
  await second.unmount();
});

test('un 401 del backend cierra la sesión y NO toca el carrito', async () => {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <SessionProvider>
        <CartProvider>{children}</CartProvider>
      </SessionProvider>
    );
  }

  const { result } = await renderHook(() => ({ session: useSession(), cart: useCart() }), { wrapper: Wrapper });

  await waitFor(() => expect(result.current.session.isHydrated).toBe(true));
  await waitFor(() => expect(result.current.cart.isHydrated).toBe(true));

  await act(async () => {
    await result.current.session.signIn('jwt-de-prueba');
  });
  expect(result.current.session.user?.id).toBe('user-1');

  await act(() => {
    result.current.cart.addItem(SOME_ITEM);
  });
  expect(result.current.cart.cart.items).toHaveLength(1);
  const itemsBefore = result.current.cart.cart.items;

  // Review Focus 1: la sesión expira a mitad del checkout — otra pantalla
  // (cotización, cupón, pago...) llama al backend con el token ya vencido.
  // `SessionProvider` no hizo esa llamada; se entera por el gancho global de
  // `lib/api/client.ts`.
  server.use(http.get(url('/auth/me'), () => HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })));

  await act(async () => {
    await expect(api.me()).rejects.toThrow();
  });

  await waitFor(() => expect(result.current.session.user).toBeNull());
  expect(result.current.cart.cart.items).toEqual(itemsBefore);
});

test('hallazgo I3 de la revisión final: un error que no es 401 al abrir conserva el token de 30 días', async () => {
  // Simula una sesión guardada de una apertura anterior.
  fakeSecureStore['pizzeria-app.session'] = 'jwt-viejo';

  // Sin red, o el backend reiniciando — nunca un 401 real.
  server.use(http.get(url('/auth/me'), () => HttpResponse.json({ message: 'Error interno' }, { status: 500 })));

  const { result } = await renderHook(() => useSession(), { wrapper: SessionProvider });
  await waitFor(() => expect(result.current.isHydrated).toBe(true));

  // Antes de este hallazgo, CUALQUIER falla de `api.me()` acá borraba el
  // token — no sólo un 401 real. `user` sigue en `null` (no se pudo
  // confirmar todavía), pero el token de 30 días sigue intacto para el
  // próximo intento.
  expect(result.current.user).toBeNull();
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(fakeSecureStore['pizzeria-app.session']).toBe('jwt-viejo');
});

test('el token va a SecureStore, no a AsyncStorage', async () => {
  const { result } = await renderHook(() => useSession(), { wrapper: SessionProvider });
  await waitFor(() => expect(result.current.isHydrated).toBe(true));

  await act(async () => {
    await result.current.signIn('jwt-de-prueba');
  });

  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('pizzeria-app.session', expect.any(String));
  expect(AsyncStorage.setItem).not.toHaveBeenCalledWith('pizzeria-app.session', expect.anything());
});
