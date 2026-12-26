import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { CrustPicker } from '@/components/customize/crust-picker';
import { HalvesToggle } from '@/components/customize/halves-toggle';
import { IngredientList } from '@/components/customize/ingredient-list';
import { ModifierGroup } from '@/components/customize/modifier-group';
import { SizePicker } from '@/components/customize/size-picker';
import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { api } from '@/lib/api/endpoints';
import { ingredientsForSize } from '@/lib/catalog/validation';
import { estimateUnitPriceCents } from '@/lib/pricing/item';
import { colors, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { CartHalf, CartItem } from '@/store/cart';
import type { ProductCustomizationDto } from '@/types/api';

/**
 * Task 14 del plan de `mobile-app-vitrina`: detalle y personalización de un
 * producto — tamaño, masa, ingredientes removibles, grupos de extras y
 * mitad y mitad. La pantalla más compleja de la app.
 *
 * Ruta real: `/(customer)/product/{id}/customize` — la pantalla de catálogo
 * (Task 13) navegaba a `/(customer)/catalog/{id}`, que no existe; se
 * corrigió ahí para apuntar acá (ver commit de esta tarea).
 */
export default function CustomizeScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { addItem } = useCart();

  const [product, setProduct] = useState<ProductCustomizationDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [sizeId, setSizeId] = useState<string | null>(null);
  const [crustId, setCrustId] = useState<string | null>(null);
  const [isHalves, setIsHalves] = useState(false);
  const [halves, setHalves] = useState<CartHalf[]>([]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .product(id)
      .then((detail) => {
        if (cancelled) {
          return;
        }
        setProduct(detail);
        // Primera carga: arranca con el primer tamaño/masa y una sola
        // mitad (sin ingredientes quitados ni extras agregados).
        setSizeId(detail.sizes[0].id);
        setCrustId(detail.crusts[0].id);
        setIsHalves(false);
        setHalves([{ productId: detail.id, removedIngredientIds: [], addedOptionIds: [] }]);
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudo cargar este producto.');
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
  }, [id, reloadToken]);

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  /**
   * Al cambiar de tamaño (Review Focus 2 de este plan): un ingrediente ya
   * quitado que no existe en el tamaño nuevo deja de tener sentido como
   * "quitado" — se saca de `removedIngredientIds`, no sólo de la lista
   * visual (`ingredientsForSize` ya filtra esa lista, pero el estado del
   * carrito en memoria también tiene que limpiarse).
   *
   * La misma limpieza aplica a los extras agregados: una opción sin precio
   * para el tamaño nuevo haría que `estimateUnitPriceCents` (Task 8)
   * explote al recalcular el precio estimado, así que también se saca.
   */
  const handleSelectSize = useCallback(
    (newSizeId: string) => {
      if (!product) {
        return;
      }
      const validIngredientIds = new Set(ingredientsForSize(product, newSizeId).map((i) => i.id));
      const hasOptionPriceForNewSize = (optionId: string): boolean => {
        for (const group of product.modifierGroups) {
          const option = group.options.find((o) => o.id === optionId);
          if (option) {
            return option.prices.some((price) => price.sizeId === newSizeId);
          }
        }
        return false;
      };

      setHalves((prev) =>
        prev.map((half) => ({
          ...half,
          removedIngredientIds: half.removedIngredientIds.filter((ingredientId) =>
            validIngredientIds.has(ingredientId),
          ),
          addedOptionIds: half.addedOptionIds.filter((optionId) => hasOptionPriceForNewSize(optionId)),
        })),
      );
      setSizeId(newSizeId);
    },
    [product],
  );

  const handleSelectCrust = useCallback((newCrustId: string) => {
    setCrustId(newCrustId);
  }, []);

  /**
   * Mitad y mitad: las dos mitades comparten `sizeId`/`crustId` (son del
   * ítem, no de la mitad), pero cada una tiene su propio
   * `removedIngredientIds`/`addedOptionIds` independiente. Al activar, la
   * segunda mitad arranca como una copia independiente de la primera (no la
   * misma referencia, para que tocar una no mueva a la otra). Al
   * desactivar, se vuelve a una sola mitad con el estado de la primera.
   */
  const handleToggleHalves = useCallback((value: boolean) => {
    if (!product) {
      return;
    }
    setIsHalves(value);
    setHalves((prev) => {
      const first = prev[0] ?? { productId: product.id, removedIngredientIds: [], addedOptionIds: [] };
      if (value) {
        return [
          { ...first, removedIngredientIds: [...first.removedIngredientIds], addedOptionIds: [...first.addedOptionIds] },
          { ...first, removedIngredientIds: [...first.removedIngredientIds], addedOptionIds: [...first.addedOptionIds] },
        ];
      }
      return [first];
    });
  }, [product]);

  const handleToggleIngredient = useCallback((halfIndex: number, ingredientId: string) => {
    setHalves((prev) =>
      prev.map((half, index) => {
        if (index !== halfIndex) {
          return half;
        }
        const isRemoved = half.removedIngredientIds.includes(ingredientId);
        return {
          ...half,
          removedIngredientIds: isRemoved
            ? half.removedIngredientIds.filter((id) => id !== ingredientId)
            : [...half.removedIngredientIds, ingredientId],
        };
      }),
    );
  }, []);

  const handleToggleOption = useCallback((halfIndex: number, optionId: string) => {
    setHalves((prev) =>
      prev.map((half, index) => {
        if (index !== halfIndex) {
          return half;
        }
        const isAdded = half.addedOptionIds.includes(optionId);
        return {
          ...half,
          addedOptionIds: isAdded
            ? half.addedOptionIds.filter((id) => id !== optionId)
            : [...half.addedOptionIds, optionId],
        };
      }),
    );
  }, []);

  const unitPriceCents = useMemo(() => {
    if (!product || !sizeId || !crustId || halves.length === 0) {
      return 0;
    }
    try {
      return estimateUnitPriceCents({ sizeId, crustId, quantity: 1, halves }, [product]);
    } catch {
      // Estado transitorio (p. ej. a mitad de limpiar extras al cambiar de
      // tamaño) — no rompemos la pantalla por un precio momentáneamente no
      // calculable.
      return 0;
    }
  }, [product, sizeId, crustId, halves]);

  const handleAddToCart = useCallback(() => {
    if (!product || !sizeId || !crustId || halves.length === 0) {
      return;
    }
    const item: CartItem = {
      sizeId,
      crustId,
      quantity: 1,
      halves: halves.map((half) => ({
        productId: half.productId,
        removedIngredientIds: half.removedIngredientIds,
        addedOptionIds: half.addedOptionIds,
      })),
    };
    addItem(item);
    router.back();
  }, [product, sizeId, crustId, halves, addItem, router]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        {isLoading ? (
          <View style={styles.statusBox}>
            <ActivityIndicator color={colors.terracota} />
            <AppText variant="body" style={styles.statusText}>
              Cargando producto…
            </AppText>
          </View>
        ) : null}

        {error ? (
          <View style={styles.statusBox}>
            <AppText variant="body" style={styles.statusText}>
              {error}
            </AppText>
            <AppButton label="Reintentar" variant="secondary" testID="customize-retry-button" onPress={reload} />
          </View>
        ) : null}

        {!isLoading && !error && product && sizeId && crustId ? (
          <>
            <AppText variant="display" style={styles.title}>
              {product.name}
            </AppText>
            {product.description ? <AppText variant="body">{product.description}</AppText> : null}

            <SizePicker sizes={product.sizes} selectedId={sizeId} onSelect={handleSelectSize} />
            <CrustPicker crusts={product.crusts} sizeId={sizeId} selectedId={crustId} onSelect={handleSelectCrust} />
            <HalvesToggle allowsHalves={product.allowsHalves} value={isHalves} onChange={handleToggleHalves} />

            {isHalves ? (
              <>
                <HalfSection
                  label="Mitad 1"
                  product={product}
                  sizeId={sizeId}
                  half={halves[0]}
                  onToggleIngredient={(ingredientId) => handleToggleIngredient(0, ingredientId)}
                  onToggleOption={(optionId) => handleToggleOption(0, optionId)}
                  testIDPrefix="half-0"
                />
                <HalfSection
                  label="Mitad 2"
                  product={product}
                  sizeId={sizeId}
                  half={halves[1]}
                  onToggleIngredient={(ingredientId) => handleToggleIngredient(1, ingredientId)}
                  onToggleOption={(optionId) => handleToggleOption(1, optionId)}
                  testIDPrefix="half-1"
                />
              </>
            ) : (
              <HalfSection
                label={null}
                product={product}
                sizeId={sizeId}
                half={halves[0]}
                onToggleIngredient={(ingredientId) => handleToggleIngredient(0, ingredientId)}
                onToggleOption={(optionId) => handleToggleOption(0, optionId)}
                testIDPrefix="half-0"
              />
            )}
          </>
        ) : null}
      </ScrollView>

      {!isLoading && !error && product ? (
        <View style={styles.footer}>
          <View style={styles.priceRow}>
            <AppText variant="label">Precio estimado</AppText>
            <Price cents={unitPriceCents} testID="customize-estimated-price" />
          </View>
          <AppButton
            label="Agregar al carrito"
            variant="primary"
            testID="customize-add-to-cart-button"
            onPress={handleAddToCart}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function HalfSection({
  label,
  product,
  sizeId,
  half,
  onToggleIngredient,
  onToggleOption,
  testIDPrefix,
}: {
  label: string | null;
  product: ProductCustomizationDto;
  sizeId: string;
  half: CartHalf;
  onToggleIngredient: (ingredientId: string) => void;
  onToggleOption: (optionId: string) => void;
  testIDPrefix: string;
}) {
  if (!half) {
    return null;
  }

  const ingredients = ingredientsForSize(product, sizeId);

  return (
    <View style={styles.halfSection} testID={`customize-${testIDPrefix}`}>
      {label ? (
        <AppText variant="title" style={styles.halfLabel}>
          {label}
        </AppText>
      ) : null}
      <IngredientList
        ingredients={ingredients}
        removedIds={half.removedIngredientIds}
        onToggle={onToggleIngredient}
        testIDPrefix={`${testIDPrefix}-ingredient`}
      />
      {product.modifierGroups.map((group) => (
        <ModifierGroup
          key={group.id}
          group={group}
          half={half}
          sizeId={sizeId}
          onToggleOption={onToggleOption}
          testIDPrefix={`${testIDPrefix}-option`}
        />
      ))}
    </View>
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
  statusBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  statusText: {
    textAlign: 'center',
  },
  halfSection: {
    gap: spacing.md,
  },
  halfLabel: {
    marginTop: spacing.sm,
  },
  footer: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
});
