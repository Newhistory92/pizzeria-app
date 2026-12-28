import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../../test/msw/server';
import { SessionGate } from '../../../components/session/session-gate';
import { clearSession, saveSession } from '../../../lib/auth/session';
import type { Session, Role } from '../../../lib/auth/session';
import type { AdminZone, StaffAllowedEmail, StoreSettings } from '../../../lib/config/types';
import type { StoreStatus } from '../../../lib/orders/types';

const redirectSpy = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: redirectSpy }),
}));

/**
 * `ZoneMap` (Task 12) es la única frontera con Google Maps. Siguiendo el
 * mismo criterio que `zone-editor.test.tsx` (que también consume `ZoneMap`
 * y mockea el componente entero en vez de la librería de Google Maps: ver
 * su comentario grande), acá se hace lo mismo — la responsabilidad de esta
 * página es la DE WIRING (qué `apiKey`/`zones`/`highlightedZoneId` recibe
 * `ZoneMap`, nunca cómo dibuja el mapa de verdad, que ya prueba
 * `zone-map.test.tsx`). `MAP_UNAVAILABLE_MESSAGE` se reexporta del módulo
 * real (`importOriginal`) para que el criterio de aceptación 13 ("aparece
 * el estado sin mapa") se verifique contra el texto REAL del componente, no
 * una copia que podría divergir.
 */
vi.mock('../../../components/config/zone-map', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../components/config/zone-map')>();
  return {
    ...actual,
    ZoneMap: (props: { apiKey: string | undefined; zones: AdminZone[]; highlightedZoneId?: string | null }) => {
      if (!props.apiKey) {
        return <p>{actual.MAP_UNAVAILABLE_MESSAGE}</p>;
      }
      return (
        <div data-testid="zone-map-double">
          <p>{`Zonas en el mapa: ${props.zones.length}`}</p>
          <p>{`Zona resaltada: ${props.highlightedZoneId ?? 'ninguna'}`}</p>
        </div>
      );
    },
  };
});

// Importa después de los `vi.mock` de arriba (hoisted igual, pero así queda
// claro el orden de lectura — mismo criterio que `zone-map.test.tsx`/
// `zone-editor.test.tsx`).
import ConfiguracionPage from './page';

const TOKEN = 't0k3n';
const CURRENT_EMAIL = 'ana@pizzeria.com';

function aSession(role: Role): Session {
  return {
    accessToken: TOKEN,
    expiresAt: Date.now() + 60 * 60_000,
    user: { id: 'u1', email: CURRENT_EMAIL, name: 'Ana', role },
  };
}

function storeStatus(overrides: Partial<StoreStatus> = {}): StoreStatus {
  return { open: true, acceptingOrders: true, minOrderAmountCents: 125000, ...overrides };
}

function storeSettings(overrides: Partial<StoreSettings> = {}): StoreSettings {
  return {
    id: 1,
    acceptingOrders: true,
    minOrderAmountCents: 125000,
    reportDayCutoffHour: 4,
    timezone: 'America/Argentina/Buenos_Aires',
    ...overrides,
  };
}

function makeZone(overrides: Partial<AdminZone> = {}): AdminZone {
  return {
    id: 'zone-1',
    name: 'Centro',
    polygon: 'POLYGON((-68.54 -31.54, -68.53 -31.54, -68.53 -31.53, -68.54 -31.54))',
    deliveryFeeCents: 80000,
    etaMinMinutes: 20,
    etaMaxMinutes: 35,
    active: true,
    ...overrides,
  };
}

function makeStaffEntry(overrides: Partial<StaffAllowedEmail> = {}): StaffAllowedEmail {
  return {
    id: 'staff-1',
    email: CURRENT_EMAIL,
    role: 'admin',
    active: true,
    invitedBy: null,
    createdAt: '2026-12-01T15:30:00.000Z',
    ...overrides,
  };
}

/** Mocks por defecto de las cinco consultas que esta pantalla dispara — cada test pisa lo que le importa con `server.use(...)`. */
function mockDefaults() {
  server.use(
    http.get('*/store/status', () => HttpResponse.json(storeStatus())),
    http.get('*/admin/business-hours', () => HttpResponse.json([])),
    http.get('*/admin/store-settings', () => HttpResponse.json(storeSettings())),
    http.get('*/admin/zones', () => HttpResponse.json([])),
    http.get('*/admin/staff-emails', () => HttpResponse.json([])),
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <ConfiguracionPage />
      </SessionGate>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

beforeEach(() => {
  clearSession();
  redirectSpy.mockClear();
  mockDefaults();
});

afterEach(() => {
  clearSession();
  vi.unstubAllEnvs();
});

describe('/configuracion', () => {
  it('staff no entra', async () => {
    saveSession(aSession('staff'));

    renderPage();

    expect(await screen.findByText(/no tenés permiso/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Configuración' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('admin ve las tres pestañas y arranca en Local', async () => {
    saveSession(aSession('admin'));

    renderPage();

    const localTab = await screen.findByRole('tab', { name: 'Local' });
    expect(localTab).toHaveAttribute('aria-selected', 'true');

    const zonasTab = screen.getByRole('tab', { name: 'Zonas' });
    expect(zonasTab).toHaveAttribute('aria-selected', 'false');

    const personalTab = screen.getByRole('tab', { name: 'Personal' });
    expect(personalTab).toHaveAttribute('aria-selected', 'false');

    // Contenido de la pestaña Local: las tres piezas de las Tasks 9-11.
    expect(await screen.findByText('Estado ahora')).toBeInTheDocument();
    expect(await screen.findByText(/mínimo/i)).toBeInTheDocument();
  });

  it('la pestaña de zonas muestra el mapa y la lista, y seleccionar una zona la resalta en el mapa', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'fake-key');
    saveSession(aSession('admin'));
    server.use(
      http.get('*/admin/zones', () =>
        HttpResponse.json([makeZone({ id: 'zone-1', name: 'Centro' }), makeZone({ id: 'zone-2', name: 'Norte' })]),
      ),
    );

    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));

    expect(await screen.findByText('Centro')).toBeInTheDocument();
    expect(screen.getByText('Norte')).toBeInTheDocument();
    expect(await screen.findByText('Zonas en el mapa: 2')).toBeInTheDocument();
    expect(screen.getByText('Zona resaltada: ninguna')).toBeInTheDocument();

    // Seleccionar la fila de "Norte" en la lista (Task 13: el botón con
    // `aria-pressed` es el disparador de `onSelect`) propaga su id al mapa.
    fireEvent.click(screen.getByRole('button', { name: /Norte/ }));

    expect(await screen.findByText('Zona resaltada: zone-2')).toBeInTheDocument();
  });

  it('mientras las zonas cargan no dice que no hay ninguna', async () => {
    saveSession(aSession('admin'));
    server.use(http.get('*/admin/zones', () => new Promise(() => {})));

    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));

    expect(screen.getByText(/cargando zonas/i)).toBeInTheDocument();
    expect(screen.queryByText(/todavía no hay ninguna zona/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nueva zona' })).not.toBeInTheDocument();
  });

  it('si las zonas no cargan muestra el error, y "Reintentar" trae la lista', async () => {
    saveSession(aSession('admin'));
    server.use(http.get('*/admin/zones', () => HttpResponse.json({ message: 'x' }, { status: 500 })));

    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));

    expect(await screen.findByText(/no se pudieron cargar las zonas/i)).toBeInTheDocument();
    expect(screen.queryByText(/todavía no hay ninguna zona/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nueva zona' })).not.toBeInTheDocument();

    server.use(http.get('*/admin/zones', () => HttpResponse.json([makeZone({ name: 'Centro' })])));
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('Centro')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('con cero zonas de verdad sí muestra la lista vacía', async () => {
    saveSession(aSession('admin'));

    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));

    expect(await screen.findByText(/todavía no hay ninguna zona/i)).toBeInTheDocument();
  });

  it('abrir el editor desde la lista lo muestra, y cerrarlo vuelve a la lista', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'fake-key');
    saveSession(aSession('admin'));
    server.use(http.get('*/admin/zones', () => HttpResponse.json([makeZone({ id: 'zone-1', name: 'Centro' })])));

    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));
    await screen.findByText('Centro');

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));

    const dialog = await screen.findByRole('dialog', { name: 'Editar zona' });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Zonas de entrega' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Centro')).toBeInTheDocument();
  });

  it('le pasa la API key del entorno al mapa — sin la variable de entorno, aparece el estado sin mapa', async () => {
    saveSession(aSession('admin'));
    server.use(http.get('*/admin/zones', () => HttpResponse.json([makeZone()])));

    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Zonas' }));

    expect(await screen.findByText(/no se pudo mostrar el mapa de zonas/i)).toBeInTheDocument();
    expect(screen.queryByTestId('zone-map-double')).not.toBeInTheDocument();
  });

  it('la pestaña de personal recibe el email de la sesión', async () => {
    saveSession(aSession('admin'));
    server.use(
      http.get('*/admin/staff-emails', () =>
        HttpResponse.json([makeStaffEntry({ email: CURRENT_EMAIL }), makeStaffEntry({ id: 'staff-2', email: 'otra@pizzeria.com' })]),
      ),
    );

    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Personal' }));

    await screen.findByText(CURRENT_EMAIL);

    // Sólo la fila cuyo email coincide con el de la sesión actual (pasado
    // acá vía `currentEmail`, Task 15) muestra la explicación de
    // autobloqueo — prueba de que la página le pasó el email correcto, no
    // uno fijo ni vacío.
    expect(screen.getByText(/esta es tu propia cuenta/i)).toBeInTheDocument();
  });
});
