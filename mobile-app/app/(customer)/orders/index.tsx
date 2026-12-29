import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { isPaymentRejected } from '@/hooks/use-order';
import { useMyOrders } from '@/hooks/use-my-orders';
import { useRedirectOnSignOut } from '@/hooks/use-redirect-on-sign-out';
import { statusHeadline } from '@/lib/orders/timeline';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { OrderDto } from '@/types/api';

/**
 * Task 10 de la rebanada 3 (seguimiento), §7.7 del spec: "Mis pedidos" — el
 * historial completo del cliente, no sólo el que está en curso (eso ya
 * vive en la franja del inicio, Task 9). Se llega acá desde el botón nuevo
 * del inicio (`home-my-orders-link`), nunca al revés.
 *
 * No confundir con `app/(customer)/orders/[id].tsx`, que convive en esta
 * misma carpeta pero no dibuja pantalla — sólo redirige el deep link de
 * Mercado Pago. Este archivo (`orders/index.tsx`) es la ruta `/(customer)/orders`
 * tal cual, un hermano de esa ruta dinámica, no un reemplazo.
 *
 * El encabezado con la flecha de volver lo pone el `Stack` de
 * `app/_layout.tsx` sin que haga falta declarar nada acá — es la misma
 * `HEADER_OPTIONS` que ya usan todas las pantallas que no la pisan
 * explícitamente (ver ese archivo).
 *
 * Cada fila toca al detalle (`/(customer)/order/:id`, singular) — ahí es
 * donde vive la calificación (Task 8); acá sólo se avisa cuando un pedido
 * entregado todavía no tiene una, sin duplicar el formulario.
 */
export default function MyOrdersScreen() {
  const router = useRouter();
  // Hallazgo Important 4 de la revisión final: esta pantalla nunca llamaba a
  // `useRedirectOnSignOut` — un cliente sin sesión que llegara acá (el botón
  // "Mis pedidos" del inicio siempre está visible) se quedaba mirando "No
  // pudimos cargar tus pedidos." con un "Reintentar" que iba a fallar
  // siempre, sin ninguna salida hacia el login.
  useRedirectOnSignOut();
  const { orders, isLoading, error, reload } = useMyOrders();

  const goToMenu = () => router.push('/(customer)/catalog');
  const goToOrder = (id: string) => router.push(`/(customer)/order/${id}`);

  const showEmpty = !isLoading && !error && orders.length === 0;
  const showList = !isLoading && !error && orders.length > 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Mis pedidos
        </AppText>

        {isLoading ? (
          <View style={styles.statusBox}>
            <ActivityIndicator color={colors.terracota} />
            <AppText variant="body" style={styles.statusText}>
              Cargando tus pedidos…
            </AppText>
          </View>
        ) : null}

        {error ? (
          <View style={styles.statusBox}>
            <AppText variant="body" style={styles.statusText}>
              {error}
            </AppText>
            <AppButton label="Reintentar" variant="secondary" testID="my-orders-retry-button" onPress={reload} />
          </View>
        ) : null}

        {showEmpty ? (
          <View style={styles.statusBox} testID="my-orders-empty">
            <AppText variant="body" style={styles.statusText}>
              Todavía no hiciste ningún pedido.
            </AppText>
            <AppButton
              label="Ver el menú"
              variant="primary"
              testID="my-orders-empty-menu-button"
              onPress={goToMenu}
            />
          </View>
        ) : null}

        {showList ? (
          <View style={styles.list} testID="my-orders-list">
            {orders.map((order) => (
              <OrderRow key={order.id} order={order} onPress={() => goToOrder(order.id)} />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * Hallazgo Important 5 de la revisión final: `statusHeadline('pending_payment')`
 * devuelve `''` a propósito (esa rama la resuelve la pantalla de detalle con
 * su propio chequeo de `isPaymentRejected`) — pero esta lista nunca
 * replicaba esa resolución, así que un pedido `pending_payment` se veía con
 * la línea de estado en blanco. §7.7 del spec espera algún texto en todos.
 */
function orderStatusText(order: OrderDto): string {
  if (order.status === 'pending_payment') {
    return isPaymentRejected(order) ? 'Pago rechazado.' : 'Esperando el pago.';
  }
  return statusHeadline(order.status);
}

function OrderRow({ order, onPress }: { order: OrderDto; onPress: () => void }) {
  // Sólo un pedido entregado puede estar sin calificar — `rating` queda en
  // `null` hasta que el cliente la manda (Task 8). El formulario en sí vive
  // en la pantalla de detalle, no acá: este aviso sólo invita a tocar la fila.
  const pendingToRate = order.status === 'delivered' && order.rating === null;

  return (
    <Pressable
      testID={`my-orders-item-${order.id}`}
      accessibilityRole="button"
      accessibilityLabel={`Ver el pedido número ${order.orderNumber}`}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
      onPress={onPress}
    >
      <View style={styles.rowHeader}>
        <AppText variant="label">{formatOrderDate(order.createdAt)}</AppText>
        <AppText variant="label">#{order.orderNumber}</AppText>
      </View>
      <View style={styles.rowFooter}>
        <AppText variant="body" style={styles.rowStatus}>
          {orderStatusText(order)}
          {pendingToRate ? ' Pendiente de calificar.' : ''}
        </AppText>
        <Price cents={order.totalCents} />
      </View>
    </Pressable>
  );
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * `DD/MM/AAAA` en hora local, a mano — mismo motivo que `formatLocalTime`
 * de `lib/orders/timeline.ts`: el soporte de `Intl` con locale `es-AR` no
 * está garantizado en todos los motores de Hermes.
 */
function formatOrderDate(at: string): string {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) {
    return '';
  }
  const date = new Date(ms);
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.crema,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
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
  list: {
    gap: spacing.sm,
  },
  row: {
    gap: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.doradoTostado,
    padding: spacing.md,
  },
  rowPressed: {
    opacity: 0.9,
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  rowFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowStatus: {
    flex: 1,
    color: textOnBackground.onDoradoTostado,
  },
});
