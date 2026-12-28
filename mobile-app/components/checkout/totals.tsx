import { StyleSheet, View } from 'react-native';

import { Price } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { colors, spacing } from '@/lib/theme/tokens';
import type { OrderQuoteDto } from '@/types/api';

export interface CheckoutTotalsProps {
  /** La cotización firmada por el backend (`POST /orders/quote`) — nunca el estimado del cliente. */
  quote: OrderQuoteDto;
  /**
   * Cuánto absorbió el local del envío (Task 9): `realZoneFeeCents -
   * quote.deliveryFeeCents`, nunca negativo. Lo calcula quien use este
   * componente (tiene ambos valores a mano) — acá sólo se muestra el aviso
   * cuando es `> 0`.
   */
  absorbedCents: number;
}

/**
 * Desglose final de la cotización — Task 11, §7.12 del spec. Subtotal,
 * envío, cada descuento aplicado por su `labelSnapshot` (nunca un rótulo
 * inventado acá: es el nombre que el backend ya congeló para esa promo/cupón
 * en el momento de cotizar) y el total, todos tal cual los devolvió el
 * backend — nunca el estimado del cliente (`estimateOrder`, Task 9 de la
 * rebanada 1), que puede no coincidir con lo que el servidor termina
 * cobrando.
 */
export function CheckoutTotals({ quote, absorbedCents }: CheckoutTotalsProps) {
  return (
    <View style={styles.container} testID="checkout-totals">
      <Row label="Subtotal" cents={quote.subtotalCents} testID="checkout-subtotal" />
      <Row label="Envío" cents={quote.deliveryFeeCents} testID="checkout-delivery-fee" />
      {quote.discounts.map((discount, index) => (
        <Row
          key={`${discount.origin}-${index}`}
          label={discount.labelSnapshot}
          cents={-discount.amountCents}
          testID={`checkout-discount-${index}`}
        />
      ))}
      <Row label="Total" cents={quote.totalCents} testID="checkout-total" emphasized />

      {absorbedCents > 0 ? (
        <AppText variant="label" style={styles.absorbedNotice} testID="checkout-absorbed-notice">
          Te mantenemos el envío al precio que viste antes — nosotros absorbemos la diferencia.
        </AppText>
      ) : null}
    </View>
  );
}

function Row({
  label,
  cents,
  testID,
  emphasized,
}: {
  label: string;
  cents: number;
  testID: string;
  emphasized?: boolean;
}) {
  return (
    <View style={styles.row}>
      <AppText variant={emphasized ? 'title' : 'body'}>{label}</AppText>
      <Price cents={cents} testID={testID} style={emphasized ? styles.totalPrice : undefined} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.oliva,
    paddingTop: spacing.md,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  totalPrice: {
    fontSize: 20,
  },
  absorbedNotice: {
    color: colors.oliva,
    marginTop: spacing.xs,
  },
});
