import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { Price } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { isPaymentRejected, useOrder } from '@/hooks/use-order';
import { colors, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { OrderStatus } from '@/types/api';

/**
 * Estados terminales de fracaso (§7.4/§7.8 del spec): este pedido no va a
 * llegar, así que se ofrece devolver su contenido al carrito con un toque.
 * El test del brief sólo ejercita `'expired'`, pero los tres significan lo
 * mismo — se tratan igual a propósito.
 */
const CART_RECOVERABLE_STATUSES: OrderStatus[] = ['expired', 'rejected', 'cancelled'];

const STATUS_TEXT: Partial<Record<OrderStatus, string>> = {
  pending_acceptance: 'Esperando que el local lo acepte.',
  accepted: 'El local está preparando tu pedido.',
  ready: 'Tu pedido está listo.',
  on_the_way: 'Tu pedido está en camino.',
  delivered: 'Pedido entregado.',
  rejected: 'El local rechazó tu pedido.',
  cancelled: 'Pedido cancelado.',
  expired: 'El pedido venció sin confirmarse.',
};

/**
 * Pedido recibido y verificación del pago — Task 15, §7.12/§7.13 del spec.
 * Deep link de vuelta de Mercado Pago: la Task 14 abre
 * `pizzeria://orders/<id>` (plural) y ya navega acá con
 * `/(customer)/order/<id>` (singular) al crear el pedido — el archivo
 * hermano `app/(customer)/orders/[id].tsx` redirige el primero a esta ruta.
 */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { restoreLastOrder } = useCart();
  const { order, isLoading, error, isVerifying, recheck } = useOrder(id ?? '');

  const handleRestoreCart = () => {
    restoreLastOrder();
    router.replace('/(customer)/cart');
  };

  if (isLoading && !order) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.statusBox}>
          <ActivityIndicator color={colors.terracota} />
          <AppText variant="body">Cargando tu pedido…</AppText>
        </View>
      </SafeAreaView>
    );
  }

  if (!order) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.statusBox}>
          <AppText variant="body" testID="order-load-error">
            {error ?? 'No pudimos cargar tu pedido.'}
          </AppText>
        </View>
      </SafeAreaView>
    );
  }

  // Fix round 1 (revisión): un pago rechazado de verdad por Mercado Pago deja
  // `order.status` en `'pending_payment'` hasta que lo mueva el cron de
  // expiración, hasta 30 minutos después (ver `isPaymentRejected` en el
  // hook) — así que ese caso también cuenta como "no va a llegar", igual que
  // los estados terminales de abajo, y no como "sigue pendiente de pago".
  const paymentRejected = isPaymentRejected(order);
  const stillAwaitingPayment = order.status === 'pending_payment' && !paymentRejected;
  const canRestoreCart = CART_RECOVERABLE_STATUSES.includes(order.status) || paymentRejected;

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <AppText variant="display">Pedido #{order.orderNumber}</AppText>

        {stillAwaitingPayment ? (
          <AppText variant="body" testID="order-status">
            Verificando pago…
          </AppText>
        ) : order.status !== 'pending_payment' ? (
          <AppText variant="body" testID="order-status">
            {STATUS_TEXT[order.status] ?? ''}
          </AppText>
        ) : null}

        {error ? (
          <AppText variant="label" testID="order-verification-error">
            {error}
          </AppText>
        ) : null}

        <Price cents={order.totalCents} testID="order-total" style={styles.totalPrice} />
        <AppText variant="body">
          Llega en {order.etaMinMinutes}–{order.etaMaxMinutes} min
        </AppText>

        {stillAwaitingPayment ? (
          <AppButton
            label="volver a chequear"
            testID="order-recheck"
            disabled={isVerifying}
            onPress={recheck}
          />
        ) : null}

        {canRestoreCart ? (
          <AppButton
            label="volver al carrito"
            variant="secondary"
            testID="order-restore-cart"
            onPress={handleRestoreCart}
          />
        ) : null}
      </View>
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
    gap: spacing.md,
  },
  statusBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  totalPrice: {
    fontSize: 20,
  },
});
