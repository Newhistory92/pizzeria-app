import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { Price } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { isPaymentRejected, useOrder } from '@/hooks/use-order';
import { useRedirectOnSignOut } from '@/hooks/use-redirect-on-sign-out';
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

/**
 * Estados donde ya no tiene sentido decir "Llega en X–Y min" (Minor de la
 * revisión final): vencido, rechazado o cancelado no va a llegar, y entregado
 * ya llegó — mostrar una ventana de ETA en cualquiera de los cuatro es
 * confuso, no informativo.
 */
const ETA_HIDDEN_STATUSES: OrderStatus[] = ['expired', 'rejected', 'cancelled', 'delivered'];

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

  // Hallazgo I2 de la revisión final: un 401 mientras se está verificando el
  // pago (p. ej. la sesión vence durante el reintento con espera creciente de
  // `useOrder`) dejaba al cliente mirando "no pudimos verificar el pago" para
  // siempre, sin salida hacia el login.
  useRedirectOnSignOut();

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
          {/* Minor de la revisión final: ya existía `recheck` (vuelve a pedir
              el pedido entero), sólo faltaba exponerlo en este estado de error. */}
          <AppButton label="Reintentar" variant="secondary" testID="order-load-retry" onPress={recheck} />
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
  // Hallazgo Important de la revisión del PR #27: con `paymentRejected` en
  // `true`, ni `stillAwaitingPayment` ni `order.status !== 'pending_payment'`
  // se cumplen (el status sigue en `'pending_payment'` hasta que lo mueva el
  // cron de expiración), así que la línea de estado quedaba en blanco y el
  // ETA seguía mostrándose junto al error de rechazo. Se trata igual que los
  // estados terminales para ambas cosas, sin tocar `order.status` en sí.
  const etaHidden = ETA_HIDDEN_STATUSES.includes(order.status) || paymentRejected;

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <AppText variant="display">Pedido #{order.orderNumber}</AppText>

        {stillAwaitingPayment ? (
          /* Sin el indicador, apretar "volver a chequear" no cambiaba nada en
             pantalla — el texto ya decía lo mismo antes y después — y el botón
             parecía roto aunque estuviera reconsultando a Mercado Pago. */
          <View style={styles.statusLine}>
            {isVerifying ? <ActivityIndicator color={colors.terracota} /> : null}
            <AppText variant="body" testID="order-status">
              Verificando pago…
            </AppText>
          </View>
        ) : paymentRejected ? (
          <AppText variant="body" testID="order-status">
            Pago rechazado.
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
        {!etaHidden ? (
          <AppText variant="body">
            Llega en {order.etaMinMinutes}–{order.etaMaxMinutes} min
          </AppText>
        ) : null}

        {stillAwaitingPayment ? (
          <AppButton
            label={isVerifying ? 'chequeando…' : 'volver a chequear'}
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
  statusLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
