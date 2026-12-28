import { renderRouter } from 'expo-router/testing-library';

import { colors } from '@/lib/theme/tokens';

jest.mock('@/lib/theme/typography', () => ({
  ...jest.requireActual('@/lib/theme/typography'),
  useAppFonts: () => [true, null],
}));

/**
 * El Stack iba con `headerShown: false`, así que ninguna pantalla tenía
 * encabezado y no había ningún control de "volver" en toda la app. Lo que se
 * mira acá es el `RNSScreenStackHeaderConfig` que react-native-screens dibuja
 * por pantalla: su prop `hidden` es lo que decide si el encabezado — y con él
 * la flecha de volver — existe.
 */
interface HeaderConfig {
  hidden?: boolean;
  color?: string;
  backgroundColor?: string;
  title?: string;
}

function headerConfigs(node: unknown, out: HeaderConfig[] = []): HeaderConfig[] {
  if (!node || typeof node !== 'object') {
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      headerConfigs(child, out);
    }
    return out;
  }
  const element = node as { type?: string; props?: HeaderConfig; children?: unknown };
  if (element.type === 'RNSScreenStackHeaderConfig' && element.props) {
    out.push(element.props);
  }
  return headerConfigs(element.children, out);
}

describe('volver atrás', () => {
  it.each([
    ['/(customer)/cart'],
    ['/(customer)/zone'],
    ['/(customer)/catalog'],
  ])('la pantalla %p muestra el encabezado con la flecha de volver', async (initialUrl) => {
    const router = await renderRouter('app', { initialUrl });

    // El último es el de la pantalla de arriba; los de abajo quedan ocultos.
    const configs = headerConfigs(router.toJSON());
    const current = configs.at(-1);

    expect(current?.hidden).toBe(false);
    expect(current?.color).toBe(colors.terracota);
    expect(current?.backgroundColor).toBe(colors.crema);
    // Sin título: cada pantalla ya dibuja el suyo en grande.
    expect(current?.title).toBe('');
  });

  it('inicio no muestra encabezado, porque no hay a dónde volver', async () => {
    const router = await renderRouter('app', { initialUrl: '/' });

    const visible = headerConfigs(router.toJSON()).filter((config) => config.hidden === false);

    expect(visible).toHaveLength(0);
  });
});
