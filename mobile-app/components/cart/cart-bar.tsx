import { useEffect, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { countCartUnits, useCart } from '@/store/cart';

const CONFIRMATION_MS = 5000;

export type CartBarProps = {
  /** Muestra "Agregaste X" al sumar algo: sólo en las pantallas a las que se vuelve después de agregar. */
  showConfirmation?: boolean;
  /** Va entre la confirmación y la barra (hoy, la venta cruzada). */
  children?: ReactNode;
};

/**
 * Acceso al carrito con la cantidad de productos, al pie de la pantalla.
 *
 * La confirmación existe para que nadie toque "agregar" dos veces por no
 * haber visto respuesta. Se va sola a los segundos; la cantidad queda. Es lo
 * de más arriba a propósito: al irse no corre ningún botón bajo el dedo.
 */
export function CartBar({ showConfirmation = false, children }: CartBarProps) {
  const router = useRouter();
  const { cart, lastAdded, clearLastAdded } = useCart();
  const count = countCartUnits(cart);
  const countLabel = count === 0 ? 'Vacío' : count === 1 ? '1 producto' : `${count} productos`;

  const seq = lastAdded?.seq;
  useEffect(() => {
    if (!showConfirmation || seq === undefined) {
      return;
    }
    const timer = setTimeout(clearLastAdded, CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [showConfirmation, seq, clearLastAdded]);

  return (
    <View style={styles.container}>
      {showConfirmation && lastAdded ? (
        <AppText variant="label" accessibilityLiveRegion="polite" testID="cart-bar-confirmation">
          Agregaste {lastAdded.name} al carrito.
        </AppText>
      ) : null}
      {children}
      <Pressable
        testID="cart-bar"
        accessibilityRole="button"
        accessibilityLabel={`Ver carrito, ${countLabel.toLowerCase()}`}
        onPress={() => router.push('/(customer)/cart')}
        style={({ pressed }) => [styles.bar, pressed ? styles.barPressed : null]}
      >
        <AppText variant="body" style={styles.barText}>
          Ver carrito
        </AppText>
        <AppText variant="label" style={styles.barText} testID="cart-bar-count">
          {countLabel}
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: colors.oliva,
    paddingHorizontal: spacing.md,
  },
  barPressed: {
    transform: [{ scale: 0.98 }],
  },
  barText: {
    color: textOnBackground.onOliva,
  },
});
