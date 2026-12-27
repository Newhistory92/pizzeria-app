import { useEffect } from 'react';
import { useRouter } from 'expo-router';

import { useSession } from '@/store/session';

/**
 * Guardia compartida — hallazgo I2 de la revisión final. `apiFetch` (Task 4,
 * `lib/api/client.ts`) borra la sesión globalmente ante CUALQUIER 401, de
 * cualquier pantalla — pero `address.tsx`, `checkout.tsx` y `order/[id].tsx`
 * nunca escuchaban ese cambio: si la sesión se cae a mitad de esas pantallas
 * (token revocado, o simplemente vencido mientras el cliente completaba el
 * checkout), el cliente sólo veía el error genérico de la llamada que falló
 * ("no pudimos crear tu pedido"), y cualquier reintento salía igual, sin
 * token — sin ninguna salida hacia el login.
 *
 * Se usa en las tres pantallas que requieren sesión; redirige a
 * `/(customer)/login` en cuanto `useSession().user` es `null` (ya hidratada
 * la sesión) mientras la pantalla sigue montada — esto cubre tanto "nunca
 * hubo sesión" (no debería llegarse a estas pantallas sin login, pero si
 * pasara, es lo correcto) como "la sesión se cayó a mitad de camino".
 *
 * `addressId`, si se pasa, viaja de vuelta al login en la URL (p. ej.
 * `checkout.tsx` conserva el suyo, igual que ya hace al mandar a la pantalla
 * de dirección con `?addressId=`) — `login.tsx`/`dev-login.tsx` lo leen para
 * volver directo al checkout después de loguearse de nuevo, en vez de mandar
 * siempre a la pantalla de dirección. Sin `addressId` (caso de
 * `address.tsx`/`order/[id].tsx`, que no lo necesitan) no hay nada que
 * agregar a la URL.
 *
 * Firma específica a propósito (no un `Record<string, string>` genérico):
 * es el único dato que hoy hace falta preservar, y las rutas tipadas de
 * `expo-router` verifican cada literal de ruta en tiempo de compilación —
 * construir la URL a mano con un `URLSearchParams` arbitrario perdería esa
 * verificación.
 */
export function useRedirectOnSignOut(options?: { addressId?: string }): void {
  const { user, isHydrated } = useSession();
  const router = useRouter();
  const addressId = options?.addressId;

  useEffect(() => {
    if (!isHydrated || user) {
      return;
    }

    if (addressId) {
      router.replace(`/(customer)/login?addressId=${addressId}`);
    } else {
      router.replace('/(customer)/login');
    }
  }, [isHydrated, user, router, addressId]);
}
