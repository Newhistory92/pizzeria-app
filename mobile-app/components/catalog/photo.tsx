import { Image, StyleSheet, View } from 'react-native';

import { colors, radii } from '@/lib/theme/tokens';

export type PhotoProps = {
  /** `imageThumbUrl` del producto/categoría — `null` si no tiene foto. */
  uri: string | null;
  testID?: string;
};

const SIZE = 72;

/**
 * Foto de catálogo (Review Focus 5 del plan): el marco — tamaño, recorte y
 * esquinas — es siempre el mismo `View` con el mismo `style`, tenga foto o
 * no. Sólo cambia qué va adentro: la imagen real, o un placeholder de marca
 * liso (dorado tostado, el mismo fondo de tarjeta que usa el resto de la
 * app). Así ningún producto se ve distinto — más chico, recortado distinto,
 * con un borde propio — sólo por no tener foto cargada.
 */
export function Photo({ uri, testID = 'catalog-photo' }: PhotoProps) {
  return (
    <View testID={testID} style={styles.frame}>
      {uri ? (
        <Image
          testID={`${testID}-image`}
          source={{ uri }}
          style={styles.fill}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View testID={`${testID}-placeholder`} style={[styles.fill, styles.placeholder]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: SIZE,
    height: SIZE,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  fill: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    backgroundColor: colors.doradoTostado,
  },
});
