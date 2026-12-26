import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { ComboCard } from '@/components/catalog/combo-card';
import { ProductCard } from '@/components/catalog/product-card';
import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { api } from '@/lib/api/endpoints';
import { needsCustomization } from '@/lib/catalog/needs-customization';
import { colors, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { PublicCatalogDto } from '@/types/api';

/**
 * Task 13 del plan de `mobile-app-vitrina`: pantalla de catálogo —
 * categorías con sus productos y combos en su propia sección.
 *
 * "Un toque": tocar un producto no abre siempre el detalle. Primero se pide
 * el detalle completo (`api.product`, Task 7) — el listado liviano del
 * catálogo no alcanza para saber si necesita personalización — y recién con
 * eso se decide:
 *   - `needsCustomization(detail)` es `false` (p. ej. una gaseosa: un
 *     tamaño, una masa, sin extras ni removibles) → se arma el `CartItem` de
 *     una sola mitad con el único tamaño/masa del producto y se agrega
 *     directo al carrito, sin pasar por ninguna pantalla de detalle.
 *   - `true` (p. ej. una pizza) → navega a `/(customer)/product/{id}/customize`
 *     (Task 14) para que el cliente elija tamaño, masa, extras, etc.
 */
export default function CatalogScreen() {
  const router = useRouter();
  const { addItem } = useCart();

  const [catalog, setCatalog] = useState<PublicCatalogDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // Id del producto cuyo detalle se está pidiendo para decidir "un toque" vs
  // detalle — mientras tanto esa tarjeta queda deshabilitada, para no
  // disparar dos pedidos de detalle (y dos altas al carrito) con toques
  // repetidos.
  const [pendingProductId, setPendingProductId] = useState<string | null>(null);
  const [productError, setProductError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .catalog()
      .then((result) => {
        if (!cancelled) {
          setCatalog(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudo cargar el catálogo.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const handleProductPress = async (productId: string) => {
    if (pendingProductId) {
      return;
    }
    setProductError(null);
    setPendingProductId(productId);
    try {
      const detail = await api.product(productId);
      if (needsCustomization(detail)) {
        // Fix fuera del alcance nominal de Task 13, necesario para Task 14:
        // la ruta real del detalle/personalización es
        // `/(customer)/product/{id}/customize` (Task 14), no
        // `/(customer)/catalog/{id}` — esa ruta nunca existió.
        router.push(`/(customer)/product/${productId}/customize`);
        return;
      }

      // Sin personalización: un solo tamaño y una sola masa — son los únicos
      // que el producto tiene, así que no hace falta elegir nada.
      addItem({
        sizeId: detail.sizes[0].id,
        crustId: detail.crusts[0].id,
        quantity: 1,
        halves: [{ productId: detail.id, removedIngredientIds: [], addedOptionIds: [] }],
      });
    } catch {
      setProductError('No se pudo abrir ese producto. Probá de nuevo.');
    } finally {
      setPendingProductId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Catálogo
        </AppText>

        {productError ? (
          <AppText variant="label" style={styles.errorText} testID="catalog-product-error">
            {productError}
          </AppText>
        ) : null}

        {isLoading ? (
          <View style={styles.statusBox}>
            <ActivityIndicator color={colors.terracota} />
            <AppText variant="body" style={styles.statusText}>
              Cargando el catálogo…
            </AppText>
          </View>
        ) : null}

        {error ? (
          <View style={styles.statusBox}>
            <AppText variant="body" style={styles.statusText}>
              {error}
            </AppText>
            <AppButton label="Reintentar" variant="secondary" testID="catalog-retry-button" onPress={reload} />
          </View>
        ) : null}

        {!isLoading && !error && catalog ? (
          <>
            {catalog.categories.map((category) => (
              <View key={category.id} style={styles.section} testID={`catalog-category-${category.id}`}>
                <AppText variant="title">{category.name}</AppText>
                <View style={styles.cardList}>
                  {category.products.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      onPress={handleProductPress}
                      disabled={pendingProductId === product.id}
                    />
                  ))}
                </View>
              </View>
            ))}

            {catalog.combos.length > 0 ? (
              <View style={styles.section} testID="catalog-combos-section">
                <AppText variant="title">Combos</AppText>
                <View style={styles.cardList}>
                  {catalog.combos.map((combo) => (
                    <ComboCard key={combo.id} combo={combo} />
                  ))}
                </View>
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.crema,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
  },
  title: {
    marginBottom: spacing.xs,
  },
  errorText: {
    color: colors.terracota,
  },
  statusBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  statusText: {
    textAlign: 'center',
  },
  section: {
    gap: spacing.sm,
  },
  cardList: {
    gap: spacing.sm,
  },
});
