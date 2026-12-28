import { StyleSheet } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

export type MapPoint = {
  lat: number;
  lng: number;
};

export type OsmMapProps = {
  /** Centro inicial del mapa — ubicación del dispositivo, o un fallback fijo si no hay. */
  center: MapPoint;
  /** Se llama cuando el cliente suelta el pin en una posición nueva. */
  onPinMove: (point: MapPoint) => void;
};

// Versiones fijas de Leaflet (no `@latest`): no hay backend que sirva la
// librería, así que se carga desde un CDN público y estable dentro del HTML
// embebido. El WebView ya necesita red para los tiles de OpenStreetMap, no
// suma una dependencia de red nueva.
const LEAFLET_CSS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';

/**
 * HTML embebido con Leaflet + tiles de OpenStreetMap (sin ninguna clave: no
 * hay API key de Google Maps disponible todavía, y los mapas nativos en
 * Android la exigirían). El pin es arrastrable y manda su posición por
 * `postMessage` sólo en `dragend` — nunca en `drag` continuo, porque un
 * mensaje por pixel sería ruido carísimo para quien escucha `onPinMove`.
 *
 * El control de atribución de Leaflet queda con su valor por defecto
 * (activo): mostrar la atribución de OpenStreetMap es una condición de la
 * licencia, no sólo buena práctica.
 */
function buildMapHtml(center: MapPoint): string {
  const initialPosition = JSON.stringify(center);

  return `<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    <link rel="stylesheet" href="${LEAFLET_CSS_URL}" />
    <style>
      html, body, #map { height: 100%; margin: 0; padding: 0; }
    </style>
  </head>
  <body>
    <div id="map"></div>
    <script src="${LEAFLET_JS_URL}"></script>
    <script>
      var initialPosition = ${initialPosition};
      var map = L.map('map').setView([initialPosition.lat, initialPosition.lng], 16);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      var marker = L.marker([initialPosition.lat, initialPosition.lng], { draggable: true }).addTo(map);

      marker.on('dragend', function () {
        var position = marker.getLatLng();
        window.ReactNativeWebView.postMessage(
          JSON.stringify({ type: 'pin', lat: position.lat, lng: position.lng })
        );
      });
    </script>
  </body>
</html>`;
}

/** Traduce el `postMessage` del pin (Leaflet) a `onPinMove`; ignora cualquier otro mensaje. */
function handlePinMessage(event: WebViewMessageEvent, onPinMove: (point: MapPoint) => void) {
  let payload: unknown;
  try {
    payload = JSON.parse(event.nativeEvent.data);
  } catch {
    return;
  }

  if (
    typeof payload !== 'object' ||
    payload === null ||
    (payload as { type?: unknown }).type !== 'pin' ||
    typeof (payload as { lat?: unknown }).lat !== 'number' ||
    typeof (payload as { lng?: unknown }).lng !== 'number'
  ) {
    return;
  }

  onPinMove({ lat: (payload as { lat: number }).lat, lng: (payload as { lng: number }).lng });
}

/** Mapa con el pin — Task 7. La pantalla que lo use (Task 8) le pasa `center` y escucha `onPinMove`. */
export function OsmMap({ center, onPinMove }: OsmMapProps) {
  return (
    <WebView
      testID="osm-map"
      style={styles.map}
      source={{ html: buildMapHtml(center) }}
      onMessage={(event) => handlePinMessage(event, onPinMove)}
    />
  );
}

const styles = StyleSheet.create({
  map: {
    flex: 1,
  },
});
