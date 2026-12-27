import appConfig from '../app.json';

/**
 * Task 11: `expo-location` necesita su config plugin registrado en
 * `app.json` para que el build nativo inyecte `NSLocationWhenInUseUsageDescription`
 * (iOS) y los permisos de ubicación (Android) — sin esto, un build real puede
 * fallar o crashear al pedir el permiso, algo que los tests de la pantalla no
 * detectan porque mockean `expo-location` por completo. Este test evita que
 * ese registro se pierda sin que nadie lo note.
 */
describe('app.json', () => {
  it('registra el config plugin de expo-location con un texto de permiso', () => {
    // `unknown[]`, no el tipo exacto que TS infiere del JSON: los otros
    // plugins (expo-router, expo-splash-screen) tienen formas propias y acá
    // sólo nos importa encontrar la entrada de expo-location y validar su
    // forma a mano.
    const plugins: unknown[] = appConfig.expo.plugins ?? [];

    const locationPlugin = plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-location',
    ) as [string, Record<string, unknown>] | undefined;

    expect(locationPlugin).toBeDefined();

    const [, options] = locationPlugin!;
    expect(typeof options.locationWhenInUsePermission).toBe('string');
    expect((options.locationWhenInUsePermission as string).length).toBeGreaterThan(0);
  });
});
