import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';

import { CouponField } from '@/components/checkout/coupon-field';
import { LoyaltySection } from '@/components/checkout/loyalty-section';
import { OrderSummary } from '@/components/checkout/order-summary';
import { cashChangeBlocksConfirm, PaymentPicker } from '@/components/checkout/payment-picker';
import { CheckoutTotals } from '@/components/checkout/totals';
import { AppButton } from '@/components/ui/button';
import { PizzaLoading } from '@/components/ui/pizza-loading';
import { AppText } from '@/components/ui/text';
import { useLoyalty } from '@/hooks/use-loyalty';
import { useQuote } from '@/hooks/use-quote';
import { useRedirectOnSignOut } from '@/hooks/use-redirect-on-sign-out';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { useCheckoutAttempt, type CheckoutAttemptInput } from '@/lib/checkout/attempt';
import { couponRejectionText } from '@/lib/checkout/coupon-reasons';
import { quotedDeliveryFeeCents } from '@/lib/checkout/delivery-fee';
import { colors, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { Cart } from '@/store/cart';
import type { CreateOrderBody, PaymentMethod } from '@/types/api';

/**
 * Estado de resolver el envío "real" en vivo de la zona (Task 11, §7.12 del
 * spec), a partir del `addressId` de la URL: busca la dirección elegida
 * (Task 8) para sacar su lat/lng, y resuelve su zona AHORA con
 * `api.resolveZone` — nunca la foto vieja de `AddressDto.deliveryFeeCents`,
 * que es el "visto" (eso lo resuelve `useQuote` por su cuenta, no esta
 * pantalla).
 *
 * `invalidAddress`/`retryable` (hallazgo I4 de la revisión final) separan
 * dos desenlaces que antes caían en el mismo mensaje genérico sin salida:
 * la dirección ya no existe o su zona ya no resuelve (algo PERMANENTE —
 * tiene que mandar de vuelta a elegir otra) de un error de red/servidor
 * (algo TEMPORAL — tiene que ofrecer reintentar, no un callejón sin salida).
 */
type RealFeeState =
  | { status: 'loading' }
  | { status: 'resolved'; realZoneFeeCents: number }
  | { status: 'invalidAddress' }
  | { status: 'retryable' };

/**
 * Task 11 de la rebanada 2 (identidad y checkout): cotización firmada y
 * confirmación del pedido.
 *
 * El envío declarado al backend tiene dos fuentes distintas a propósito
 * (§7.12 del spec, ver brief de esta tarea):
 * - el "visto" (lo que el cliente vio en el carrito) lo resuelve `useQuote`
 *   por su cuenta, contra `cart.zoneId` (corregido como hallazgo I1 de la
 *   revisión final — antes usaba la dirección, no el carrito);
 * - el "real" (el envío EN VIVO de la zona, que pudo cambiar desde
 *   entonces) lo resuelve esta pantalla, acá abajo, porque es quien tiene
 *   lat/lng a mano para llamar a `api.resolveZone`.
 *
 * Es una llamada a `api.addresses()` liviana y duplicada con la que hace
 * `useQuote` — a propósito: no hay una caché compartida para esto, está
 * fuera de alcance de esta tarea.
 */
export default function CheckoutScreen() {
  const { addressId } = useLocalSearchParams<{ addressId: string }>();
  const { cart } = useCart();
  const router = useRouter();
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [realFee, setRealFee] = useState<RealFeeState>({ status: 'loading' });
  const [reloadToken, setReloadToken] = useState(0);

  // Hallazgo I2 de la revisión final: un 401 a mitad del checkout (la
  // sesión se cae mientras se cotiza, se aplica un cupón, o se confirma) no
  // llevaba al login — el cliente sólo veía el error genérico de la llamada
  // que falló, y cualquier reintento salía igual, sin token. Se monta acá
  // (no sólo dentro de `CheckoutContent`) para cubrir también la resolución
  // del envío real, de arriba.
  useRedirectOnSignOut({ addressId });

  useEffect(() => {
    let cancelled = false;
    setRealFee({ status: 'loading' });

    (async () => {
      try {
        const addresses = await api.addresses();
        const address = addresses.find((candidate) => candidate.id === addressId);
        if (!address) {
          // La dirección ya no está entre las del cliente (borrada, o de
          // otro usuario) — es el mismo caso que un 404 de `resolveZone`:
          // permanente, manda a elegir otra.
          if (!cancelled) {
            setRealFee({ status: 'invalidAddress' });
          }
          return;
        }
        const resolved = await api.resolveZone(address.lat, address.lng);
        if (!cancelled) {
          setRealFee({ status: 'resolved', realZoneFeeCents: resolved.deliveryFeeCents });
        }
      } catch (cause) {
        if (cancelled) {
          return;
        }
        if (cause instanceof ApiError && cause.status === 404) {
          setRealFee({ status: 'invalidAddress' });
        } else {
          setRealFee({ status: 'retryable' });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [addressId, reloadToken]);

  // Efecto separado (no durante el render): navegar es un side effect.
  useEffect(() => {
    if (realFee.status === 'invalidAddress') {
      router.replace('/(customer)/address?invalidAddress=1');
    }
  }, [realFee.status, router]);

  const retry = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  if (realFee.status !== 'resolved') {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.statusBox}>
          {realFee.status === 'loading' ? (
            <>
              <PizzaLoading testID="checkout-shipping-loading" />
              <AppText variant="body">Calculando tu envío…</AppText>
            </>
          ) : null}
          {realFee.status === 'retryable' ? (
            <>
              <AppText variant="body" testID="checkout-zone-error">
                No pudimos calcular tu envío. Volvé a intentarlo.
              </AppText>
              <AppButton label="Reintentar" variant="secondary" testID="checkout-zone-retry-button" onPress={retry} />
            </>
          ) : null}
          {/* 'invalidAddress' no muestra nada: el efecto de arriba ya está navegando a la pantalla de dirección. */}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <CheckoutContent
      addressId={addressId ?? ''}
      cart={cart}
      paymentMethod={paymentMethod}
      onChangePaymentMethod={setPaymentMethod}
      realZoneFeeCents={realFee.realZoneFeeCents}
    />
  );
}

/**
 * Separado de `CheckoutScreen` para que `useQuote` (y su `realZoneFeeCents`,
 * que el hook recibe como un número en firme, nunca "todavía no sé") sólo
 * se monte una vez que la pantalla ya resolvió el envío real — antes de eso
 * no hay nada válido que cotizar.
 */
function CheckoutContent({
  addressId,
  cart,
  paymentMethod,
  onChangePaymentMethod,
  realZoneFeeCents,
}: {
  addressId: string;
  cart: Cart;
  paymentMethod: PaymentMethod;
  onChangePaymentMethod: (method: PaymentMethod) => void;
  realZoneFeeCents: number;
}) {
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [loyaltyRewardId, setLoyaltyRewardId] = useState<string | null>(null);
  // Hallazgo C1 de la revisión final: arranca en `null`, nunca en `0`. El
  // backend sólo trata como "no informado" el campo AUSENTE del body — `0`
  // es siempre `< totalCents`, así que mandarlo (el camino por defecto, si
  // nadie toca el campo) rompe SIEMPRE la creación del pedido en efectivo
  // contra el backend real. Ver `handleConfirm` más abajo, donde se omite
  // el campo cuando esto sigue en `null`.
  const [cashChangeForCents, setCashChangeForCents] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const router = useRouter();
  const { checkout: checkoutCart } = useCart();

  const attemptInput: CheckoutAttemptInput = useMemo(
    () => ({ cart, addressId, couponCode, loyaltyRewardId, paymentMethod }),
    [cart, addressId, couponCode, loyaltyRewardId, paymentMethod],
  );
  const { quote, isLoading, error, requote, isQuoteCurrent } = useQuote(attemptInput, realZoneFeeCents);
  const { idempotencyKey, clear: clearAttempt } = useCheckoutAttempt(attemptInput);
  const { balance: loyaltyBalance } = useLoyalty();

  // El backend siempre cobra como máximo el real (aplica `min()`, Task 9),
  // así que esta resta nunca da negativa — `Math.max(0, …)` es sólo
  // defensivo ante algo inesperado del lado del servidor.
  const absorbedCents = quote ? Math.max(0, realZoneFeeCents - quote.deliveryFeeCents) : 0;

  const cashBlocksConfirm = cashChangeBlocksConfirm(paymentMethod, cashChangeForCents, quote?.totalCents ?? 0);

  /**
   * Confirmación del pedido — Task 14, §7.12 del spec (donde realmente se
   * crea el pedido, maneja plata). El doble toque se corta con `isSubmitting`
   * (un guard de estado, nunca un debounce de tiempo): si ya está en `true`,
   * un segundo toque no hace nada.
   *
   * El "visto" para `quotedDeliveryFeeCents` acá es la PROPIA cotización en
   * pantalla (`quote.deliveryFeeCents`), un paso más reciente que el "visto"
   * que usa `useQuote` (anclado al carrito) — el cliente ya confirmó esa
   * cotización, así que es la base más reciente que vio.
   */
  const handleConfirm = async () => {
    // `idempotencyKey` no entra en este guard: `useCheckoutAttempt` siempre
    // devuelve una clave (derivada en el momento, síncrona — ver ese hook),
    // nunca vacía en un dispositivo real.
    if (isSubmitting || !quote || !isQuoteCurrent || cashBlocksConfirm) {
      return;
    }
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const body: CreateOrderBody = {
        idempotencyKey,
        addressId,
        paymentMethod,
        items: cart.items,
        comboIds: cart.comboIds,
        ...(couponCode ? { couponCode } : {}),
        ...(loyaltyRewardId ? { loyaltyRewardId } : {}),
        quotedDeliveryFeeCents: quotedDeliveryFeeCents(quote.deliveryFeeCents, realZoneFeeCents),
        quoteToken: quote.quoteToken,
        // Hallazgo C1: sólo viaja si el cliente escribió algo. `0` nunca se
        // manda — rompería siempre contra el backend real (ver el comentario
        // del estado, arriba).
        ...(paymentMethod === 'cash' && cashChangeForCents !== null ? { cashChangeForCents } : {}),
      };

      const order = await api.createOrder(body);

      // El pedido YA existe del lado del servidor — vaciar el carrito y
      // cerrar este intento de idempotencia ANTES de abrir el navegador de
      // Mercado Pago (hallazgo I8 de la revisión final): si el sistema mata
      // la app durante el pago, o si `openAuthSessionAsync` no puede abrir
      // el navegador, el cliente no tiene que volver a encontrarse el
      // carrito todavía lleno ni reintentar con una clave vieja.
      checkoutCart();
      clearAttempt();

      if (paymentMethod === 'mercadopago' && order.checkoutUrl) {
        try {
          await WebBrowser.openAuthSessionAsync(order.checkoutUrl, `pizzeria://orders/${order.id}`);
        } catch {
          // El pedido ya se creó (arriba) — un navegador que no pudo abrirse
          // no es "no pudimos crear tu pedido": se navega igual a la
          // pantalla del pedido, que verifica el pago por su cuenta
          // (`payment/sync`, §7.8 del spec).
        }
      }

      router.replace(`/(customer)/order/${order.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 502) {
        // Task 14: el 502 de Mercado Pago sin credenciales ya tiene un
        // mensaje propio pensado a propósito — I10 lo excluye explícitamente.
        setSubmitError('El pago con Mercado Pago no está disponible por ahora.');
      } else if (err instanceof ApiError) {
        // Hallazgo I10 de la revisión final: el backend da 409 por local
        // cerrado, por local en pausa Y por sellos insuficientes, y 400 por
        // mínimo de compra — los tres caían antes en el mismo mensaje fijo
        // ("El local acaba de cerrar") o en uno genérico que no
        // correspondía. `err.message` ya viene en castellano y es
        // específico de cada caso — se muestra tal cual.
        setSubmitError(err.message);
      } else {
        setSubmitError('No pudimos crear tu pedido. Volvé a intentarlo.');
      }
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Confirmá tu pedido
        </AppText>

        {/* Hallazgo I11 de la revisión final (§7.13 del spec): qué se está pidiendo, visible antes de confirmar. */}
        <OrderSummary cart={cart} />

        <View style={styles.paymentSection}>
          <AppText variant="title">Método de pago</AppText>
          <PaymentPicker
            value={paymentMethod}
            onChange={onChangePaymentMethod}
            cashChangeForCents={cashChangeForCents}
            onCashChange={setCashChangeForCents}
            totalCents={quote?.totalCents ?? 0}
          />
        </View>

        {isLoading && !quote ? (
          <View style={styles.statusBox}>
            <PizzaLoading testID="checkout-quote-loading" />
            <AppText variant="body">Cotizando tu pedido…</AppText>
          </View>
        ) : null}

        {error ? (
          <View style={styles.statusBox}>
            <AppText variant="body" testID="checkout-quote-error">
              {error}
            </AppText>
            <AppButton
              label="Cotizar de nuevo"
              variant="secondary"
              testID="checkout-requote-button"
              onPress={requote}
            />
          </View>
        ) : null}

        <View style={styles.couponSection}>
          <AppText variant="title">Cupón</AppText>
          <CouponField
            value={couponCode}
            onApply={(code) => {
              const trimmed = code.trim();
              setCouponCode(trimmed === '' ? null : trimmed);
            }}
          />
          {quote?.couponRejectionReason ? (
            <AppText variant="label" testID="checkout-coupon-rejection">
              {couponRejectionText(quote.couponRejectionReason)}
            </AppText>
          ) : null}
        </View>

        {loyaltyBalance ? (
          <LoyaltySection balance={loyaltyBalance} selectedRewardId={loyaltyRewardId} onSelect={setLoyaltyRewardId} />
        ) : null}

        {quote ? <CheckoutTotals quote={quote} absorbedCents={absorbedCents} /> : null}

        {submitError ? (
          <AppText variant="body" testID="checkout-order-error">
            {submitError}
          </AppText>
        ) : null}

        <AppButton
          label={isSubmitting ? 'Confirmando…' : 'Confirmar pedido'}
          variant="primary"
          testID="checkout-confirm"
          disabled={isSubmitting || !quote || !isQuoteCurrent || cashBlocksConfirm}
          onPress={handleConfirm}
        />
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
  title: {
    marginBottom: spacing.xs,
  },
  statusBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  paymentSection: {
    gap: spacing.sm,
  },
  couponSection: {
    gap: spacing.sm,
  },
});
