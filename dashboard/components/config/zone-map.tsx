'use client';

import { Loader } from '@googlemaps/js-api-loader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

/** Un WKT inválido no tiene que tirar abajo el mapa entero: esa zona queda sin puntos. */
function zonePath(zone: AdminZone): LatLng[] {
  try {
    return wktToPath(zone.polygon);
  } catch {
    // No debería pasar: el backend valida el polígono antes de guardarlo.
    return [];
  }
}

/** Puntos a encuadrar: los de la zona resaltada o, si no hay ninguna, los de todas. */
function pointsToFrame(zones: AdminZone[], highlightedZoneId: string | null): LatLng[] {
  const highlighted = zones.find((zone) => zone.id === highlightedZoneId);
  const highlightedPath = highlighted ? zonePath(highlighted) : [];
  return highlightedPath.length > 0 ? highlightedPath : zones.flatMap(zonePath);
}

function fitToPoints(
  map: google.maps.Map,
  coreLibrary: google.maps.CoreLibrary,
  points: LatLng[],
) {
  const bounds = new coreLibrary.LatLngBounds();
  points.forEach((point) => bounds.extend(point));
  map.fitBounds(bounds);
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
      // Libera el `Map` ya creado (y cualquier listener que Google haya
      // atado internamente, p. ej. los de sus propios controles) al
      // desmontar, o antes de recrearlo si `apiKey` cambia — sin esto,
      // cada vez que `ZoneMap` se desmonta y se vuelve a montar (p. ej.
      // abrir y cerrar el editor de una zona en `/configuracion`, Task
      // 16, que remonta la lista+mapa al cerrar) queda una instancia de
      // `google.maps.Map` huérfana con sus listeners sin liberar, además
      // de las que ya dejaban sueltas los otros dos efectos de este
      // archivo (ver sus propios cleanups, abajo).
      //
      // `coreLibraryRef.current?.event` es el mismo `google.maps.event`
      // (vía `CoreLibrary.event` en `@types/google.maps`) que ya se
      // cargó con `loader.importLibrary('core')` — se usa esa referencia
      // en vez del global `google.maps.event` para no depender de que el
      // script real esté cargado en el entorno (los tests de este
      // archivo mockean `@googlemaps/js-api-loader` entero y nunca
      // definen `window.google`). El encadenado de `?.` cubre tanto el
      // mock de test (que no expone `event`) como el caso real de
      // desmontar antes de que la carga llegue a resolver.
      const map = mapRef.current;
      if (map) {
        coreLibraryRef.current?.event?.clearInstanceListeners?.(map);
      }
      mapRef.current = null;
      mapsLibraryRef.current = null;
      coreLibraryRef.current = null;
    };
  }, [apiKey]);

  // Dibuja cada zona como `Polygon`. Las zonas inactivas se ven con menos
  // opacidad; la resaltada (`highlightedZoneId`) se ve con trazo más grueso y
  // otro color. NUNCA mueve el mapa: el encuadre vive en su propio efecto,
  // más abajo.
  useEffect(() => {
    if (state !== 'ready') {
      return;
    }
    const map = mapRef.current;
    const mapsLibrary = mapsLibraryRef.current;
    if (!map || !mapsLibrary) {
      return;
    }

    zonePolygonsRef.current.forEach((polygon) => polygon.setMap(null));
    zonePolygonsRef.current = [];

    for (const zone of zones) {
      const path = zonePath(zone);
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
    }

    // Cleanup real (no sólo el clear-al-principio de este mismo efecto, que
    // sólo cubre el próximo RE-RENDER de este componente): sin esto, al
    // DESMONTAR `ZoneMap` ningún `Polygon` ya dibujado se liberaba —
    // quedaban huérfanos, enganchados a un `map` que tampoco se liberaba.
    // Se repite la misma limpieza del tope del efecto (clear-al-principio
    // + este cleanup) a propósito: React llama a este cleanup tanto antes
    // de la próxima corrida (dejando el clear-al-principio como no-op,
    // sobre un array ya vacío) como en el desmontaje final, que es el caso
    // que faltaba cubrir.
    return () => {
      zonePolygonsRef.current.forEach((polygon) => polygon.setMap(null));
      zonePolygonsRef.current = [];
    };
  }, [state, zones, highlightedZoneId]);

  // Encuadre, separado del dibujo a propósito: cada `fitBounds`/`setCenter`
  // le pisa al admin el paneo y el zoom que haya hecho a mano, así que sólo
  // corre cuando el mapa queda listo o cuando cambia de verdad lo que hay que
  // encuadrar (otra zona resaltada, otras formas). `frameKey` compara esos
  // puntos por CONTENIDO: un array `zones` nuevo en cada render del padre, o
  // un refetch que sólo cambió un costo o un estado, no mueve el mapa.
  const frameKey = useMemo(
    () => JSON.stringify(pointsToFrame(zones, highlightedZoneId)),
    [zones, highlightedZoneId],
  );
  const hasDraftPoints = (draftPath?.length ?? 0) > 0;

  useEffect(() => {
    const map = mapRef.current;
    const coreLibrary = coreLibraryRef.current;
    // Con un borrador con puntos el mapa es del borrador: el efecto de dibujo
    // de más abajo lo encuadra una única vez al abrir una zona existente, y
    // mientras se dibuja una nueva nadie lo mueve.
    if (state !== 'ready' || !map || !coreLibrary || hasDraftPoints) {
      return;
    }

    const points = JSON.parse(frameKey) as LatLng[];
    if (points.length > 0) {
      fitToPoints(map, coreLibrary, points);
    } else {
      map.setCenter(SAN_JUAN_CENTER);
      map.setZoom(CITY_ZOOM);
    }
  }, [state, frameKey, hasDraftPoints]);

  // Funciones de limpieza del polígono/listeners de dibujo — definidas acá
  // (nivel de componente, no dentro del efecto de reconciliación de abajo)
  // a propósito, para que tanto ESE efecto como el efecto de desmontaje
  // dedicado (más abajo) puedan llamarlas sin duplicar su lógica. Sólo
  // leen/escriben refs (nunca `state`/`draftPath` cerrados), así que da
  // igual desde qué render se las invoque — siempre operan sobre el estado
  // EN VIVO de los refs al momento de la llamada. `useCallback` con deps
  // `[]` les da identidad ESTABLE entre renders — necesario para poder
  // listarlas en el array de dependencias del efecto de abajo sin que eso
  // lo haga correr de nuevo en cada render (una función declarada "a
  // secas" en el cuerpo del componente es una referencia nueva cada vez).
  const clearDraftListeners = useCallback(() => {
    draftListenersRef.current.forEach((listener) => listener.remove());
    draftListenersRef.current = [];
  }, []);

  const clearClickListener = useCallback(() => {
    if (draftClickListenerRef.current) {
      draftClickListenerRef.current.remove();
      draftClickListenerRef.current = null;
    }
  }, []);

  /**
   * Destructivo de verdad: tira abajo el polígono borrador y sus listeners,
   * y vacía `lastEmittedPathRef`.
   *
   * **Regresión Critical de la re-revisión de esta misma tarea — por qué
   * esto NUNCA puede ser el cleanup "entre corridas" del efecto de
   * reconciliación de abajo:** ese efecto (`[state, draftPath]`) se vuelve
   * a correr en cada arrastre de vértice (el admin arrastra → `emitDraftPath`
   * guarda `lastEmittedPathRef.current` y llama a `onDraftPathChange` → el
   * padre hace `setPath(nuevo)` sin ningún guard de igualdad → nueva
   * referencia de `draftPath` → el efecto se vuelve a correr). Si el
   * cleanup de CADA corrida de ese efecto fuera esta función, React la
   * llamaría ANTES del cuerpo nuevo — destruyendo el `Polygon` vivo y
   * vaciando `lastEmittedPathRef.current` en cada arrastre — con lo que el
   * guard anti-eco (`samePath(draftPath, lastEmittedPathRef.current)`, ver
   * más abajo) siempre comparaba contra `null` y nunca coincidía, cayendo
   * siempre al camino de "crear polígono nuevo desde cero" — que vuelve a
   * emitir su path, que vuelve a disparar `onDraftPathChange`, en un ciclo
   * destruir→recrear→reemitir sin corte en cada arrastre.
   *
   * Por eso esta función sólo se llama (a) de forma síncrona, dentro del
   * efecto de abajo, cuando `draftPath` pasa a `null`/`undefined` (apagar
   * el modo dibujo a propósito) y (b) desde el efecto de desmontaje
   * dedicado — nunca como el valor de retorno (cleanup automático) del
   * efecto que reconcilia `draftPath` en cada render.
   */
  const teardownDraft = useCallback(() => {
    clearClickListener();
    clearDraftListeners();
    if (draftPolygonRef.current) {
      draftPolygonRef.current.setMap(null);
      draftPolygonRef.current = null;
    }
    lastEmittedPathRef.current = null;
  }, [clearClickListener, clearDraftListeners]);

  // Modo dibujo/edición: `draftPath` controla si hay un polígono editable
  // en el mapa. `null`/`undefined` apaga el modo dibujo. Un array vacío deja
  // que el admin arme la zona desde cero clickeando puntos sobre el mapa
  // (ver DESVÍO DEL PLAN en el comentario de arriba — el `DrawingManager`
  // de la librería `drawing` está deprecado y no es usable); un array con
  // puntos (edición de una zona existente) arranca directo con un polígono
  // editable en esos puntos.
  //
  // Este efecto NUNCA devuelve `teardownDraft` (ni ninguna otra función)
  // como su propio cleanup — ver el comentario grande de `teardownDraft`
  // de arriba sobre por qué eso rompía el guard anti-eco en cada arrastre
  // de vértice. La limpieza al desmontar de verdad vive en el efecto
  // dedicado de más abajo (deps `[]`), separado a propósito de este.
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

    if (draftPath === null || draftPath === undefined) {
      // Apagar el modo dibujo a propósito es el ÚNICO caso, aparte del
      // desmontaje real (efecto dedicado de abajo), en que corresponde
      // destruir el polígono borrador síncronamente.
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
              draftPolygonRef.current = polygon;
              attachDraftPolygonListeners(polygon);
              emitDraftPath(polygon);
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
      draftPolygonRef.current = polygon;
      attachDraftPolygonListeners(polygon);
      // Cargar una forma que ya existe NO es una edición: se anota para el
      // guard anti-eco de arriba pero no se llama a `onDraftPathChange`, que
      // queda reservado a cambios hechos por el admin (de eso depende
      // `pathTouched` en `ZoneEditor` para no reenviar `polygon`).
      lastEmittedPathRef.current = draftPath;
      // Único encuadre del borrador: sólo al crear el polígono, nunca en los
      // renders que dispara después cada arrastre de vértice.
      fitToPoints(map, coreLibrary, draftPath);
    }
  }, [state, draftPath, clearClickListener, clearDraftListeners, teardownDraft]);

  // Efecto DEDICADO al desmontaje real de `ZoneMap` — `teardownDraft` es
  // estable (`useCallback`, ver arriba), así que este efecto se comporta
  // igual que con deps `[]`: nunca se vuelve a correr durante la vida del
  // componente, y su cleanup dispara una única vez, cuando el componente
  // se desmonta de verdad (p. ej. al cerrar el editor de una zona en
  // `/configuracion`, Task 16, que desmonta y remonta la lista+mapa
  // externos). Separado a propósito del efecto de reconciliación de
  // `draftPath` de arriba — fusionarlos fue exactamente la regresión
  // Critical de la re-revisión (ver el comentario grande de
  // `teardownDraft`): ese otro efecto se vuelve a correr en cada arrastre
  // de vértice, así que cualquier cleanup que destruya el polígono vivo
  // tiene que vivir SÓLO acá, nunca como el cleanup propio de ese otro
  // efecto.
  useEffect(() => {
    return () => {
      teardownDraft();
    };
  }, [teardownDraft]);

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
