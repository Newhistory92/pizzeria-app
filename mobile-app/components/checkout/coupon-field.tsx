import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { colors, placeholderTextOnCrema, radii, spacing, textOnBackground } from '@/lib/theme/tokens';

export interface CouponFieldProps {
  /**
   * Código YA APLICADO — lo que la pantalla tiene confirmado en su propio
   * estado (Task 12). Se usa para que, si el componente se vuelve a montar,
   * muestre qué está aplicado ahora; no es lo que el cliente está tipeando.
   */
  value: string | null;
  /** Notifica qué texto se quiere aplicar. No llama a la API ni conoce el motivo de rechazo — eso lo resuelve la pantalla. */
  onApply: (code: string) => void;
}

/**
 * Campo de cupón del checkout — Task 12 de la rebanada 2 (identidad y
 * checkout). Tiene su propio estado de texto "borrador" mientras el cliente
 * escribe; el botón "Aplicar" es lo único que notifica hacia afuera.
 */
export function CouponField({ value, onApply }: CouponFieldProps) {
  const [draft, setDraft] = useState(value ?? '');

  return (
    <View style={styles.container}>
      <TextInput
        testID="coupon-field-input"
        value={draft}
        onChangeText={setDraft}
        placeholder="Código de cupón"
        placeholderTextColor={placeholderTextOnCrema}
        autoCapitalize="characters"
        style={styles.input}
      />
      <AppButton label="Aplicar" variant="secondary" testID="coupon-field-apply" onPress={() => onApply(draft)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
  },
  input: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.doradoTostado,
    color: textOnBackground.onDoradoTostado,
    padding: spacing.sm,
  },
});
