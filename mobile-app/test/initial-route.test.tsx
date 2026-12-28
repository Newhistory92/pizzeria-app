import { renderRouter } from 'expo-router/testing-library';

jest.mock('@/lib/theme/typography', () => ({
  ...jest.requireActual('@/lib/theme/typography'),
  useAppFonts: () => [true, null],
}));

/**
 * Expo Go abre la app con `exp://<ip>:<puerto>`: una URL sin path, que no
 * resuelve a ninguna ruta. Sin `unstable_settings.anchor`, el Stack caía en la
 * primera pantalla registrada por el bundler (el carrito), dejando al cliente
 * sin inicio y sin vuelta atrás.
 */
describe('ruta inicial', () => {
  it.each([
    ['/'],
    [''],
    ['exp://10.25.2.48:8082'],
  ])('abre la pantalla de inicio con initialUrl %p', async (initialUrl) => {
    const router = await renderRouter('app', { initialUrl });

    expect(router.getPathname()).toBe('/');
  });

  it('abre la pantalla de inicio sin initialUrl', async () => {
    const router = await renderRouter('app');

    expect(router.getPathname()).toBe('/');
  });
});
