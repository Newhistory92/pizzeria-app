'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { clearSession, loadSession, sessionState } from '../../lib/auth/session';
import type { Role, Session } from '../../lib/auth/session';
import { onApiAuthError } from '../../lib/api/client';
import { ForbiddenError, SessionExpiredError } from '../../lib/api/errors';
import { ExpiryOverlay } from './expiry-overlay';

type GateStatus =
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
 * Cierra dos riesgos del design doc:
 *
 * - Review Focus 1 (empleado dado de baja a mitad de turno): `apiFetch`
 *   avisa por `onApiAuthError` ante cualquier 401/403, sin importar si el
 *   token todavía no venció. Un 403 saca al usuario en el siguiente
 *   request, no espera al vencimiento del token.
 * - Review Focus 2 (la tablet pasó la noche encendida con la pestaña en
 *   segundo plano): la reevaluación corre al montar y al volver la
 *   pestaña a primer plano (`visibilitychange`/`focus`), leyendo
 *   `Date.now()` de nuevo en cada ocasión. No depende de un
 *   `setInterval`/`setTimeout` que la pestaña dormida pudo no haber
 *   corrido — ese es exactamente el modo de falla que este mecanismo
 *   evita.
 */
export function SessionGate({ children, requiredRoles }: SessionGateProps) {
  const router = useRouter();
  const [status, setStatus] = useState<GateStatus>(evaluateSession);

  const reevaluate = useCallback(() => {
    setStatus(evaluateSession());
  }, []);

  // Reevalúa cada vez que la pestaña vuelve a primer plano — el caso
  // concreto del Review Focus 2. El estado inicial ya sale de
  // `evaluateSession()` en el `useState` de arriba, así que no hace falta
  // repetirlo acá al montar (y hacerlo dispararía un `setState` síncrono
  // dentro del cuerpo del efecto, que es justo el patrón que evitamos).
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

  // Canal de la Task 5: cualquier 401/403 que `apiFetch` reciba en
  // cualquier pantalla del shell llega acá sin esperar a un timer.
  useEffect(
    () =>
      onApiAuthError((error) => {
        if (error instanceof ForbiddenError) {
          setStatus({ kind: 'forbidden' });
        } else if (error instanceof SessionExpiredError) {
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

  if (status.kind === 'none') {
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
    <>
      {status.expiring && <ExpiryNotice />}
      {children}
    </>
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
