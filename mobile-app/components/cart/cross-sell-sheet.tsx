import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { Price } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { PublicCatalogProductDto } from '@/types/api';

/**
 * Task 16 del plan de `mobile-app-vitrina`: venta cruzada.
 *
 * Ids descartados en esta sesión de la app. Vive a nivel de módulo (no en
 * estado de un componente) a propósito: si la hoja se desmonta y se vuelve a
 * montar más tarde (p. ej. el cliente navega del carrito al catálogo y
 * vuelve) con la MISMA sugerencia, no tiene que reaparecer — "en lo que dure
 * la sesión de la app" significa esto, no "mientras el componente esté
 * montado". No se persiste en `AsyncStorage`: a propósito, dura la sesión
 * (hasta cerrar la app), no entre aperturas.
 */
const dismissedProductIds = new Set<string>();

/** Sólo para tests: limpia lo descartado entre casos que no deben interferir. */
export function resetDismissedSuggestionsForTests(): void {
  dismissedProductIds.clear();
}

export function isSuggestionDismissed(productId: string): boolean {
  return dismissedProductIds.has(productId);
}

export interface CrossSellSheetProps {
  /**
   * La sugerencia a mostrar — ya calculada por quien monta la hoja (vía
   * `suggestFor`, de `lib/catalog/suggestion.ts`). El componente no vuelve a
   * calcularla: sólo decide si, para ESTE producto, ya fue descartada en
   * esta sesión.
   */
  product: PublicCatalogProductDto;
  /**
   * El producto sugerido se agrega "de un toque": por construcción de
   * `suggestFor`, siempre es de una categoría de un toque ("Bebidas"/
   * "Postres" cuando existen) — quien maneja esto arma el `CartItem` con el
   * único tamaño/masa del producto, igual que hace el catálogo (Task 13)
   * para un producto sin personalización.
   */
  onAddPress: (product: PublicCatalogProductDto) => void;
  onDismiss?: (product: PublicCatalogProductDto) => void;
  testID?: string;
}

/**
 * Hoja de venta cruzada. Deliberadamente NO es un `Modal` ni tiene un fondo
 * que tape el resto de la pantalla: es una tarjeta más, para que quien la
 * monte (el carrito, o el catálogo en una tarea futura) pueda superponerla
 * sin bloquear el resto de la interacción — "no bloquea" del brief. Cerrarla
 * es responsabilidad de este componente (`onDismiss`), que además recuerda,
 * a nivel de módulo, que ESTE producto ya fue descartado: si quien la monta
 * le vuelve a pasar el mismo `product` más tarde en la misma sesión, la hoja
 * no se vuelve a mostrar.
 */
export function CrossSellSheet({ product, onAddPress, onDismiss, testID = 'cross-sell-sheet' }: CrossSellSheetProps) {
  // Estado local sólo para forzar el re-render inmediato al descartar — la
  // fuente de verdad de "¿ya se descartó?" es el Set de módulo, no esto.
  const [, setDismissTick] = useState(0);

  if (dismissedProductIds.has(product.id)) {
    return null;
  }

  const handleDismiss = () => {
    dismissedProductIds.add(product.id);
    setDismissTick((tick) => tick + 1);
    onDismiss?.(product);
  };

  return (
    <View testID={testID} style={styles.sheet} pointerEvents="box-none">
      <View style={styles.card}>
        <View style={styles.info}>
          <AppText variant="label" style={styles.eyebrow}>
            También te puede interesar
          </AppText>
          <AppText variant="title" numberOfLines={1}>
            {product.name}
          </AppText>
          <View style={styles.priceRow}>
            <AppText variant="label">desde</AppText>
            <Price cents={product.fromPriceCents} />
          </View>
        </View>

        <View style={styles.actions}>
          <AppButton
            label="Agregar"
            testID={`${testID}-add`}
            onPress={() => onAddPress(product)}
            style={styles.addButton}
          />
          <Pressable
            testID={`${testID}-dismiss`}
            accessibilityRole="button"
            accessibilityLabel="Cerrar sugerencia"
            hitSlop={spacing.sm}
            onPress={handleDismiss}
            style={styles.dismissButton}
          >
            <AppText variant="label" style={styles.dismissLabel}>
              Cerrar
            </AppText>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    // A propósito sin `position: 'absolute'` ni overlay de fondo: quien
    // monte la hoja decide dónde ubicarla (por ejemplo, al pie de la lista
    // del carrito). No es un `Modal` — nunca tapa ni bloquea el resto de la
    // pantalla.
    width: '100%',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.doradoTostado,
    padding: spacing.sm,
  },
  info: {
    flex: 1,
    gap: spacing.xs,
  },
  eyebrow: {
    color: textOnBackground.onDoradoTostado,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  actions: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  addButton: {
    paddingHorizontal: spacing.md,
  },
  dismissButton: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  dismissLabel: {
    color: textOnBackground.onDoradoTostado,
  },
});
