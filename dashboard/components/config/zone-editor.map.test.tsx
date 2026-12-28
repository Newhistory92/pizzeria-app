import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../test/msw/server';
import { FakeMap, draftPolygons, lastMap, resetFakeGoogleMaps } from '../../test/fake-google-maps';
import type { AdminZone } from '../../lib/config/types';

/**
 * `ZoneEditor` con el `ZoneMap` REAL (sólo se reemplaza la librería de
 * Google). `zone-editor.test.tsx` mockea `ZoneMap` entero y por eso no puede
 * ver los errores de la interacción entre los dos: el encuadre que se
 * repetía en cada render, y la carga de la forma guardada contada como una
 * edición del admin.
 */
vi.mock(
  '@googlemaps/js-api-loader',
  async () => (await import('../../test/fake-google-maps')).fakeLoaderModule,
);

import { ZoneEditor } from './zone-editor';
import { SAN_JUAN_CENTER } from './zone-map';

const ZONE_PATH = [
  { lat: -31.64, lng: -68.64 },
  { lat: -31.64, lng: -68.63 },
  { lat: -31.63, lng: -68.63 },
];

const ZONE: AdminZone = {
  id: 'zone-1',
  name: 'Pocito',
  polygon: 'POLYGON((-68.64 -31.64, -68.63 -31.64, -68.63 -31.63, -68.64 -31.64))',
  deliveryFeeCents: 80000,
  etaMinMinutes: 20,
  etaMaxMinutes: 35,
  active: true,
};

function editorTree(queryClient: QueryClient, zone: AdminZone | null) {
  return (
    <QueryClientProvider client={queryClient}>
      <ZoneEditor token="t0k3n" zone={zone} apiKey="test-key" onClose={() => {}} />
    </QueryClientProvider>
  );
}

async function renderEditor(zone: AdminZone | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(editorTree(queryClient, zone));
  await waitFor(() => expect(screen.queryByText('Cargando el mapa…')).not.toBeInTheDocument());
  // El mensaje desaparece en el commit; esto deja correr también los efectos
  // que dibujan y encuadran.
  await act(async () => {});
  return { ...utils, rerenderWith: (next: AdminZone | null) => utils.rerender(editorTree(queryClient, next)) };
}

function type(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function capturePatch() {
  const captured: { body: unknown } = { body: null };
  server.use(
    http.patch('*/admin/zones/zone-1', async ({ request }) => {
      captured.body = await request.json();
      return HttpResponse.json(ZONE);
    }),
  );
  return captured;
}

beforeEach(resetFakeGoogleMaps);

describe('ZoneEditor con el ZoneMap real', () => {
  it('en un alta centra el mapa una sola vez: ni escribir ni clickear vértices lo mueve', async () => {
    await renderEditor(null);
    const map = lastMap();
    expect(map.setCenter).toHaveBeenCalledTimes(1);
    expect(map.setCenter).toHaveBeenCalledWith(SAN_JUAN_CENTER);

    type(/^nombre$/i, 'P');
    type(/^nombre$/i, 'Po');
    type(/costo de envío/i, '900,00');
    for (const point of ZONE_PATH) {
      act(() => map.clickAt(point));
    }
    act(() => draftPolygons()[0].dragVertex(0, { lat: -31.65, lng: -68.65 }));
    type(/^nombre$/i, 'Pocito');

    expect(FakeMap.instances).toHaveLength(1);
    expect(draftPolygons()).toHaveLength(1);
    expect(map.setCenter).toHaveBeenCalledTimes(1);
    expect(map.setZoom).toHaveBeenCalledTimes(1);
    expect(map.fitBounds).not.toHaveBeenCalled();
  });

  it('al abrir una zona existente encuadra su forma, una sola vez', async () => {
    await renderEditor(ZONE);
    const map = lastMap();
    expect(map.framedPoints()).toEqual([ZONE_PATH]);

    type(/^nombre$/i, 'Pocito sur');
    act(() => draftPolygons()[0].dragVertex(0, { lat: -31.65, lng: -68.65 }));
    act(() => draftPolygons()[0].dragVertex(0, { lat: -31.66, lng: -68.66 }));
    type(/costo de envío/i, '900,00');

    expect(map.framedPoints()).toEqual([ZONE_PATH]);
    expect(map.setCenter).not.toHaveBeenCalled();
    expect(map.setZoom).not.toHaveBeenCalled();
  });

  it('arrastrar vértices nunca destruye ni reescribe el polígono vivo', async () => {
    await renderEditor(ZONE);
    const polygon = draftPolygons()[0];

    act(() => polygon.dragVertex(0, { lat: -31.65, lng: -68.65 }));
    act(() => polygon.dragVertex(1, { lat: -31.66, lng: -68.62 }));

    expect(draftPolygons()).toHaveLength(1);
    expect(polygon.setMap).not.toHaveBeenCalled();
    expect(polygon.setPath).not.toHaveBeenCalled();
  });

  it('cambiar sólo el costo de una zona existente no reenvía polygon', async () => {
    const captured = capturePatch();
    await renderEditor(ZONE);

    type(/costo de envío/i, '900,00');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured.body).not.toBeNull());
    expect(captured.body).toEqual({
      name: 'Pocito',
      deliveryFeeCents: 90000,
      etaMinMinutes: 20,
      etaMaxMinutes: 35,
    });
  });

  it('arrastrar un vértice sí manda el polygon nuevo', async () => {
    const captured = capturePatch();
    await renderEditor(ZONE);

    act(() => draftPolygons()[0].dragVertex(0, { lat: -31.65, lng: -68.65 }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    await waitFor(() => expect(captured.body).not.toBeNull());
    expect(captured.body).toMatchObject({
      polygon: 'POLYGON((-68.65 -31.65, -68.63 -31.64, -68.63 -31.63, -68.65 -31.65))',
    });
  });

  it('pasar a editar otra zona encuadra la nueva y tampoco cuenta como edición', async () => {
    const captured = capturePatch();
    const { rerenderWith } = await renderEditor({ ...ZONE, id: 'zone-0', polygon: 'POLYGON((1 1, 2 1, 2 2, 1 1))' });

    rerenderWith(ZONE);

    await waitFor(() => expect(lastMap().framedPoints()).toEqual([ZONE_PATH]));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(captured.body).not.toBeNull());
    expect(captured.body).not.toHaveProperty('polygon');
  });
});
