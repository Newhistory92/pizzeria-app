import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import type { AdminZone, LatLng } from '../../lib/config/types';

/**
 * `ZoneMap` (Task 12) es la única frontera con Google Maps — igual que
 * `zone-map.test.tsx` mockea `@googlemaps/js-api-loader` entero para no
 * tocar la API real, este archivo mockea `ZoneMap` entero por un doble
 * simple que no sabe nada de mapas: sólo expone tres botones que simulan
 * "el admin terminó de dibujar/editar el camino" con tres formas distintas
 * (válida, de 2 puntos, autointersectada), más el mensaje de "sin mapa"
 * cuando `apiKey` no vino. Lo que SÍ es responsabilidad de este archivo es
 * probar que `ZoneEditor` reacciona bien a `onDraftPathChange` y respeta el
 * estado "sin mapa" — no volver a probar `ZoneMap` en sí (eso ya lo hace
 * `zone-map.test.tsx`).
 */
// `vi.hoisted` porque `vi.mock` se eleva por encima de los `imports` y de
// cualquier `const` de este archivo — mismo motivo que `zone-map.test.tsx`
// (ver su comentario de `vi.hoisted`): la factory de abajo necesita que
// estos caminos ya existan cuando se ejecuta.
const { VALID_TRIANGLE, TWO_POINTS, SELF_INTERSECTING } = vi.hoisted(() => ({
  VALID_TRIANGLE: [
    { lat: 10, lng: 20 },
    { lat: 11, lng: 21 },
    { lat: 10, lng: 22 },
  ],
  TWO_POINTS: [
    { lat: 1, lng: 1 },
    { lat: 2, lng: 2 },
  ],
  SELF_INTERSECTING: [
    { lat: 0, lng: 0 },
    { lat: 1, lng: 1 },
    { lat: 0, lng: 1 },
    { lat: 1, lng: 0 },
  ],
}));

vi.mock('./zone-map', () => ({
  ZoneMap: (props: {
    apiKey: string | undefined;
    onDraftPathChange?: (path: LatLng[]) => void;
    onUnavailable?: (message: string) => void;
  }) => {
    // Mismo patrón que el `ZoneMap` real: el aviso de "sin mapa" se dispara
    // en un efecto, nunca durante el render — evitar eso evita el warning
    // de React por actualizar el estado de otro componente (`ZoneEditor`)
    // en medio del render de éste.
    useEffect(() => {
      if (!props.apiKey) {
        props.onUnavailable?.('doble de test: sin mapa');
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.apiKey]);

    if (!props.apiKey) {
      return <p>doble de test: sin mapa</p>;
    }

    return (
      <div>
        <button type="button" onClick={() => props.onDraftPathChange?.(VALID_TRIANGLE)}>
          Simular dibujo válido
        </button>
        <button type="button" onClick={() => props.onDraftPathChange?.(TWO_POINTS)}>
          Simular dibujo de 2 puntos
        </button>
        <button type="button" onClick={() => props.onDraftPathChange?.(SELF_INTERSECTING)}>
          Simular dibujo autointersectado
        </button>
      </div>
    );
  },
}));

// Importa después del `vi.mock` de arriba (hoisted igual, pero así queda
// claro el orden de lectura — mismo criterio que `zone-map.test.tsx`).
import { ZoneEditor } from './zone-editor';

const TOKEN = 't0k3n';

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

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
}

function renderEditor(overrides: {
  zone?: AdminZone | null;
  apiKey?: string | undefined;
  onClose?: () => void;
} = {}) {
  const queryClient = createQueryClient();
  const onClose = overrides.onClose ?? vi.fn();
  // OJO: `'apiKey' in overrides ? ... : 'test-key'`, NUNCA `overrides.apiKey
  // ?? 'test-key'` — un `undefined` explícito (el caso "sin mapa" que varios
  // tests necesitan) es un valor intencional acá, y `??` lo pisaría con el
  // default.
  const apiKey = 'apiKey' in overrides ? overrides.apiKey : 'test-key';
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ZoneEditor token={TOKEN} zone={overrides.zone ?? null} apiKey={apiKey} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { ...utils, onClose };
}

function fillName(value: string) {
  fireEvent.change(screen.getByLabelText(/^nombre$/i), { target: { value } });
}

function fillFee(value: string) {
  fireEvent.change(screen.getByLabelText(/costo de envío/i), { target: { value } });
}

function fillEtaMin(value: string) {
  fireEvent.change(screen.getByLabelText(/tiempo estimado mínimo/i), { target: { value } });
}

function fillEtaMax(value: string) {
  fireEvent.change(screen.getByLabelText(/tiempo estimado máximo/i), { target: { value } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ZoneEditor', () => {
  it('da de alta una zona con su polígono', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.post('*/admin/zones', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(makeZone({ id: 'zone-new' }));
      }),
    );

    renderEditor({ zone: null });

    fillName('Zona nueva');
    fillFee('800,00');
    fillEtaMin('15');
    fillEtaMax('30');
    fireEvent.click(screen.getByRole('button', { name: 'Simular dibujo válido' }));

    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toEqual({
      name: 'Zona nueva',
      polygon: 'POLYGON((20 10, 21 11, 22 10, 20 10))',
      deliveryFeeCents: 80000,
      etaMinMinutes: 15,
      etaMaxMinutes: 30,
    });
  });

  it('no manda polygon cuando no se tocó la forma', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/zones/zone-1', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(makeZone({ deliveryFeeCents: 90000 }));
      }),
    );

    renderEditor({ zone: makeZone() });

    fillFee('900,00');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toEqual({
      name: 'Centro',
      deliveryFeeCents: 90000,
      etaMinMinutes: 20,
      etaMaxMinutes: 35,
    });
    expect(capturedBody).not.toHaveProperty('polygon');
  });

  it('manda polygon cuando sí se redibujó', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/zones/zone-1', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(makeZone());
      }),
    );

    renderEditor({ zone: makeZone() });

    fireEvent.click(screen.getByRole('button', { name: 'Simular dibujo válido' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toMatchObject({
      polygon: 'POLYGON((20 10, 21 11, 22 10, 20 10))',
    });
  });

  it('bloquea un polígono inválido sin llegar al backend', async () => {
    let requested = false;
    server.use(
      http.post('*/admin/zones', () => {
        requested = true;
        return HttpResponse.json(makeZone());
      }),
    );

    renderEditor({ zone: null });
    fillName('Zona nueva');
    fillFee('800,00');
    fillEtaMin('15');
    fillEtaMax('30');

    fireEvent.click(screen.getByRole('button', { name: 'Simular dibujo de 2 puntos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText(/al menos 3 puntos/i)).toBeInTheDocument();
    expect(requested).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Simular dibujo autointersectado' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText(/se cruza a sí misma/i)).toBeInTheDocument();
    expect(requested).toBe(false);
  });

  it('bloquea ETA mínimo mayor que el máximo', async () => {
    let requested = false;
    server.use(
      http.patch('*/admin/zones/zone-1', () => {
        requested = true;
        return HttpResponse.json(makeZone());
      }),
    );

    renderEditor({ zone: makeZone() });
    fillEtaMin('40');
    fillEtaMax('30');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText(/no puede ser mayor/i)).toBeInTheDocument();
    expect(requested).toBe(false);
  });

  it('muestra el mensaje del backend cuando rechaza la geometría', async () => {
    server.use(
      http.post('*/admin/zones', () =>
        HttpResponse.json({ message: 'El polígono es inválido (ej. se autointersecta)' }, { status: 400 }),
      ),
    );

    renderEditor({ zone: null });
    fillName('Zona nueva');
    fillFee('800,00');
    fillEtaMin('15');
    fillEtaMax('30');
    fireEvent.click(screen.getByRole('button', { name: 'Simular dibujo válido' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(await screen.findByText('El polígono es inválido (ej. se autointersecta)')).toBeInTheDocument();
  });

  it('sin mapa deja editar costo, ETA y nombre pero no dibujar', async () => {
    let capturedBody: unknown = null;
    server.use(
      http.patch('*/admin/zones/zone-1', async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(makeZone({ name: 'Centro renombrado' }));
      }),
    );

    renderEditor({ zone: makeZone(), apiKey: undefined });

    expect(screen.queryByRole('button', { name: 'Simular dibujo válido' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simular dibujo de 2 puntos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simular dibujo autointersectado' })).not.toBeInTheDocument();

    fillName('Centro renombrado');
    fillFee('800,00');
    fillEtaMin('20');
    fillEtaMax('35');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody).toEqual({
      name: 'Centro renombrado',
      deliveryFeeCents: 80000,
      etaMinMinutes: 20,
      etaMaxMinutes: 35,
    });
    expect(capturedBody).not.toHaveProperty('polygon');
  });

  it('en alta sin mapa, "Guardar" explica que hace falta el mapa', () => {
    renderEditor({ zone: null, apiKey: undefined });

    fillName('Zona nueva');
    fillFee('800,00');
    fillEtaMin('15');
    fillEtaMax('30');

    expect(screen.getByText(/hace falta el mapa/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  });
});
