import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { Photo } from '@/components/catalog/photo';
import { CrustPicker } from '@/components/customize/crust-picker';
import { FlavorPicker } from '@/components/customize/flavor-picker';
import { HalvesToggle } from '@/components/customize/halves-toggle';
import { IngredientList } from '@/components/customize/ingredient-list';
import { ModifierGroup } from '@/components/customize/modifier-group';
import { SizePicker } from '@/components/customize/size-picker';
import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { api } from '@/lib/api/endpoints';
import { findItemProblem } from '@/lib/cart/validate';
import { cheapestCrustForSize, crustsForSize, sharedSizes } from '@/lib/catalog/availability';
import { halfForSize, ingredientsForSize } from '@/lib/catalog/validation';
import { estimateUnitPriceCents } from '@/lib/pricing/item';
import { colors, maxContentWidth, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { CartHalf, CartItem } from '@/store/cart';
import type { ProductCustomizationDto } from '@/types/api';

function emptyHalf(productId: string): CartHalf {
  return { productId, removedIngredientIds: [], addedOptionIds: [] };
}

function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
}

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

  // El producto de esta pantalla (siempre la primera mitad) y, si se eligió
  // mitad y mitad, el sabor de la segunda.
  const [product, setProduct] = useState<ProductCustomizationDto | null>(null);
  const [secondProduct, setSecondProduct] = useState<ProductCustomizationDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [sizeId, setSizeId] = useState<string | null>(null);
  const [crustId, setCrustId] = useState<string | null>(null);
  const [isHalves, setIsHalves] = useState(false);
  /** Una entrada por mitad ya elegida, en el mismo orden que `products`. */
  const [halves, setHalves] = useState<CartHalf[]>([]);

  const [isPickingFlavor, setIsPickingFlavor] = useState(false);
  const [pendingFlavorId, setPendingFlavorId] = useState<string | null>(null);
  const [flavorError, setFlavorError] = useState<string | null>(null);
  // Cerrar el selector con un sabor a medio cargar lo cancela.
  const flavorRequest = useRef(0);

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
        if (detail.sizes.length === 0) {
          setError('Este producto no está disponible por ahora.');
          return;
        }
        // Arranca con el primer tamaño y la masa más barata para ese tamaño:
        // un recargo es algo que el cliente elige, no con lo que se encuentra.
        const initialSizeId = detail.sizes[0].id;
        setProduct(detail);
        setSecondProduct(null);
        setSizeId(initialSizeId);
        setCrustId(cheapestCrustForSize(detail.crusts, initialSizeId)?.id ?? null);
        setIsHalves(false);
        setHalves([emptyHalf(detail.id)]);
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

  const products = useMemo(
    () => [product, secondProduct].filter((candidate) => candidate !== null),
    [product, secondProduct],
  );

  /**
   * Cambiar de tamaño descarta lo que ahí no existe: ingredientes quitados,
   * extras y masa (`halfForSize`, `cheapestCrustForSize`). Si no, quedaría
   * cobrado algo que ya no se ve ni se puede quitar.
   */
  const handleSelectSize = (newSizeId: string) => {
    if (!product) {
      return;
    }
    setHalves(halves.map((half, index) => halfForSize(half, products[index], newSizeId)));
    if (!crustsForSize(product.crusts, newSizeId).some((crust) => crust.id === crustId)) {
      setCrustId(cheapestCrustForSize(product.crusts, newSizeId)?.id ?? null);
    }
    setSizeId(newSizeId);
  };

  /**
   * Mitad y mitad son dos sabores distintos: al activarlo falta elegir el
   * segundo, y hasta entonces no se puede agregar. Tamaño y masa son del
   * ítem, compartidos; ingredientes y extras, de cada mitad.
   */
  const handleToggleHalves = (value: boolean) => {
    setIsHalves(value);
    setSecondProduct(null);
    setHalves(halves.slice(0, 1));
  };

  const closeFlavorPicker = () => {
    flavorRequest.current += 1;
    setIsPickingFlavor(false);
    setPendingFlavorId(null);
    setFlavorError(null);
  };

  const handleSelectFlavor = async (flavorId: string) => {
    if (!product || !sizeId) {
      return;
    }
    flavorRequest.current += 1;
    const request = flavorRequest.current;
    setPendingFlavorId(flavorId);
    setFlavorError(null);

    let detail: ProductCustomizationDto | null = null;
    try {
      detail = await api.product(flavorId);
    } catch {
      // Se informa abajo.
    }
    if (request !== flavorRequest.current) {
      return;
    }
    setPendingFlavorId(null);

    if (!detail) {
      setFlavorError('No se pudo cargar ese sabor. Probá de nuevo.');
    } else if (!detail.allowsHalves) {
      setFlavorError(`${detail.name} no se puede pedir por mitades.`);
    } else if (!detail.sizes.some((size) => size.id === sizeId)) {
      const sizeName = product.sizes.find((size) => size.id === sizeId)?.name ?? 'elegido';
      setFlavorError(`${detail.name} no viene en tamaño ${sizeName}. Elegí otro sabor o cambiá el tamaño.`);
    } else {
      setSecondProduct(detail);
      setHalves([halves[0], emptyHalf(detail.id)]);
      setIsPickingFlavor(false);
    }
  };

  const handleToggleIngredient = (halfIndex: number, ingredientId: string) => {
    setHalves((prev) =>
      prev.map((half, index) =>
        index === halfIndex
          ? { ...half, removedIngredientIds: toggleId(half.removedIngredientIds, ingredientId) }
          : half,
      ),
    );
  };

  const handleToggleOption = (halfIndex: number, optionId: string) => {
    setHalves((prev) =>
      prev.map((half, index) =>
        index === halfIndex ? { ...half, addedOptionIds: toggleId(half.addedOptionIds, optionId) } : half,
      ),
    );
  };

  const item: CartItem | null = useMemo(
    () => (sizeId && halves.length > 0 ? { sizeId, crustId: crustId ?? '', quantity: 1, halves } : null),
    [sizeId, crustId, halves],
  );

  /** Lo que falta o sobra para que el servidor acepte el ítem; `null` si se puede agregar. */
  const problem = useMemo(() => {
    if (!item) {
      return null;
    }
    if (isHalves && item.halves.length < 2) {
      return 'Elegí el sabor de la segunda mitad.';
    }
    return findItemProblem(item, products)?.message ?? null;
  }, [item, isHalves, products]);

  const unitPriceCents = useMemo(() => {
    if (!item) {
      return null;
    }
    try {
      return estimateUnitPriceCents(item, products);
    } catch {
      // Sin masa para este tamaño no hay precio que mostrar; `problem` lo explica.
      return null;
    }
  }, [item, products]);

  const handleAddToCart = () => {
    if (!item || problem) {
      return;
    }
    addItem(item, products.map(({ name }) => name).join(' / '));
    if (router.canGoBack()) {
      router.back();
    } else {
      // Se entró directo a esta pantalla (un enlace, o recargar en web).
      router.replace('/(customer)/catalog');
    }
  };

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

        {!isLoading && !error && product && sizeId ? (
          <>
            <Photo uri={product.imageUrl ?? product.imageThumbUrl} size="hero" testID="customize-photo" />
            <AppText variant="display" style={styles.title}>
              {product.name}
            </AppText>
            {product.description ? <AppText variant="body">{product.description}</AppText> : null}

            <SizePicker sizes={sharedSizes(products)} selectedId={sizeId} onSelect={handleSelectSize} />
            <CrustPicker crusts={product.crusts} sizeId={sizeId} selectedId={crustId} onSelect={setCrustId} />
            <HalvesToggle allowsHalves={product.allowsHalves} value={isHalves} onChange={handleToggleHalves} />

            {isHalves ? (
              <>
                <AppText variant="label">Se cobra el precio de la mitad más cara, no la suma.</AppText>
                <HalfSection
                  label={`Mitad 1: ${product.name}`}
                  product={product}
                  sizeId={sizeId}
                  half={halves[0]}
                  onToggleIngredient={(ingredientId) => handleToggleIngredient(0, ingredientId)}
                  onToggleOption={(optionId) => handleToggleOption(0, optionId)}
                  testIDPrefix="half-0"
                />
                <View style={styles.flavor}>
                  <AppText variant="title">{secondProduct ? `Mitad 2: ${secondProduct.name}` : 'Mitad 2'}</AppText>
                  <AppButton
                    label={secondProduct ? 'Cambiar sabor' : 'Elegir sabor'}
                    testID="customize-choose-flavor-button"
                    onPress={() => setIsPickingFlavor(true)}
                  />
                </View>
                {secondProduct && halves[1] ? (
                  <HalfSection
                    label={null}
                    product={secondProduct}
                    sizeId={sizeId}
                    half={halves[1]}
                    onToggleIngredient={(ingredientId) => handleToggleIngredient(1, ingredientId)}
                    onToggleOption={(optionId) => handleToggleOption(1, optionId)}
                    testIDPrefix="half-1"
                  />
                ) : null}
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
            {unitPriceCents === null ? (
              <AppText variant="body" testID="customize-estimated-price">
                —
              </AppText>
            ) : (
              <Price cents={unitPriceCents} testID="customize-estimated-price" />
            )}
          </View>
          {problem ? (
            <AppText
              variant="label"
              style={styles.problem}
              accessibilityLiveRegion="polite"
              testID="customize-problem"
            >
              {problem}
            </AppText>
          ) : null}
          <AppButton
            label="Agregar al carrito"
            variant="primary"
            testID="customize-add-to-cart-button"
            onPress={handleAddToCart}
            disabled={problem !== null}
          />
        </View>
      ) : null}

      {isPickingFlavor && product ? (
        <FlavorPicker
          excludedProductId={product.id}
          pendingProductId={pendingFlavorId}
          error={flavorError}
          onSelect={handleSelectFlavor}
          onClose={closeFlavorPicker}
        />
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
    width: '100%',
    maxWidth: maxContentWidth,
    alignSelf: 'center',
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
  flavor: {
    gap: spacing.sm,
  },
  problem: {
    color: colors.terracota,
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
