import { Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';

import { AppText } from '@/components/ui/text';
import { statusHeadline, trackingHeadline } from '@/lib/orders/timeline';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { OrderDto } from '@/types/api';

/**
 * Task 9 de la rebanada 3 (seguimiento), §7.7 del spec: la franja del
 * pedido en curso, arriba de todo en el inicio. El titular sale de
 * `statusHeadline` (Task 4) — nunca un "va en camino" fijo, ya que el
 * estado prendido no es siempre ese— y la hora, de `trackingHeadline`
 * (Task 4), sólo si hay rango que mostrar. Un sólo toque en cualquier parte
 * de la franja lleva a la pantalla de seguimiento del pedido.
 *
 * Important 2 de la revisión final: antes usaba `estimatedWindow` directo,
 * sin mirar `isRunningLate` — a las 20:40 de una ventana 20:05–20:15 seguía
 * mostrando esa hora vencida, exactamente lo que §7.5 del spec prohíbe.
 * `trackingHeadline` (el mismo helper que ya usa `order/[id].tsx`) resuelve
 * esa exclusión mutua en un solo lugar.
 */
export function ActiveOrderBanner({ order }: { order: OrderDto }) {
  const router = useRouter();
  const { window, runningLate } = trackingHeadline(order, new Date());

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
        {runningLate ? ' Se está demorando un poco más de lo esperado.' : ''}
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
