import { useEffect } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useColorScheme } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';

import { colors } from '@/lib/theme/tokens';
import { useAppFonts } from '@/lib/theme/typography';
import { CartProvider } from '@/store/cart';
import { SessionProvider } from '@/store/session';

// Mantiene la splash nativa hasta que Cormorant Garamond/Manrope estén
// cargadas, para no mostrar un flash con la fuente de sistema.
SplashScreen.preventAutoHideAsync();

/**
 * Expo Go abre la app con `exp://<ip>:<puerto>`, sin path. Esa URL no resuelve
 * a ninguna ruta, y sin ancla el Stack cae en la primera pantalla que registra
 * el bundler — que no es `index` y ni siquiera tiene un orden estable.
 */
export const unstable_settings = { anchor: '(customer)/index' };

/**
 * Antes el Stack iba con `headerShown: false`, así que NINGUNA pantalla tenía
 * encabezado y por lo tanto no había ningún control de "volver" en toda la
 * app: en Android quedaba sólo el botón del sistema y en iOS, nada.
 *
 * El encabezado va sin título a propósito: cada pantalla ya dibuja el suyo en
 * grande (`variant="display"`), y repetirlo arriba lo duplicaría. Queda la
 * flecha sola, en terracota sobre crema (6.11:1, el par verificado en
 * `tokens.ts`), sin sombra, para que se lea como parte de la pantalla y no
 * como una barra ajena.
 *
 * `headerBackButtonDisplayMode: 'minimal'` es sólo de iOS: sin eso, al lado
 * de la flecha aparecería el título de la pantalla anterior o un "Back" en
 * inglés.
 */
const HEADER_OPTIONS = {
  headerTitle: '',
  headerShadowVisible: false,
  headerStyle: { backgroundColor: colors.crema },
  headerTintColor: colors.terracota,
  headerBackButtonDisplayMode: 'minimal',
} as const;

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const [fontsLoaded, fontError] = useAppFonts();

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <SessionProvider>
        <CartProvider>
          <Stack screenOptions={HEADER_OPTIONS}>
            {/* Inicio es la raíz: no hay a dónde volver, y ya tiene su título. */}
            <Stack.Screen name="(customer)/index" options={{ headerShown: false }} />
            {/* Sólo redirige el deep link de Mercado Pago; no dibuja pantalla. */}
            <Stack.Screen name="(customer)/orders/[id]" options={{ headerShown: false }} />
          </Stack>
        </CartProvider>
      </SessionProvider>
    </ThemeProvider>
  );
}
