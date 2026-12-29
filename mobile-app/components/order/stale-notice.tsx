import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';

export interface StaleNoticeProps {
  /** Hora `HH:MM` del último dato bueno (Task 6), o null si todavía no hubo ninguno. */
  lastUpdatedLabel: string | null;
}

/**
 * Aviso de que hace rato no se pudo actualizar el pedido (`isStale` del
 * hook, Task 6, §8 del spec) — el cliente sigue viendo el último dato bueno,
 * pero sabe que puede estar viejo.
 */
export function StaleNotice({ lastUpdatedLabel }: StaleNoticeProps) {
  return (
    <View style={styles.container} testID="order-stale">
      <AppText variant="label" style={styles.text}>
        {lastUpdatedLabel
          ? `No pudimos actualizar el pedido. Lo que ves es de las ${lastUpdatedLabel}.`
          : 'No pudimos actualizar el pedido.'}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.crema,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.terracota,
    borderRadius: radii.sm,
    padding: spacing.sm,
  },
  text: {
    color: textOnBackground.onCrema,
  },
});
