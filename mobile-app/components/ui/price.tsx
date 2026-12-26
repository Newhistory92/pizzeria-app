import type { StyleProp, TextStyle } from 'react-native';

import { fontFamily } from '@/lib/theme/typography';
import { AppText } from './text';

export type PriceProps = {
  /** Precio en centavos (ej. 1200000 = $12.000). */
  cents: number;
  style?: StyleProp<TextStyle>;
  testID?: string;
};

/**
 * Precio formateado es-AR: punto de miles, sin decimales (los precios de la
 * carta son siempre pesos enteros) y cifras tabulares para que los montos
 * alineen en listas. `$0` se muestra explícito, nunca vacío.
 */
export function Price({ cents, style, testID }: PriceProps) {
  return (
    <AppText testID={testID} variant="body" style={[{ fontFamily: fontFamily.price, fontVariant: ['tabular-nums'] }, style]}>
      {formatPriceARS(cents)}
    </AppText>
  );
}

/**
 * Formatea centavos como pesos es-AR (`$12.000`) sin depender de `Intl`: el
 * soporte de `Intl` con locale `es-AR` no está garantizado en todos los
 * motores de Hermes, y el formateo que necesitamos (separador de miles con
 * punto, sin decimales) es simple de hacer a mano sin ese riesgo.
 */
export function formatPriceARS(cents: number): string {
  const pesos = Math.round(cents / 100);
  const sign = pesos < 0 ? '-' : '';
  const digits = Math.abs(pesos).toString();
  const withThousands = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  return `${sign}$${withThousands}`;
}
