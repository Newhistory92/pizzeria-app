import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ProductCard } from '@/components/catalog/product-card';
import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { api } from '@/lib/api/endpoints';
import { colors, maxContentWidth, spacing } from '@/lib/theme/tokens';
import type { PublicCatalogProductDto } from '@/types/api';

export type FlavorPickerProps = {
  /** El producto de la primera mitad: no se ofrece, porque son dos sabores distintos. */
  excludedProductId: string;
  /** Producto cuyo detalle se está pidiendo después de tocarlo. */
  pendingProductId: string | null;
  /** Por qué no se pudo usar el último sabor tocado. */
  error: string | null;
  onSelect: (productId: string) => void;
  onClose: () => void;
};

/**
 * Elegir el sabor de la segunda mitad: las mismas tarjetas del catálogo,
 * filtradas a los productos que admiten mitades.
 */
export function FlavorPicker({ excludedProductId, pendingProductId, error, onSelect, onClose }: FlavorPickerProps) {
  const [flavors, setFlavors] = useState<PublicCatalogProductDto[] | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setHasLoadError(false);
    api
      .catalog()
      .then((catalog) => {
        if (!cancelled) {
          setFlavors(
            catalog.categories
              .flatMap((category) => category.products)
              .filter((product) => product.allowsHalves && product.id !== excludedProductId),
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [excludedProductId, reloadToken]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea} testID="flavor-picker">
        <ScrollView contentContainerStyle={styles.content}>
          <AppText variant="display">Segunda mitad</AppText>

          {hasLoadError ? (
            <>
              <AppText variant="body">No se pudieron cargar los sabores.</AppText>
              <AppButton label="Reintentar" variant="secondary" testID="flavor-picker-retry" onPress={reload} />
            </>
          ) : null}
          {!hasLoadError && flavors === null ? <ActivityIndicator color={colors.terracota} /> : null}
          {flavors?.length === 0 ? (
            <AppText variant="body">Por ahora no hay otro sabor para combinar.</AppText>
          ) : null}

          {flavors?.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              testID={`flavor-option-${product.id}`}
              onPress={onSelect}
              disabled={pendingProductId !== null}
            />
          ))}
        </ScrollView>

        <View style={styles.footer}>
          {error ? (
            <AppText variant="label" style={styles.error} accessibilityLiveRegion="polite" testID="flavor-picker-error">
              {error}
            </AppText>
          ) : null}
          <AppButton label="Cancelar" variant="secondary" testID="flavor-picker-close" onPress={onClose} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.crema,
  },
  content: {
    width: '100%',
    maxWidth: maxContentWidth,
    alignSelf: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  footer: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  error: {
    color: colors.terracota,
  },
});
