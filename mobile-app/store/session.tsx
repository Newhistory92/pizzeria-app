import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';

import { ApiError, setAuthToken, setOnUnauthorized } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { AuthResponse } from '@/types/api';

/**
 * La sesión del cliente — Task 4 de la rebanada 2 (identidad y checkout).
 *
 * El token JWT es el único secreto de esta app: va a `expo-secure-store`,
 * nunca a `AsyncStorage` (ahí vive el carrito, `store/cart.tsx`). El usuario
 * en sí (`user`) no se persiste — se recompone siempre contra `GET /auth/me`,
 * así un token persistido pero ya vencido (u otro usuario, en el backend)
 * nunca deja datos viejos pegados en pantalla.
 */

export type SessionUser = AuthResponse['user'];

// Task 16 (rebanada 2, hallazgo de esta tarea): `expo-secure-store` valida la
// key con `/^[\w.-]+$/` del lado de JS (no sólo del lado nativo) — una key
// con '/' hace que CUALQUIER `signIn()` real tire "Invalid key provided to
// SecureStore" (nunca llega ni a tocar el token). Ningún test lo veía porque
// `session.test.tsx` mockea el módulo entero y nunca corre esa validación de
// verdad; lo destapó recién el recorrido de punta a punta de esta tarea
// (`journey.test.tsx`), que usa el módulo real. Corregido acá, no sólo
// reportado: es Task 4 de esta misma rebanada, no ajena a ella.
const STORAGE_KEY = 'pizzeria-app.session';

export interface UseSessionResult {
  user: SessionUser | null;
  /** `false` hasta que termina de leer y validar el token guardado al abrir. */
  isHydrated: boolean;
  signIn: (token: string) => Promise<void>;
  signOut: () => void;
}

const SessionContext = createContext<UseSessionResult | null>(null);

/**
 * Estado de sesión, uno solo para toda la app. Se monta una única vez en
 * `app/_layout.tsx`, por fuera de `CartProvider` — la sesión no depende del
 * carrito, y un 401 nunca tiene que tocarlo (Review Focus 1 del plan).
 *
 * Mismo patrón de hidratación que `CartProvider`: el primer render arranca
 * con `user: null` e `isHydrated: false` mientras se lee y valida el token
 * guardado, para no mostrar una sesión vacía antes de terminar de chequear.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);

  const signOut = useCallback(() => {
    setUser(null);
    setAuthToken(null);
    SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => {
      // Fire-and-forget: si falla el borrado, la sesión en memoria ya está
      // cerrada igual; a lo sumo el token viejo queda pegado en SecureStore.
    });
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      let token: string | null = null;
      try {
        token = await SecureStore.getItemAsync(STORAGE_KEY);
      } catch {
        // SecureStore inaccesible: seguimos sin sesión.
        token = null;
      }

      if (token) {
        setAuthToken(token);
        try {
          const me = await api.me();
          if (!cancelled) {
            setUser(me);
          }
        } catch (cause) {
          // Hallazgo I3 de la revisión final: antes, CUALQUIER falla de
          // `api.me()` acá (sin red, 500, el backend reiniciando) borraba el
          // token de 30 días — no sólo un 401 real. Abrir la app sin señal
          // dejaba al cliente deslogueado de mentira. Sólo un 401 real prueba
          // que el token es inválido (vencido o revocado); cualquier otro
          // error se trata como "no se pudo confirmar todavía", conservando
          // el token tal cual estaba para el próximo intento.
          if (cause instanceof ApiError && cause.status === 401) {
            setAuthToken(null);
            SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => {});
          }
          // Cualquier otro error: dejamos `authToken` y el token persistido
          // tal cual (ya seteados arriba) — no hay prueba de que la sesión
          // sea inválida, así que no se borra nada. `user` sigue en `null`
          // para este arranque; el próximo intento (otra pantalla, reabrir
          // la app) puede recuperarlo.
        }
      }

      if (!cancelled) {
        setIsHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // El gancho global de `lib/api/client.ts`: un 401 en CUALQUIER llamada, de
  // cualquier pantalla, en cualquier momento (no sólo al abrir la app) cierra
  // la sesión acá. Se desregistra al desmontar para no dejar un `signOut` de
  // una instancia vieja colgado del módulo.
  useEffect(() => {
    setOnUnauthorized(signOut);
    return () => setOnUnauthorized(null);
  }, [signOut]);

  const signIn = useCallback(async (token: string) => {
    await SecureStore.setItemAsync(STORAGE_KEY, token);
    setAuthToken(token);
    try {
      const me = await api.me();
      setUser(me);
    } catch (cause) {
      // Minor de la revisión final: si `api.me()` falla ACÁ (no al
      // arrancar), la pantalla que llamó a `signIn` va a mostrar "no
      // pudimos iniciar sesión" — no podemos dejar el token recién pegado
      // persistido como si el login hubiera funcionado.
      setAuthToken(null);
      SecureStore.deleteItemAsync(STORAGE_KEY).catch(() => {});
      throw cause;
    }
  }, []);

  const value = useMemo(
    () => ({ user, isHydrated, signIn, signOut }),
    [user, isHydrated, signIn, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** La sesión compartida de la app. Falla fuera de `SessionProvider` en vez de inventar una propia. */
export function useSession(): UseSessionResult {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error('useSession() necesita un <SessionProvider> por encima');
  }
  return value;
}
