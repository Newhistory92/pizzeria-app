import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import LottieView from 'lottie-react-native';

import { DeliveryCode } from '@/components/order/delivery-code';
import { RatingForm } from '@/components/order/rating-form';
import { StaleNotice } from '@/components/order/stale-notice';
import { StatusTimeline } from '@/components/order/status-timeline';
import { AppButton } from '@/components/ui/button';
import { PizzaLoading } from '@/components/ui/pizza-loading';
import { Price } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { isPaymentRejected, useOrder } from '@/hooks/use-order';
import { useRedirectOnSignOut } from '@/hooks/use-redirect-on-sign-out';
import { isLiveOrder, statusHeadline, trackingHeadline, trackingSteps } from '@/lib/orders/timeline';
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
  const { order, isLoading, error, isVerifying, recheck, isStale, lastUpdatedLabel } = useOrder(id ?? '');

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
          <PizzaLoading testID="order-loading" />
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

  // §7.5 del spec: antes de que el local confirme (`pending_acceptance`) no
  // se muestra NINGUNA hora — ni la ventana nueva ni (fix de revisión) la
  // vieja duración cruda que esta pantalla mostraba antes de esta tarea; esa
  // duración es justo lo que el diseño pide reemplazar, no algo que siga
  // conviviendo con la ventana nueva. En los estados ya ocultos por
  // `etaHidden` (terminales de fracaso, entregado, pago rechazado) tampoco
  // hay ancla válida. Si no hay fila `accepted` en el historial,
  // `estimatedWindow` ya devuelve `null` por su cuenta — no se inventa un
  // ancla alternativo.
  // Important 2 de la revisión final: la decisión "ventana o aviso de
  // demora, nunca las dos" ahora vive en `trackingHeadline` (Task 4,
  // `lib/orders/timeline.ts`) — este archivo sólo decide CUÁNDO llamarla
  // (nunca oculta por `etaHidden`/`pending_acceptance`), igual que antes.
  const { window: estWindow, runningLate } =
    etaHidden || order.status === 'pending_acceptance'
      ? { window: null, runningLate: false }
      : trackingHeadline(order, new Date());

  // El código de entrega (Task 1/2) sólo tiene sentido mientras el pedido
  // puede todavía llegar y el cliente puede necesitarlo en la puerta — el
  // mismo rango que "pedido vivo" (Task 4): nunca mientras se verifica el
  // pago (puede morir ahí) ni una vez entregado o muerto.
  const showDeliveryCode = isLiveOrder(order.status);

  // §7.6 del spec: "en los tres estados terminales de fracaso no se dibujan
  // los pasos" — el texto que ya existe (rechazado/cancelado/vencido) dice
  // todo lo que hay que decir. Reusa la misma lista que ya gobierna "volver
  // al carrito" para esos tres estados.
  const showSteps = !CART_RECOVERABLE_STATUSES.includes(order.status);

  return (
    <SafeAreaView style={styles.safeArea}>
      {/* Important 8 de la revisión final: el formulario de calificación
          trae un campo de texto cerca del final de la pantalla — sin
          `ScrollView`, el teclado podía taparlo sin forma de desplazarse
          hasta él. `keyboardShouldPersistTaps="handled"` deja que un toque
          en un botón (p. ej. una estrella) cierre el teclado sin que haga
          falta un segundo toque. */}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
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
            {statusHeadline(order.status)}
          </AppText>
        ) : null}

        {error ? (
          <AppText variant="label" testID="order-verification-error">
            {error}
          </AppText>
        ) : null}

        {isStale ? <StaleNotice lastUpdatedLabel={lastUpdatedLabel} /> : null}

        {runningLate ? (
          <AppText variant="label" testID="order-running-late">
            Se está demorando un poco más de lo esperado.
          </AppText>
        ) : estWindow ? (
          <AppText variant="body" testID="order-eta">
            Llega entre {estWindow.fromLabel} y {estWindow.toLabel}
          </AppText>
        ) : null}

        {order.status === 'on_the_way' ? (
          <LottieView
            testID="order-on-the-way-animation"
            source={require('@/assets/animations/scooter.json')}
            autoPlay
            loop
            style={styles.deliveryAnimation}
          />
        ) : null}

        {showSteps ? <StatusTimeline steps={trackingSteps(order)} /> : null}

        {showDeliveryCode ? <DeliveryCode code={order.deliveryCode} /> : null}

        <Price cents={order.totalCents} testID="order-total" style={styles.totalPrice} />

        {/* Important 7.1 de la revisión final: la dirección de entrega está
            en el mockup de §7.7 (abajo de todo, debajo del total) pero
            ninguna tarea de este plan la llegó a dibujar acá. */}
        <AppText variant="body" testID="order-address">
          {order.address.formattedAddress}
        </AppText>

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

        {/* §7.7 del spec: la calificación va debajo de todo, y sólo una vez
            entregado el pedido — `RatingForm` decide por su cuenta si eso
            significa mostrar el formulario o las estrellas ya puestas. */}
        {order.status === 'delivered' ? <RatingForm orderId={order.id} rating={order.rating} /> : null}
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
  deliveryAnimation: {
    width: 220,
    height: 220,
    alignSelf: 'center',
  },
  statusLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
