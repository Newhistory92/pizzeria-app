import type { SessionUser } from '../../lib/auth/session';
import { SURFACE_CHROME } from '../../lib/ui/surface';

interface TopbarProps {
  /** Usuario de la sesión activa (tarea 6); alimenta el menú de cuenta. */
  user: SessionUser;
  /** Migas de pan, de la raíz a la página actual. Vacío muestra "Inicio". */
  breadcrumbs?: string[];
  /** Estado del local. El buscador ⌘K queda para la tarea que tenga algo que buscar. */
  storeOpen?: boolean;
}

export function Topbar({ user, breadcrumbs = [], storeOpen = true }: TopbarProps) {
  return (
    <header className={`flex h-16 flex-shrink-0 items-center justify-between gap-4 rounded-[var(--radius-lg)] px-6 ${SURFACE_CHROME}`}>
      <nav
        aria-label="Migas de pan"
        className="flex items-center gap-2 text-[length:var(--font-size-sm)] text-[color:var(--color-text-muted)]"
      >
        {breadcrumbs.length > 0 ? (
          breadcrumbs.map((crumb, index) => (
            <span key={crumb} className="flex items-center gap-2">
              {index > 0 && <span aria-hidden="true">/</span>}
              <span
                className={
                  index === breadcrumbs.length - 1
                    ? 'text-[color:var(--color-text-primary)]'
                    : undefined
                }
              >
                {crumb}
              </span>
            </span>
          ))
        ) : (
          <span className="text-[color:var(--color-text-primary)]">Inicio</span>
        )}
      </nav>

      <div className="flex items-center gap-4">
        <span className="flex items-center gap-2 rounded-[var(--radius-md)] bg-[color:var(--color-card-overlay-soft)] px-3 py-1.5 text-[length:var(--font-size-sm)] text-[color:var(--color-text-secondary)]">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              storeOpen ? 'bg-[color:var(--color-success)]' : 'bg-[color:var(--color-danger)]'
            }`}
          />
          {storeOpen ? 'Local abierto' : 'Local cerrado'}
        </span>

        <button
          type="button"
          className="flex items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 text-[length:var(--font-size-sm)] text-[color:var(--color-text-primary)] transition-colors duration-200 ease-[var(--easing-standard)] hover:bg-[color:var(--color-card-overlay-soft)]"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[color:var(--color-accent-soft)] text-[length:var(--font-size-xs)] font-semibold text-[color:var(--color-accent-text)]"
          >
            {user.name.charAt(0).toUpperCase()}
          </span>
          <span>{user.name}</span>
        </button>
      </div>
    </header>
  );
}
