import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { colors, radii, spacing } from '@/lib/theme/tokens';
import type { PublicCatalogProductDto } from '@/types/api';

import { Photo } from './photo';

export type ProductCardProps = {
  product: PublicCatalogProductDto;
  /**
   * La tarjeta no decide si el producto necesita personalización — eso
   * depende del detalle completo (`ProductCustomizationDto`), que acá no
   * tenemos (el listado del catálogo es liviano). Siempre avisa el toque
   * hacia arriba; la pantalla pide el detalle y decide si agrega al
   * carrito de un toque o abre la pantalla de personalización.
   */
  onPress: (productId: string) => void;
  disabled?: boolean;
  testID?: string;
};

/**
 * Tarjeta de producto del catálogo — Task 13 del plan de
 * `mobile-app-vitrina`. Foto grande arriba; debajo, nombre, descripción y `fromPriceCents` con
 * el prefijo "desde" (vía `Price`, nunca hardcodeado como número).
 */
export function ProductCard({
  product,
  onPress,
  disabled = false,
  testID = `catalog-product-${product.id}`,
}: ProductCardProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={() => onPress(product.id)}
      disabled={disabled}
      style={styles.card}
    >
      <Photo uri={product.imageThumbUrl} testID={`${testID}-photo`} />
      <View style={styles.info}>
        <AppText variant="title" numberOfLines={1}>
          {product.name}
        </AppText>
        {product.description ? (
          <AppText variant="body" numberOfLines={2} style={styles.description}>
            {product.description}
          </AppText>
        ) : null}
        <View style={styles.priceRow}>
          <AppText variant="label">desde</AppText>
          <Price cents={product.fromPriceCents} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.crema,
  },
  info: {
    gap: spacing.xs,
  },
  description: {
    color: colors.oliva,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
});
