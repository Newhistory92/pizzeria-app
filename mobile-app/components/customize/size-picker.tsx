import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { isSelectorDrawn } from '@/lib/catalog/availability';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { ProductCustomizationSizeDto } from '@/types/api';

export type SizePickerProps = {
  sizes: ProductCustomizationSizeDto[];
  selectedId: string;
  onSelect: (sizeId: string) => void;
};

/**
 * Selector de tamaño — Task 14 del plan de `mobile-app-vitrina`.
 *
 * Un producto con un solo tamaño no tiene nada para elegir acá: no se
 * dibuja (`isSelectorDrawn`, la misma regla que `CrustPicker`).
 */
export function SizePicker({ sizes, selectedId, onSelect }: SizePickerProps) {
  if (!isSelectorDrawn(sizes)) {
    return null;
  }

  return (
    <View style={styles.section} testID="customize-size-picker">
      <AppText variant="title">Tamaño</AppText>
      <View style={styles.row}>
        {sizes.map((size) => {
          const selected = size.id === selectedId;
          return (
            <Pressable
              key={size.id}
              testID={`size-option-${size.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onSelect(size.id)}
              style={[styles.chip, selected ? styles.chipSelected : null]}
            >
              <AppText variant="label" style={selected ? styles.chipTextSelected : undefined}>
                {size.name}
              </AppText>
              <Price cents={size.priceCents} style={selected ? styles.chipTextSelected : undefined} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.crema,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.xs,
  },
  chipSelected: {
    borderColor: colors.terracota,
    backgroundColor: colors.terracota,
  },
  chipTextSelected: {
    color: textOnBackground.onTerracota,
  },
});
