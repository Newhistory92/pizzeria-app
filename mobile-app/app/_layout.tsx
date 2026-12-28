import { useEffect } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useColorScheme } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';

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
          <Stack screenOptions={{ headerShown: false }} />
        </CartProvider>
      </SessionProvider>
    </ThemeProvider>
  );
}
