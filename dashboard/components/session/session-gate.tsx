'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { clearSession, loadSession, sessionState } from '../../lib/auth/session';
import type { Role, Session } from '../../lib/auth/session';
import { apiFetch, onApiAuthError } from '../../lib/api/client';
import { ForbiddenError, SessionExpiredError } from '../../lib/api/errors';
import { ExpiryOverlay } from './expiry-overlay';

/**
 * Cada cuánto se reevalúa el reloj local y se repregunta `GET /auth/me`
 * (revisión final, findings 1 y 2: un único timer cubre las dos cosas).
 */
const REEVALUATE_INTERVAL_MS = 30_000;

type GateStatus =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'expired' }
  | { kind: 'forbidden' }
  | { kind: 'ok'; session: Session; expiring: boolean };

/** Lee la sesión guardada y la clasifica contra el reloj actual. Sin efectos: solo lectura. */
function evaluateSession(): GateStatus {
  const session = loadSession();
  const state = sessionState(session, Date.now());
  if (state === 'none') {
    return { kind: 'none' };
  }
  if (state === 'expired') {
    return { kind: 'expired' };
  }
  return { kind: 'ok', session: session as Session, expiring: state === 'expiring' };
}

/**
 * Sesión ya validada por el `SessionGate` más cercano (revisión final,
 * finding 3): `ShellChrome` la consume de acá en vez de volver a leer
 * `localStorage` por su cuenta, que duplicaba el riesgo de hidratación y la
 * lectura. `null` fuera de un `SessionGate` en estado `ok`.
 */
const GateSessionContext = createContext<Session | null>(null);

export function useGateSession(): Session | null {
  return useContext(GateSessionContext);
}

interface SessionGateProps {
  children: ReactNode;
  /** Si se pasa, además de pedir sesión válida exige que el rol de la sesión esté en esta lista. */
  requiredRoles?: Role[];
}

/**
 * Gate de UX para `app/(shell)`: decide entre mostrar los hijos, redirigir
 * a `/login`, bloquear la pantalla por sesión vencida, o mostrar un cartel
 * de "sin permiso". El backend sigue siendo la única autoridad real de
 * permisos (`RolesGuard` en cada request) — esto es una conveniencia de
 * interfaz para no mostrar una pantalla rota, no una reimplementación de
 * esa autorización.
 *
 * Cierra riesgos encontrados en la revisión final de todo el branch:
 *
 * - **Finding 1 (timer periódico):** además de reevaluar al montar, al
 *   volver a primer plano (`visibilitychange`/`focus`) y ante un 401/403,
 *   corre un `setInterval` que relee el reloj cada `REEVALUATE_INTERVAL_MS`.
 *   Es el único camino para una pantalla de cocina que queda en primer
 *   plano y en foco toda una jornada sin hacer ningún llamado a la API
 *   (p. ej. si todo le llega por socket): sin el timer, ni el aviso previo
 *   ni el bloqueo final llegan a dispararse solos. Un tick tardío,
 *   throttleado o salteado (el navegador puede frenar timers en segundo
 *   plano) no puede dar una respuesta INCORRECTA — vuelve a leer
 *   `Date.now()` cada vez — solo puede llegar tarde, y los otros listeners
 *   siguen como camino rápido para "la tablet se durmió y se despertó".
 * - **Finding 2 (403 no es siempre revocación):** `RolesGuard` devuelve 403
 *   tanto para un empleado dado de baja como para un rol que simplemente no
 *   alcanza para un endpoint puntual (p. ej. `staff` pegándole a algo de
 *   `admin`). Solo `GET /auth/me` es el mecanismo que el propio backend
 *   documenta como observador de la revocación (ver el comentario de
 *   `AuthController.me`) — así que ahora es ESTE componente el que la
 *   repregunta en el mismo timer de arriba, y solo un 403 de ESA llamada
 *   (atrapado acá debajo, no por el canal compartido) fuerza `forbidden`.
 *   Un 403 de cualquier otra pantalla ya no llega al gate en absoluto (ver
 *   `lib/api/client.ts`: `apiFetch` dejó de avisar por el canal ante un
 *   403): se propaga como `ForbiddenError` normal para que quien hizo ese
 *   llamado puntual lo maneje (p. ej. un cartel inline), en vez de voltear
 *   toda la sesión. Un 401, en cambio, sigue siendo universal: el token en
 *   sí es inválido sin importar qué endpoint lo haya descubierto.
 * - **Finding 3 (hidratación):** el estado inicial es el literal `loading`,
 *   no el resultado de `evaluateSession()` — `evaluateSession()` lee
 *   `localStorage`, que en el server (Next.js sigue renderizando un
 *   `'use client'` en el servidor) no existe, así que un `useState` perezoso
 *   que la llamara de entrada producía un primer render distinto en servidor
 *   y cliente. Ahora la primera evaluación real corre recién dentro de un
 *   `useEffect`, que solo se ejecuta en el cliente: el primer render es
 *   idéntico (no renderiza nada) sin importar qué haya en `localStorage`.
 */
export function SessionGate({ children, requiredRoles }: SessionGateProps) {
  const router = useRouter();
  const [status, setStatus] = useState<GateStatus>({ kind: 'loading' });

  const reevaluate = useCallback(() => {
    setStatus(evaluateSession());
  }, []);

  // Primera evaluación real (Finding 3): corre solo en el cliente, nunca
  // durante el render inicial — ahí es donde se vuelve seguro leer
  // `localStorage`.
  useEffect(() => {
    reevaluate();
  }, [reevaluate]);

  // Reevalúa cada vez que la pestaña vuelve a primer plano — camino rápido
  // para el caso "la tablet estaba dormida y se despertó".
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        reevaluate();
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', reevaluate);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', reevaluate);
    };
  }, [reevaluate]);

  // Finding 1 + Finding 2: un único timer. Cada tick relee el reloj local
  // (mismo mecanismo que los listeners de arriba, para la pantalla que
  // nunca pierde el foco) y repregunta `GET /auth/me` (la única llamada
  // cuyo 403 es "este empleado fue dado de baja").
  useEffect(() => {
    const interval = setInterval(() => {
      reevaluate();
      void pollAuthMe();
    }, REEVALUATE_INTERVAL_MS);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reevaluate]);

  async function pollAuthMe(): Promise<void> {
    const session = loadSession();
    if (!session) {
      return;
    }
    try {
      await apiFetch('/auth/me', { token: session.accessToken });
    } catch (error) {
      // Un 403 de ESTA llamada puntual sí es la señal autoritativa de
      // revocación (Finding 2) — se decide acá, no a través del canal
      // compartido, porque solo el propio gate sabe que este 403 vino de
      // `/auth/me` y no de cualquier otro llamado de la app.
      if (error instanceof ForbiddenError) {
        setStatus({ kind: 'forbidden' });
      }
      // Un `SessionExpiredError` (401) ya viaja por `onApiAuthError` (abajo)
      // y deja `expired` igual; cualquier otro error (de red, por ejemplo)
      // se ignora acá — el próximo tick reintenta.
    }
  }

  // Canal de la Task 5/8: un 401 de CUALQUIER llamado fuerza `expired` sin
  // esperar al timer — un token inválido lo es sin importar qué endpoint lo
  // haya descubierto. Un 403 YA NO llega por acá (Finding 2): `apiFetch`
  // dejó de reportarlo por este canal, así que solo el poll de arriba puede
  // forzar `forbidden`.
  useEffect(
    () =>
      onApiAuthError((error) => {
        if (error instanceof SessionExpiredError) {
          setStatus({ kind: 'expired' });
        }
      }),
    [],
  );

  useEffect(() => {
    if (status.kind === 'none') {
      router.push('/login');
    } else if (status.kind === 'expired' || status.kind === 'forbidden') {
      // Una vez bloqueada la pantalla, la sesión guardada ya no sirve: un
      // refresh tiene que pedir login de nuevo, no reabrir el tablero viejo.
      clearSession();
    }
  }, [status.kind, router]);

  if (status.kind === 'loading' || status.kind === 'none') {
    return null;
  }

  if (status.kind === 'expired') {
    return <ExpiryOverlay />;
  }

  if (status.kind === 'forbidden') {
    return <ExpiryOverlay message="Ya no tenés acceso — volvé a entrar." />;
  }

  if (requiredRoles && !requiredRoles.includes(status.session.user.role)) {
    return <PermissionDenied />;
  }

  return (
    <GateSessionContext.Provider value={status.session}>
      {status.expiring && <ExpiryNotice />}
      {children}
    </GateSessionContext.Provider>
  );
}

function PermissionDenied() {
  return (
    <div className="flex h-full flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <p className="text-[length:var(--font-size-lg)] font-semibold text-[color:var(--color-text-primary)]">
        No tenés permiso para ver esta sección.
      </p>
      <p className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
        Si creés que es un error, hablá con el dueño.
      </p>
    </div>
  );
}

/** Aviso no bloqueante: no tapa el tablero, solo informa dentro de la ventana de 30 minutos antes de vencer. */
function ExpiryNotice() {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 bg-[color:var(--color-warning-soft)] px-4 py-2 text-center text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)]"
    >
      Tu sesión vence en menos de 30 minutos — volvé a entrar antes de que se corte.
    </p>
  );
}
