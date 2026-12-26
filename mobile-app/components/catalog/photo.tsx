import { Image, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { BRAND_NAME } from '@/lib/theme/brand';
import { colors, radii, textOnBackground } from '@/lib/theme/tokens';

export type PhotoProps = {
  /** URL de la foto del producto; `null` si todavía no tiene. */
  uri: string | null;
  /** `card`: tarjeta del catálogo. `hero`: la foto grande del detalle. */
  size?: 'card' | 'hero';
  testID?: string;
};

/**
 * Foto de producto, a todo el ancho disponible. El marco (proporción, recorte
 * y esquinas) es el mismo `View` con el mismo `style` tenga foto o no, así
 * que cargar las fotos no reacomoda ninguna pantalla. Sin foto muestra el
 * placeholder de marca: el nombre del local entre dos filetes, sobre dorado
 * tostado.
 */
export function Photo({ uri, size = 'card', testID = 'catalog-photo' }: PhotoProps) {
  return (
    <View testID={testID} style={[styles.frame, size === 'hero' ? styles.hero : styles.card]}>
      {uri ? (
        <Image
          testID={`${testID}-image`}
          source={{ uri }}
          style={styles.fill}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View testID={`${testID}-placeholder`} style={[styles.fill, styles.placeholder]}>
          {/* Decorativo: el nombre del producto ya está al lado. */}
          <View style={styles.mark} aria-hidden>
            <AppText variant={size === 'hero' ? 'display' : 'title'} style={styles.markText}>
              {BRAND_NAME}
            </AppText>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  card: {
    aspectRatio: 16 / 9,
  },
  hero: {
    aspectRatio: 4 / 3,
  },
  fill: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.doradoTostado,
  },
  mark: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: textOnBackground.onDoradoTostado,
    paddingVertical: 4,
    paddingHorizontal: 16,
  },
  markText: {
    color: textOnBackground.onDoradoTostado,
  },
});
