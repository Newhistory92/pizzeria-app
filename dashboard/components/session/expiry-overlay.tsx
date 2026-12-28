'use client';

import { clearSession } from '../../lib/auth/session';

interface ExpiryOverlayProps {
  /** Mensaje mostrado; por defecto cubre el vencimiento por reloj (Review Focus 2). */
  message?: string;
}

const DEFAULT_MESSAGE = 'Sesión vencida — volvé a entrar';

/**
 * Bloqueo de pantalla completa. `SessionGate` lo muestra en vez de sus
 * hijos (no encima de ellos) — no hay nada "vivo" debajo que tapar, así
 * que una tablet que se quedó encendida toda la noche no puede seguir
 * mostrando datos viejos ni mandar requests de fondo sobre una pantalla
 * que el usuario cree vigente.
 */
export function ExpiryOverlay({ message = DEFAULT_MESSAGE }: ExpiryOverlayProps) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-[color:var(--color-bg)] px-6 text-center"
    >
      <p className="max-w-sm text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
        {message}
      </p>
      <a
        href="/login"
        onClick={() => clearSession()}
        className="rounded-[var(--radius-md)] bg-[color:var(--color-accent)] px-5 py-2.5 text-[length:var(--font-size-base)] font-medium text-[color:var(--color-accent-text-solid)] transition-colors duration-200 ease-[var(--easing-standard)] hover:bg-[color:var(--color-accent-hover)]"
      >
        Volver a entrar
      </a>
    </div>
  );
}
