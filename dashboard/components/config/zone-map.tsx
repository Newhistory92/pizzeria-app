'use client';

import { Loader } from '@googlemaps/js-api-loader';
import { useEffect, useRef, useState } from 'react';
import type { AdminZone, LatLng } from '../../lib/config/types';
import { wktToPath } from '../../lib/config/polygon';
import { SURFACE_RAISED } from '../../lib/ui/surface';

/**
 * Mapa de zonas de entrega (Task 12) — la ÚNICA frontera del dashboard con
 * Google Maps. Todo lo demás de la pestaña de zonas (lista, formulario de
 * costo/ETA, Task 7, Task 13) tiene que poder testearse sin este módulo.
 *
 * Decisión del dueño (diseño, 2026-12-24): este proyecto no tiene todavía
 * una API key de Google Maps. Este componente NUNCA puede romper el resto
 * de la pantalla cuando falta la key o el script no carga — se degrada a
 * `MAP_UNAVAILABLE_MESSAGE` y listo, jamás a una caja de texto para pegar el
 * WKT a mano.
 *
 * Toda conversión de coordenadas (WKT ↔ `LatLng[]`) pasa por
 * `lib/config/polygon.ts` (Task 7) — este archivo solo sabe dibujar con la
 * librería de Google Maps, no reimplementa esa lógica.
 *
 * `@googlemaps/js-api-loader` se fija a la serie 1.x a propósito: desde la
 * 2.0 la clase `Loader` queda deprecada y directamente tira un error al
 * instanciarla (reemplazada por las funciones sueltas `setOptions`/
 * `importLibrary`). La 1.x todavía trae la clase `Loader` con
 * `loader.importLibrary(nombre)` como API estable y no reemplazada — es la
 * que se mockea en los tests de este archivo.
 *
 * DESVÍO DEL PLAN (comprobado con `@types/google.maps@3.67.1`, la versión
 * vigente): el plan original pedía dibujar zonas nuevas con la librería
 * `drawing` y su `DrawingManager`. Esa librería está deprecada — Google la
 * retiró de la Maps JavaScript API a partir de la versión 3.65 — y el
 * `.d.ts` instalado ya lo refleja: `DrawingManager` quedó como una clase
 * vacía sin `setMap`/`setDrawingMode`/opciones de dibujo, así que ni
 * compila ni funcionaría contra la API real. Por eso ninguna de las dos
 * acá: zonas nuevas se arman con clicks sobre el mapa (cada click agrega un
 * vértice a un `Polygon` editable; a partir del tercer punto el polígono ya
 * es válido y el admin sigue ajustándolo arrastrando sus propios vértices,
 * función nativa y no deprecada de `Polygon`), y la edición de una zona
 * existente arranca directo con ese mismo `Polygon` editable. Solo se carga
 * la librería `maps` (para `Map`/`Polygon`) y `core` (para `LatLngBounds`).
 *
 * ADVERTENCIA DE REVISIÓN: no hay ninguna API key disponible en este
 * ambiente, así que nada de lo que toca la librería real de Google Maps
 * (creación del `Map`, dibujo de `Polygon`, el flujo de clicks para armar
 * una zona nueva, `fitBounds`) se pudo probar contra la API real — solo
 * contra el mock de `@googlemaps/js-api-loader` de `zone-map.test.tsx`.
 * Queda pendiente de verificación manual el día que exista una key
 * (criterios 8/9/10 del plan), y en particular el reemplazo del
 * `DrawingManager` por clicks es un diseño nuevo, no el que describía el
 * plan original — vale la pena que alguien lo revise con una key real antes
 * de darlo por bueno.
 */

/** Centro de la ciudad de San Juan, Argentina — viewport por defecto del mapa. */
export const SAN_JUAN_CENTER: LatLng = { lat: -31.5375, lng: -68.5364 };

/**
 * Texto exacto del estado sin mapa: sin API key, o si el script de Google
 * Maps no llega a cargar. Nunca se reemplaza por una caja de texto para
 * pegar el polígono a mano.
 */
export const MAP_UNAVAILABLE_MESSAGE =
  'No se pudo mostrar el mapa de zonas. Podés seguir viendo y editando el nombre, el costo y los tiempos de cada zona sin el mapa.';

const CITY_ZOOM = 13;

const ZONE_COLOR = '#2563eb';
const HIGHLIGHTED_ZONE_COLOR = '#f97316';
const DRAFT_COLOR = '#16a34a';

export interface ZoneMapProps {
  apiKey: string | undefined;
  zones: AdminZone[];
  highlightedZoneId?: string | null;
  /** `null`/`undefined` = sin modo dibujo. Cualquier otro valor = modo dibujo/edición. */
  draftPath?: LatLng[] | null;
  onDraftPathChange?: (path: LatLng[]) => void;
  onUnavailable?: (message: string) => void;
}

type MapState = 'loading' | 'ready' | 'unavailable';

function pathFromPolygon(polygon: google.maps.Polygon): LatLng[] {
  const mvcPath = polygon.getPath();
  const points: LatLng[] = [];
  for (let i = 0; i < mvcPath.getLength(); i += 1) {
    const point = mvcPath.getAt(i);
    points.push({ lat: point.lat(), lng: point.lng() });
  }
  return points;
}

function samePath(a: LatLng[] | null | undefined, b: LatLng[] | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  return a.every((point, index) => point.lat === b[index].lat && point.lng === b[index].lng);
}

export function ZoneMap({
  apiKey,
  zones,
  highlightedZoneId = null,
  draftPath = null,
  onDraftPathChange,
  onUnavailable,
}: ZoneMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const mapRef = useRef<google.maps.Map | null>(null);
  const mapsLibraryRef = useRef<google.maps.MapsLibrary | null>(null);
  const coreLibraryRef = useRef<google.maps.CoreLibrary | null>(null);

  const zonePolygonsRef = useRef<google.maps.Polygon[]>([]);
  const draftPolygonRef = useRef<google.maps.Polygon | null>(null);
  const draftListenersRef = useRef<google.maps.MapsEventListener[]>([]);
  const draftClickListenerRef = useRef<google.maps.MapsEventListener | null>(null);
  const lastEmittedPathRef = useRef<LatLng[] | null>(null);

  // Las props que son callbacks se leen desde una ref dentro de los efectos
  // de abajo a propósito: si fueran parte de los arrays de dependencias, una
  // función nueva en cada render del padre (lo más común) reinstanciaría el
  // `Loader` o redibujaría el mapa en cada render — justo lo que el plan
  // pide evitar ("el Loader se instancia una vez aunque el componente
  // re-renderice con zonas nuevas").
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;
  const onDraftPathChangeRef = useRef(onDraftPathChange);
  onDraftPathChangeRef.current = onDraftPathChange;

  const [state, setState] = useState<MapState>(apiKey ? 'loading' : 'unavailable');

  // Carga del script de Maps — depende SOLO de `apiKey`. Re-renderizar con
  // zonas, highlight o draftPath nuevos no tiene que tocar el Loader ni
  // recrear el `google.maps.Map`.
  useEffect(() => {
    if (!apiKey) {
      setState('unavailable');
      onUnavailableRef.current?.(MAP_UNAVAILABLE_MESSAGE);
      return;
    }

    let cancelled = false;
    setState('loading');

    const loader = new Loader({ apiKey });

    Promise.all([loader.importLibrary('maps'), loader.importLibrary('core')])
      .then(([mapsLibrary, coreLibrary]) => {
        if (cancelled || !containerRef.current) {
          return;
        }
        mapsLibraryRef.current = mapsLibrary;
        coreLibraryRef.current = coreLibrary;

        const map = new mapsLibrary.Map(containerRef.current, {
          center: SAN_JUAN_CENTER,
          zoom: CITY_ZOOM,
        });
        mapRef.current = map;
        setState('ready');
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setState('unavailable');
        onUnavailableRef.current?.(MAP_UNAVAILABLE_MESSAGE);
      });

    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  // Dibuja cada zona como `Polygon` y encuadra el mapa. Las zonas inactivas
  // se ven con menos opacidad; la resaltada (`highlightedZoneId`) se ve con
  // trazo más grueso y otro color.
  useEffect(() => {
    if (state !== 'ready') {
      return;
    }
    const map = mapRef.current;
    const mapsLibrary = mapsLibraryRef.current;
    const coreLibrary = coreLibraryRef.current;
    if (!map || !mapsLibrary || !coreLibrary) {
      return;
    }

    zonePolygonsRef.current.forEach((polygon) => polygon.setMap(null));
    zonePolygonsRef.current = [];

    const bounds = new coreLibrary.LatLngBounds();
    let hasPoints = false;

    for (const zone of zones) {
      let path: LatLng[];
      try {
        path = wktToPath(zone.polygon);
      } catch {
        // Un WKT inválido no tiene que tirar abajo el mapa entero — se
        // salta esa zona. No debería pasar: el backend valida el polígono
        // antes de guardarlo.
        continue;
      }
      if (path.length === 0) {
        continue;
      }

      const isHighlighted = zone.id === highlightedZoneId;
      const polygon = new mapsLibrary.Polygon({
        paths: path,
        map,
        clickable: false,
        strokeColor: isHighlighted ? HIGHLIGHTED_ZONE_COLOR : ZONE_COLOR,
        strokeOpacity: zone.active ? 0.9 : 0.35,
        strokeWeight: isHighlighted ? 3 : 1.5,
        fillColor: isHighlighted ? HIGHLIGHTED_ZONE_COLOR : ZONE_COLOR,
        fillOpacity: zone.active ? 0.35 : 0.1,
      });
      zonePolygonsRef.current.push(polygon);

      for (const point of path) {
        bounds.extend(point);
        hasPoints = true;
      }
    }

    if (hasPoints) {
      map.fitBounds(bounds);
    } else {
      map.setCenter(SAN_JUAN_CENTER);
      map.setZoom(CITY_ZOOM);
    }
  }, [state, zones, highlightedZoneId]);

  // Modo dibujo/edición: `draftPath` controla si hay un polígono editable
  // en el mapa. `null`/`undefined` apaga el modo dibujo. Un array vacío deja
  // que el admin arme la zona desde cero clickeando puntos sobre el mapa
  // (ver DESVÍO DEL PLAN en el comentario de arriba — el `DrawingManager`
  // de la librería `drawing` está deprecado y no es usable); un array con
  // puntos (edición de una zona existente) arranca directo con un polígono
  // editable en esos puntos.
  useEffect(() => {
    if (state !== 'ready') {
      return;
    }
    const map = mapRef.current;
    const mapsLibrary = mapsLibraryRef.current;
    if (!map || !mapsLibrary) {
      return;
    }

    function clearDraftListeners() {
      draftListenersRef.current.forEach((listener) => listener.remove());
      draftListenersRef.current = [];
    }

    function clearClickListener() {
      if (draftClickListenerRef.current) {
        draftClickListenerRef.current.remove();
        draftClickListenerRef.current = null;
      }
    }

    function emitDraftPath(polygon: google.maps.Polygon) {
      const path = pathFromPolygon(polygon);
      lastEmittedPathRef.current = path;
      onDraftPathChangeRef.current?.(path);
    }

    function attachDraftPolygonListeners(polygon: google.maps.Polygon) {
      clearDraftListeners();
      const mvcPath = polygon.getPath();
      draftListenersRef.current.push(
        mvcPath.addListener('insert_at', () => emitDraftPath(polygon)),
        mvcPath.addListener('remove_at', () => emitDraftPath(polygon)),
        mvcPath.addListener('set_at', () => emitDraftPath(polygon)),
      );
    }

    function attachDraftPolygon(polygon: google.maps.Polygon) {
      draftPolygonRef.current = polygon;
      attachDraftPolygonListeners(polygon);
      emitDraftPath(polygon);
    }

    function teardownDraft() {
      clearClickListener();
      clearDraftListeners();
      if (draftPolygonRef.current) {
        draftPolygonRef.current.setMap(null);
        draftPolygonRef.current = null;
      }
      lastEmittedPathRef.current = null;
    }

    if (draftPath === null || draftPath === undefined) {
      teardownDraft();
      return;
    }

    // El `draftPath` que acabamos de emitir nosotros mismos (el admin
    // arrastró un vértice, o agregó uno clickeando el mapa) vuelve acá como
    // prop en el próximo render — no hay que volver a sincronizar el
    // polígono con sus propios datos, eso reiniciaría el gesto y podría
    // disparar un loop de eventos.
    if (samePath(draftPath, lastEmittedPathRef.current)) {
      return;
    }

    if (draftPath.length === 0) {
      // Sin puntos todavía: cada click sobre el mapa agrega un vértice. A
      // partir del tercer punto el polígono ya es una forma válida y el
      // admin sigue ajustándolo arrastrando sus propios vértices (función
      // nativa de `Polygon editable`) — se deja de escuchar clicks del
      // mapa en ese momento para no seguir agregando puntos sin querer.
      if (draftPolygonRef.current) {
        draftPolygonRef.current.setMap(null);
        draftPolygonRef.current = null;
        clearDraftListeners();
      }
      if (!draftClickListenerRef.current) {
        const clickedVertices: LatLng[] = [];
        draftClickListenerRef.current = map.addListener(
          'click',
          (event: google.maps.MapMouseEvent) => {
            if (!event.latLng) {
              return;
            }
            clickedVertices.push({ lat: event.latLng.lat(), lng: event.latLng.lng() });

            if (!draftPolygonRef.current) {
              const polygon = new mapsLibrary.Polygon({
                paths: clickedVertices,
                map,
                editable: true,
                strokeColor: DRAFT_COLOR,
                fillColor: DRAFT_COLOR,
              });
              attachDraftPolygon(polygon);
            } else {
              draftPolygonRef.current.setPath(clickedVertices);
              attachDraftPolygonListeners(draftPolygonRef.current);
              emitDraftPath(draftPolygonRef.current);
            }

            if (clickedVertices.length >= 3) {
              clearClickListener();
            }
          },
        );
      }
      return;
    }

    // Edición de una zona existente: ya hay puntos, se muestra directo un
    // polígono editable (sin escuchar clicks del mapa para agregar más).
    clearClickListener();
    if (draftPolygonRef.current) {
      draftPolygonRef.current.setPath(draftPath);
      attachDraftPolygonListeners(draftPolygonRef.current);
      lastEmittedPathRef.current = draftPath;
    } else {
      const polygon = new mapsLibrary.Polygon({
        paths: draftPath,
        map,
        editable: true,
        strokeColor: DRAFT_COLOR,
        fillColor: DRAFT_COLOR,
      });
      attachDraftPolygon(polygon);
    }
  }, [state, draftPath]);

  // El `<div ref={containerRef}>` es SIEMPRE el mismo nodo del DOM en todos
  // los estados — nunca se desmonta ni se reemplaza por otro — porque el
  // `google.maps.Map` se crea ahí apenas la carga del script resuelve
  // (dentro del efecto de arriba, antes de que `state` pase a `'ready'`).
  // Si este nodo se reemplazara por uno nuevo recién al llegar a `'ready'`,
  // el mapa ya creado quedaría enganchado al nodo viejo. Mientras no está
  // listo, el contenedor queda oculto (`hidden`) y se ve el mensaje de
  // estado encima.
  return (
    <div className={`${SURFACE_RAISED} relative overflow-hidden rounded-[var(--radius-lg)]`}>
      <div
        ref={containerRef}
        className={state === 'ready' ? 'h-[420px] w-full' : 'hidden'}
        aria-hidden={state === 'ready' ? undefined : true}
      />
      {state !== 'ready' && (
        <div className="flex min-h-[320px] flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-[length:var(--font-size-sm)] font-medium text-[color:var(--color-text-secondary)]">
            {state === 'loading' ? 'Cargando el mapa…' : MAP_UNAVAILABLE_MESSAGE}
          </p>
        </div>
      )}
    </div>
  );
}
