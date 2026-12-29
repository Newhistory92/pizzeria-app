'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { exchangeGoogleToken, renderGoogleSignInButton } from '../../lib/auth/google';
import { saveSession } from '../../lib/auth/session';
import type { Role } from '../../lib/auth/session';
import { SURFACE_CHROME } from '../../lib/ui/surface';

/** Único acceso al dashboard: un `customer` o `rider` nunca entra, aunque el login con Google haya salido bien. */
const DASHBOARD_ROLES: ReadonlySet<Role> = new Set(['admin', 'staff']);

const NO_ACCESS_MESSAGE =
  'No tenés acceso al panel. Si creés que es un error, hablá con el dueño.';
const EXCHANGE_FAILED_MESSAGE = 'No pudimos iniciar sesión con Google. Probá de nuevo.';
const GOOGLE_LOAD_FAILED_MESSAGE =
  'No pudimos cargar el inicio de sesión de Google. Probá de nuevo.';

export default function LoginPage() {
  const router = useRouter();
  const buttonContainerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const container = buttonContainerRef.current;
    if (!container) {
      return;
    }

    let cancelled = false;

    async function handleCredential(idToken: string) {
      setError(null);
      setIsLoading(true);
      try {
        const session = await exchangeGoogleToken(idToken);
        if (!DASHBOARD_ROLES.has(session.user.role)) {
          if (!cancelled) {
            setError(NO_ACCESS_MESSAGE);
          }
          return;
        }
        saveSession(session);
        router.push('/');
      } catch {
        if (!cancelled) {
          setError(EXCHANGE_FAILED_MESSAGE);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    renderGoogleSignInButton(container, (idToken) => {
      void handleCredential(idToken);
    }).catch(() => {
      if (!cancelled) {
        setError(GOOGLE_LOAD_FAILED_MESSAGE);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <div className={`flex flex-col items-center gap-8 rounded-[var(--radius-lg)] px-10 py-12 ${SURFACE_CHROME}`}>
        <div className="flex flex-col items-center gap-2">
          <span className="text-[length:var(--font-size-display)] font-semibold text-[color:var(--color-text-primary)]">
            Pizzería
          </span>
          <p className="text-[length:var(--font-size-base)] text-[color:var(--color-text-muted)]">
            Panel administrativo
          </p>
        </div>

        <div
          ref={buttonContainerRef}
          aria-label="Iniciar sesión con Google"
          aria-busy={isLoading}
          className={isLoading ? 'pointer-events-none opacity-50' : undefined}
        />

        {isLoading && (
          <p role="status" className="text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]">
            Iniciando sesión…
          </p>
        )}

        {error && (
          <p role="alert" className="text-[length:var(--font-size-sm)] text-[color:var(--color-danger)]">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
