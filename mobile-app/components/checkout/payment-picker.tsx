import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { formatPriceARS } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { PaymentMethod } from '@/types/api';

export interface PaymentPickerProps {
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
  /**
   * Vuelto pedido, YA EN CENTAVOS — lo que la pantalla (Task 14) guarda en su
   * propio estado para mandar en `CreateOrderBody.cashChangeForCents`. `null`
   * mientras el cliente no tipeó nada. Sólo importa con `value === 'cash'`.
   */
  cashChangeForCents: number | null;
  /** Notifica el vuelto pedido, ya convertido a centavos. */
  onCashChange: (cents: number) => void;
  /** Total de la cotización firmada — para calcular el vuelto a mostrar. */
  totalCents: number;
}

/**
 * Selector de método de pago del checkout — Task 14 de la rebanada 2
 * (identidad y checkout). Reemplaza el selector mínimo que agregó la Task 11
 * sólo para poder probar la recotización al cambiar de método; conserva sus
 * mismos testIDs (`checkout-payment-cash`/`checkout-payment-mercadopago`)
 * porque el test de esa tarea (`checkout-quote.test.tsx`) los toca.
 *
 * El campo de vuelto en efectivo recibe PESOS (lo que el cliente tipea, un
 * billete real de uso común como "10000"), y convierte a centavos antes de
 * notificar — `cashChangeForCents` que llega como prop ya está en centavos,
 * nunca se vuelve a convertir.
 */
export function PaymentPicker({ value, onChange, cashChangeForCents, onCashChange, totalCents }: PaymentPickerProps) {
  const [draftPesos, setDraftPesos] = useState('');

  const handleChangeText = (text: string) => {
    setDraftPesos(text);
    const pesos = Number(text);
    onCashChange(Number.isFinite(pesos) ? Math.round(pesos * 100) : 0);
  };

  const hasEnoughForChange = cashChangeForCents !== null && cashChangeForCents >= totalCents;

  return (
    <View style={styles.container}>
      <View style={styles.buttons}>
        <AppButton
          label="Efectivo"
          variant={value === 'cash' ? 'primary' : 'secondary'}
          testID="checkout-payment-cash"
          onPress={() => onChange('cash')}
        />
        <AppButton
          label="Mercado Pago"
          variant={value === 'mercadopago' ? 'primary' : 'secondary'}
          testID="checkout-payment-mercadopago"
          onPress={() => onChange('mercadopago')}
        />
      </View>

      {value === 'cash' ? (
        <View style={styles.cashSection}>
          <AppText variant="label">¿Con cuánto pagás?</AppText>
          <TextInput
            testID="cash-change-input"
            value={draftPesos}
            onChangeText={handleChangeText}
            placeholder="Ej: 10000"
            placeholderTextColor={colors.oliva}
            keyboardType="numeric"
            style={styles.input}
          />
          {hasEnoughForChange ? (
            <AppText variant="body" testID="checkout-cash-change">
              Tu vuelto: {formatPriceARS(cashChangeForCents - totalCents)}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  buttons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  cashSection: {
    gap: spacing.xs,
  },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.doradoTostado,
    color: textOnBackground.onDoradoTostado,
    padding: spacing.sm,
  },
});
