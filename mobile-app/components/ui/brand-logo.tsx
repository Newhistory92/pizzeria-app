import { Image, StyleSheet, View } from 'react-native';

import { radii } from '@/lib/theme/tokens';

const MARCA = require('@/assets/images/marca.png');

export type BrandLogoSize = 'large' | 'small';

export type BrandLogoProps = {
  /** `large`: Inicio. `small`: encabezado de Login. */
  size?: BrandLogoSize;
  testID?: string;
};

/**
 * Isotipo + "LA GALERÍA" en un solo cuadrado (ver `assets/images/marca.png`)
 * — viene con su propio fondo de piedra, no transparente, así que se muestra
 * como una placa redondeada propia en vez de forzarla a mezclarse con el
 * fondo crema del resto de la pantalla.
 */
export function BrandLogo({ size = 'large', testID = 'brand-logo' }: BrandLogoProps) {
  const dimension = size === 'large' ? 200 : 120;
  return (
    <View testID={testID} style={[styles.frame, { width: dimension, height: dimension }]}>
      <Image
        testID={`${testID}-image`}
        source={MARCA}
        style={styles.image}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        accessibilityLabel="La Galería"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignSelf: 'center',
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
