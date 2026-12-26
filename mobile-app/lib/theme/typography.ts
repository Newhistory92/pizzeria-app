/**
 * Tipografía de marca: Cormorant Garamond (cursiva) para nombres de producto y
 * títulos; Manrope para UI, precios y texto corrido. Cormorant nunca va en
 * texto chico ni en labels — ver `components/ui/text.tsx`.
 */
import { useFonts } from 'expo-font';
import {
  CormorantGaramond_500Medium_Italic,
  CormorantGaramond_600SemiBold_Italic,
} from '@expo-google-fonts/cormorant-garamond';
import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
} from '@expo-google-fonts/manrope';

export const fontFamily = {
  /** Títulos grandes (hero, nombre de categoría). */
  display: 'CormorantGaramond_600SemiBold_Italic',
  /** Nombres de producto y subtítulos. */
  title: 'CormorantGaramond_500Medium_Italic',
  /** Texto corrido. */
  body: 'Manrope_400Regular',
  /** Texto corrido con más peso (ej. dentro de botones). */
  bodyBold: 'Manrope_600SemiBold',
  /** Labels chicos — nunca Cormorant. */
  label: 'Manrope_600SemiBold',
  /** Precios — Manrope con cifras tabulares (ver `components/ui/price.tsx`). */
  price: 'Manrope_700Bold',
} as const;

/**
 * Carga las familias usadas por `AppText`/`Price`. Llamalo una vez en la raíz
 * de la app (ej. `app/_layout.tsx`) y esperá a que devuelva `true` antes de
 * mostrar contenido que dependa de Cormorant/Manrope.
 */
export function useAppFonts(): [boolean, Error | null] {
  const [fontsLoaded, error] = useFonts({
    CormorantGaramond_500Medium_Italic,
    CormorantGaramond_600SemiBold_Italic,
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
  });

  return [fontsLoaded, error ?? null];
}
