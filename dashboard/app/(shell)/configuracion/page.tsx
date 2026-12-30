'use client';

import { useState } from 'react';
import { SessionGate, useGateSession } from '../../../components/session/session-gate';
import { StoreStatusCard } from '../../../components/config/store-status-card';
import { HoursEditor } from '../../../components/config/hours-editor';
import { GeneralSettings } from '../../../components/config/general-settings';
import { ZoneMap } from '../../../components/config/zone-map';
import { ZoneList } from '../../../components/config/zone-list';
import { ZoneEditor } from '../../../components/config/zone-editor';
import { StaffTab } from '../../../components/config/staff-tab';
import { CatalogLookupsTab } from '../../../components/config/catalog-lookups-tab';
import { useZones } from '../../../lib/config/use-config';
import type { AdminZone } from '../../../lib/config/types';
import { SURFACE_RAISED } from '../../../lib/ui/surface';
import { BUTTON_BASE } from '../../../components/stock/movement-form';

type ConfigTab = 'local' | 'zonas' | 'personal' | 'catalogo';

/** `null` = editor cerrado (se ve la lista); `{ zone: null }` = alta; `{ zone: AdminZone }` = edición de ESA zona. */
type ZoneEditorTarget = { zone: AdminZone | null } | null;

/**
 * `/configuracion`: mismo gate admin-only anidado que `/marketing`/`/stock`
 * (ver el comentario grande de `MarketingPage`) — con la misma diferencia
 * explícita a propósito: SIN `theme-ops-light`. Configuración es, igual que
 * Marketing, una pantalla de Sistema/Negocio (`nav-items.ts`), no de
 * Operación — `theme-ops-light` queda reservado para las pantallas que sí
 * lo son (p. ej. Stock).
 */
export default function ConfiguracionPage() {
  return (
    <SessionGate requiredRoles={['admin']}>
      <ConfiguracionScreen />
    </SessionGate>
  );
}

const TAB_BUTTON_CLASS = (active: boolean) =>
  `rounded-t-[var(--radius-md)] px-3 py-2 text-[length:var(--font-size-sm)] font-semibold ${
    active ? 'text-[color:var(--color-text-primary)]' : 'text-[color:var(--color-text-muted)]'
  }`;

/**
 * Contenido real de la pantalla — igual que `MarketingScreen`/
 * `StockScreen`, sólo llega a montarse (y a disparar `useZones`) cuando el
 * `SessionGate` de arriba ya confirmó rol `admin`. `token`/`currentEmail`
 * se calculan ACÁ, antes de cualquier hook, con el `if (!session) return
 * null` recién DESPUÉS de todos ellos — mismo patrón que las otras dos
 * pantallas.
 *
 * Cuatro pestañas (Local / Zonas / Personal / Catálogo), arranca en Local:
 * - **Local**: `StoreStatusCard` (Task 9) + `HoursEditor` (Task 10) +
 *   `GeneralSettings` (Task 11).
 * - **Zonas**: `ZoneList` (Task 13) y `ZoneMap` (Task 12) juntos, compartiendo
 *   la misma `useZones` (Task 8) pedida una sola vez acá — ninguno de los
 *   dos vuelve a pedirla por su cuenta. Clickear una fila de la lista
 *   (`onSelect`) resalta esa zona en el mapa (`highlightedZoneId`).
 *   Abrir el editor (`onEdit`/`onNew` de la lista) reemplaza lista+mapa por
 *   `ZoneEditor` (Task 14) — `onClose` vuelve a mostrarlos. Hasta que la
 *   consulta trae datos no se muestra ninguno de los dos: una lista vacía
 *   diría "no hay zonas" sin saberlo, e invitaría a crearlas de nuevo.
 * - **Personal**: `StaffTab` (Task 15), con el email de la sesión actual
 *   (`currentEmail`) para que nunca pueda desactivarse ni cambiar su propio
 *   rol.
 * - **Catálogo**: `CatalogLookupsTab` — alta/edición/baja de categorías y
 *   tamaños, los dos selectores que el editor de productos necesita
 *   poblados y que antes sólo se podían cargar escribiendo directo en la
 *   base.
 *
 * La API key de Google Maps se lee de `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`
 * (decisión del dueño, ver el comentario grande de `zone-map.tsx`: este
 * proyecto no tiene todavía una key real) — sin ella, `ZoneMap` se degrada
 * solo, sin que esta pantalla tenga que saber nada de ese estado.
 */
function ConfiguracionScreen() {
  const session = useGateSession();
  const token = session?.accessToken ?? '';
  const currentEmail = session?.user.email ?? '';

  const [tab, setTab] = useState<ConfigTab>('local');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<ZoneEditorTarget>(null);

  const zonesQuery = useZones(token);
  const zones = zonesQuery.data;

  if (!session) {
    return null;
  }

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  function handleEditZone(zone: AdminZone) {
    setEditorTarget({ zone });
  }

  function handleNewZone() {
    setEditorTarget({ zone: null });
  }

  function handleCloseEditor() {
    setEditorTarget(null);
  }

  return (
    <div className="flex min-h-full flex-col gap-4 bg-[color:var(--color-bg)] px-4 py-4">
      <h1 className="text-[length:var(--font-size-xl)] font-semibold text-[color:var(--color-text-primary)]">
        Configuración
      </h1>

      <div
        role="tablist"
        aria-label="Secciones de Configuración"
        className="flex gap-2 border-b border-[color:var(--color-line)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'local'}
          onClick={() => setTab('local')}
          className={TAB_BUTTON_CLASS(tab === 'local')}
        >
          Local
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'zonas'}
          onClick={() => setTab('zonas')}
          className={TAB_BUTTON_CLASS(tab === 'zonas')}
        >
          Zonas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'personal'}
          onClick={() => setTab('personal')}
          className={TAB_BUTTON_CLASS(tab === 'personal')}
        >
          Personal
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'catalogo'}
          onClick={() => setTab('catalogo')}
          className={TAB_BUTTON_CLASS(tab === 'catalogo')}
        >
          Catálogo
        </button>
      </div>

      {tab === 'local' && (
        <>
          <StoreStatusCard token={token} />
          <HoursEditor token={token} />
          <GeneralSettings token={token} />
        </>
      )}

      {tab === 'zonas' &&
        (zones === undefined ? (
          <section className={`${SURFACE_RAISED} flex flex-col gap-3 rounded-[var(--radius-lg)] p-4`}>
            <h2 className="text-[length:var(--font-size-md)] font-semibold text-[color:var(--color-text-primary)]">
              Zonas de entrega
            </h2>
            {zonesQuery.isError ? (
              <>
                <p role="alert" className="text-[length:var(--font-size-sm)] font-semibold text-[color:var(--color-danger)]">
                  No se pudieron cargar las zonas de entrega.
                </p>
                <button
                  type="button"
                  onClick={() => void zonesQuery.refetch()}
                  className={`${BUTTON_BASE} self-start border-[color:var(--border-glass-strong)] bg-[color:var(--color-card-overlay-soft)] text-[color:var(--color-text-primary)]`}
                >
                  Reintentar
                </button>
              </>
            ) : (
              <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
                Cargando zonas…
              </p>
            )}
          </section>
        ) : editorTarget === null ? (
          <>
            <ZoneList
              token={token}
              zones={zones}
              selectedZoneId={selectedZoneId}
              onSelect={setSelectedZoneId}
              onEdit={handleEditZone}
              onNew={handleNewZone}
            />
            <ZoneMap apiKey={apiKey} zones={zones} highlightedZoneId={selectedZoneId} />
          </>
        ) : (
          <ZoneEditor token={token} zone={editorTarget.zone} apiKey={apiKey} onClose={handleCloseEditor} />
        ))}

      {tab === 'personal' && <StaffTab token={token} currentEmail={currentEmail} />}

      {tab === 'catalogo' && <CatalogLookupsTab token={token} />}
    </div>
  );
}
