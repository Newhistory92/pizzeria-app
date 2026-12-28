import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { formatPriceARS, parsePriceARSInput } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { colors, placeholderTextOnCrema, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { PaymentMethod } from '@/types/api';

export interface PaymentPickerProps {
  value: PaymentMethod;
  onChange: (method: PaymentMethod) => void;
  /**
   * Vuelto pedido, YA EN CENTAVOS — lo que la pantalla (Task 14) guarda en su
   * propio estado para mandar en `CreateOrderBody.cashChangeForCents`. `null`
   * mientras el cliente no tipeó nada (o borró lo que había tipeado) — nunca
   * `0`: el backend sólo trata como "no informado" el campo ausente, y `0` es
   * siempre `< totalCents`, así que mandarlo rompe la creación del pedido
   * (hallazgo C1 de la revisión final). Sólo importa con `value === 'cash'`.
   */
  cashChangeForCents: number | null;
  /** Notifica el vuelto pedido, ya convertido a centavos (o `null` si el campo quedó vacío/inválido). */
  onCashChange: (cents: number | null) => void;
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
 * El campo de vuelto en efectivo recibe PESOS, con el formato es-AR que el
 * cliente tipea de verdad (punto de miles opcional: "10000" o "10.000" son
 * lo mismo) — `parsePriceARSInput` (hallazgo C1) es quien lo interpreta,
 * nunca `Number(text)` directo. Vacío o imposible de interpretar notifica
 * `null`, no `0`.
 */
export function PaymentPicker({ value, onChange, cashChangeForCents, onCashChange, totalCents }: PaymentPickerProps) {
  const [draftPesos, setDraftPesos] = useState('');

  const handleChangeText = (text: string) => {
    setDraftPesos(text);
    onCashChange(parsePriceARSInput(text));
  };

  const hasEnoughForChange = cashChangeForCents !== null && cashChangeForCents >= totalCents;
  // El cliente escribió algo, pero no alcanza el total: se lo decimos en el
  // campo y no dejamos confirmar (Task `checkout.tsx` deshabilita
  // `checkout-confirm` con este mismo criterio) — no hace falta esperar al
  // 400 del servidor para avisarlo.
  const notEnoughForChange = cashChangeForCents !== null && cashChangeForCents < totalCents;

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
          <AppText variant="label">¿Con cuánto pagás? (opcional)</AppText>
          <TextInput
            testID="cash-change-input"
            value={draftPesos}
            onChangeText={handleChangeText}
            placeholder="Ej: 10000"
            placeholderTextColor={placeholderTextOnCrema}
            keyboardType="numeric"
            style={styles.input}
          />
          {hasEnoughForChange ? (
            <AppText variant="body" testID="checkout-cash-change">
              Tu vuelto: {formatPriceARS(cashChangeForCents - totalCents)}
            </AppText>
          ) : null}
          {notEnoughForChange ? (
            <AppText variant="label" style={styles.notEnoughText} testID="checkout-cash-not-enough">
              Ese monto no alcanza para pagar el total del pedido.
            </AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** `true` cuando lo que el cliente escribió bloquea confirmar (Task `checkout.tsx` la usa en `disabled`). */
export function cashChangeBlocksConfirm(
  paymentMethod: PaymentMethod,
  cashChangeForCents: number | null,
  totalCents: number,
): boolean {
  return paymentMethod === 'cash' && cashChangeForCents !== null && cashChangeForCents < totalCents;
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
  notEnoughText: {
    color: colors.terracota,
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
