import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';

export type HalvesToggleProps = {
  allowsHalves: boolean;
  value: boolean;
  onChange: (value: boolean) => void;
};

/**
 * Interruptor de "mitad y mitad" — Task 14. Sólo aparece cuando el producto
 * lo permite (`allowsHalves`); si no, no hay nada que mostrar.
 */
export function HalvesToggle({ allowsHalves, value, onChange }: HalvesToggleProps) {
  if (!allowsHalves) {
    return null;
  }

  return (
    <Pressable
      testID="halves-toggle"
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={styles.row}
    >
      <AppText variant="body">Mitad y mitad</AppText>
      <View style={[styles.track, value ? styles.trackOn : null]}>
        <View style={[styles.thumb, value ? styles.thumbOn : null]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
  },
  track: {
    width: 44,
    height: 24,
    borderRadius: radii.full,
    backgroundColor: colors.doradoTostado,
    justifyContent: 'center',
    padding: 2,
  },
  trackOn: {
    backgroundColor: colors.terracota,
  },
  thumb: {
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: textOnBackground.onDoradoTostado,
    alignSelf: 'flex-start',
  },
  thumbOn: {
    backgroundColor: textOnBackground.onTerracota,
    alignSelf: 'flex-end',
  },
});
