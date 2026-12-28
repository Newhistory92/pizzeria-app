import { fireEvent, render, screen } from '@testing-library/react-native';

// react-native-webview no corre en el entorno de test (necesita un WebView
// nativo real) — lo reemplazamos por una View que conserva las props que
// OsmMap le pasa (`source`, `testID`, `onMessage`) para poder inspeccionarlas.
jest.mock('react-native-webview', () => {
  const { View } = require('react-native');
  return {
    WebView: (props: Record<string, unknown>) => <View {...props} />,
  };
});

// Importado después del jest.mock de arriba.
// eslint-disable-next-line import/first
import { OsmMap } from '@/components/address/osm-map';

const CENTER = { lat: -31.5375, lng: -68.5364 };

async function sendMessage(data: string) {
  await fireEvent(screen.getByTestId('osm-map'), 'message', { nativeEvent: { data } });
}

describe('OsmMap', () => {
  it('carga el HTML con los tiles de OpenStreetMap y sin ninguna clave', async () => {
    await render(<OsmMap center={CENTER} onPinMove={jest.fn()} />);

    const html = screen.getByTestId('osm-map').props.source.html;
    expect(html).toContain('tile.openstreetmap.org');
    expect(html).not.toMatch(/googleapis|api_?key/i);
  });

  it('traduce el mensaje del pin a onPinMove', async () => {
    const onPinMove = jest.fn();
    await render(<OsmMap center={CENTER} onPinMove={onPinMove} />);

    await sendMessage(JSON.stringify({ type: 'pin', lat: -31.5375, lng: -68.5364 }));

    expect(onPinMove).toHaveBeenCalledWith({ lat: -31.5375, lng: -68.5364 });
  });

  it('ignora un mensaje que no es del pin', async () => {
    const onPinMove = jest.fn();
    await render(<OsmMap center={CENTER} onPinMove={onPinMove} />);

    await sendMessage(JSON.stringify({ type: 'ready' }));
    await sendMessage('no es json');

    expect(onPinMove).not.toHaveBeenCalled();
  });
});
