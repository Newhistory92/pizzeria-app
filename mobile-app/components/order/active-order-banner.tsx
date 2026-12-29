import { Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';

import { AppText } from '@/components/ui/text';
import { estimatedWindow, statusHeadline } from '@/lib/orders/timeline';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { OrderDto } from '@/types/api';

/**
 * Task 9 de la rebanada 3 (seguimiento), §7.7 del spec: la franja del
 * pedido en curso, arriba de todo en el inicio. El titular sale de
 * `statusHeadline` (Task 4) — nunca un "va en camino" fijo, ya que el
 * estado prendido no es siempre ese— y la hora, de `estimatedWindow`, sólo
 * si hay rango que mostrar. Un sólo toque en cualquier parte de la franja
 * lleva a la pantalla de seguimiento del pedido.
 */
export function ActiveOrderBanner({ order }: { order: OrderDto }) {
  const router = useRouter();
  const window = estimatedWindow(order);

  return (
    <Pressable
      testID="home-active-order"
      accessibilityRole="button"
      accessibilityLabel={`Ver el pedido número ${order.orderNumber}`}
      style={({ pressed }) => [styles.banner, pressed ? styles.bannerPressed : null]}
      onPress={() => router.push(`/(customer)/order/${order.id}`)}
    >
      <AppText variant="label" style={styles.text}>
        Pedido #{order.orderNumber}
      </AppText>
      <AppText variant="body" style={styles.text}>
        {statusHeadline(order.status)}
        {window ? ` Llega entre ${window.fromLabel} y ${window.toLabel}.` : ''}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    gap: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.terracota,
    padding: spacing.md,
  },
  bannerPressed: {
    opacity: 0.9,
  },
  text: {
    color: textOnBackground.onTerracota,
  },
});
