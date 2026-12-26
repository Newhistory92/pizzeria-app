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
 * Precio formateado es-AR: punto de miles, coma decimal si hay centavos (si
 * no, sin decimales — la mayoría de los precios de la carta son pesos
 * enteros) y cifras tabulares para que los montos alineen en listas. `$0` se
 * muestra explícito, nunca vacío.
 */
export function Price({ cents, style, testID }: PriceProps) {
  return (
    <AppText testID={testID} variant="body" style={[{ fontFamily: fontFamily.price, fontVariant: ['tabular-nums'] }, style]}>
      {formatPriceARS(cents)}
    </AppText>
  );
}

/**
 * Formatea centavos como pesos es-AR (`$12.000`, o `$12.000,50` si hay
 * centavos) sin depender de `Intl`: el soporte de `Intl` con locale `es-AR`
 * no está garantizado en todos los motores de Hermes, y el formateo que
 * necesitamos (punto de miles, coma decimal) es simple de hacer a mano sin
 * ese riesgo.
 */
export function formatPriceARS(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absCents = Math.round(Math.abs(cents));
  const pesos = Math.floor(absCents / 100);
  const centavos = absCents % 100;

  const integerPart = pesos.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  if (centavos === 0) {
    return `${sign}$${integerPart}`;
  }

  const decimalPart = centavos.toString().padStart(2, '0');

  return `${sign}$${integerPart},${decimalPart}`;
}
