import type { ConnectionState } from '../../lib/realtime/socket';

interface ConnectionBannerProps {
  connection: ConnectionState;
}

/**
 * Franja persistente que cubre tanto `'disconnected'` como `'connecting'` y
 * un `'rejected'` todavía sin reconciliar contra `/auth/me` (Task 10, el
 * hallazgo del reviewer de la Task 3: un `rejected` puede ser un hiccup
 * transitorio de base de datos, no una revocación — mientras no se confirme
 * lo uno o lo otro, el socket reintenta solo y esta franja es exactamente lo
 * que corresponde mostrar, igual que en una caída de red común). Desaparece
 * apenas `connection === 'connected'`.
 */
export function ConnectionBanner({ connection }: ConnectionBannerProps) {
  if (connection === 'connected') {
    return null;
  }

  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 bg-[color:var(--color-warning-soft)] px-4 py-2 text-center text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-text-primary)]"
    >
      Sin conexión — reintentando
    </p>
  );
}
