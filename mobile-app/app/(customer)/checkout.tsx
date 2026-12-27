import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';

import { CouponField } from '@/components/checkout/coupon-field';
import { LoyaltySection } from '@/components/checkout/loyalty-section';
import { CheckoutTotals } from '@/components/checkout/totals';
import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { useLoyalty } from '@/hooks/use-loyalty';
import { useQuote } from '@/hooks/use-quote';
import { api } from '@/lib/api/endpoints';
import type { CheckoutAttemptInput } from '@/lib/checkout/attempt';
import { couponRejectionText } from '@/lib/checkout/coupon-reasons';
import { colors, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { Cart } from '@/store/cart';
import type { PaymentMethod } from '@/types/api';

/**
 * Estado de resolver el envío "real" en vivo de la zona (Task 11, §7.12 del
 * spec), a partir del `addressId` de la URL: busca la dirección elegida
 * (Task 8) para sacar su lat/lng, y resuelve su zona AHORA con
 * `api.resolveZone` — nunca la foto vieja de `AddressDto.deliveryFeeCents`,
 * que es el "visto" (eso lo resuelve `useQuote` por su cuenta, no esta
 * pantalla).
 */
type RealFeeState =
  | { status: 'loading' }
  | { status: 'resolved'; realZoneFeeCents: number }
  | { status: 'error' };

/**
 * Task 11 de la rebanada 2 (identidad y checkout): cotización firmada y
 * confirmación del pedido.
 *
 * El envío declarado al backend tiene dos fuentes distintas a propósito
 * (§7.12 del spec, ver brief de esta tarea):
 * - el "visto" (lo que el cliente vio en la pantalla de dirección) lo
 *   resuelve `useQuote` por su cuenta, buscando la misma dirección;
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
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [realFee, setRealFee] = useState<RealFeeState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setRealFee({ status: 'loading' });

    (async () => {
      try {
        const addresses = await api.addresses();
        const address = addresses.find((candidate) => candidate.id === addressId);
        if (!address) {
          if (!cancelled) {
            setRealFee({ status: 'error' });
          }
          return;
        }
        const resolved = await api.resolveZone(address.lat, address.lng);
        if (!cancelled) {
          setRealFee({ status: 'resolved', realZoneFeeCents: resolved.deliveryFeeCents });
        }
      } catch {
        if (!cancelled) {
          setRealFee({ status: 'error' });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [addressId]);

  if (realFee.status !== 'resolved') {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.statusBox}>
          {realFee.status === 'loading' ? (
            <>
              <ActivityIndicator color={colors.terracota} />
              <AppText variant="body">Calculando tu envío…</AppText>
            </>
          ) : (
            <AppText variant="body" testID="checkout-zone-error">
              No pudimos calcular tu envío. Volvé a intentarlo.
            </AppText>
          )}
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

  const attemptInput: CheckoutAttemptInput = useMemo(
    () => ({ cart, addressId, couponCode, loyaltyRewardId, paymentMethod }),
    [cart, addressId, couponCode, loyaltyRewardId, paymentMethod],
  );
  const { quote, isLoading, error, requote } = useQuote(attemptInput, realZoneFeeCents);
  const { balance: loyaltyBalance } = useLoyalty();

  // El backend siempre cobra como máximo el real (aplica `min()`, Task 9),
  // así que esta resta nunca da negativa — `Math.max(0, …)` es sólo
  // defensivo ante algo inesperado del lado del servidor.
  const absorbedCents = quote ? Math.max(0, realZoneFeeCents - quote.deliveryFeeCents) : 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Confirmá tu pedido
        </AppText>

        <View style={styles.paymentSection}>
          <AppText variant="title">Método de pago</AppText>
          <View style={styles.paymentButtons}>
            <AppButton
              label="Efectivo"
              variant={paymentMethod === 'cash' ? 'primary' : 'secondary'}
              testID="checkout-payment-cash"
              onPress={() => onChangePaymentMethod('cash')}
            />
            <AppButton
              label="Mercado Pago"
              variant={paymentMethod === 'mercadopago' ? 'primary' : 'secondary'}
              testID="checkout-payment-mercadopago"
              onPress={() => onChangePaymentMethod('mercadopago')}
            />
          </View>
        </View>

        {isLoading && !quote ? (
          <View style={styles.statusBox}>
            <ActivityIndicator color={colors.terracota} />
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
  paymentButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
});
