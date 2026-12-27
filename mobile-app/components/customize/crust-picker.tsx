import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { crustsForSize, isSelectorDrawn } from '@/lib/catalog/availability';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { ProductCustomizationCrustDto } from '@/types/api';

export type CrustPickerProps = {
  crusts: ProductCustomizationCrustDto[];
  sizeId: string;
  selectedId: string | null;
  onSelect: (crustId: string) => void;
};

/**
 * Selector de masa — Task 14. Sólo se muestran las masas que tienen precio
 * para el tamaño elegido (una masa sin precio ahí no existe para ese
 * tamaño). Si después de filtrar queda una sola (o ninguna), no hay nada
 * para elegir y no se dibuja.
 */
export function CrustPicker({ crusts, sizeId, selectedId, onSelect }: CrustPickerProps) {
  const availableCrusts = crustsForSize(crusts, sizeId);

  if (!isSelectorDrawn(availableCrusts)) {
    return null;
  }

  return (
    <View style={styles.section} testID="customize-crust-picker">
      <AppText variant="title">Masa</AppText>
      <View style={styles.row}>
        {availableCrusts.map((crust) => {
          const selected = crust.id === selectedId;
          const extraPriceCents = crust.prices.find((price) => price.sizeId === sizeId)?.extraPriceCents ?? 0;
          return (
            <Pressable
              key={crust.id}
              testID={`crust-option-${crust.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onSelect(crust.id)}
              style={[styles.chip, selected ? styles.chipSelected : null]}
            >
              <AppText variant="label" style={selected ? styles.chipTextSelected : undefined}>
                {crust.name}
              </AppText>
              {extraPriceCents !== 0 ? (
                <Price cents={extraPriceCents} style={selected ? styles.chipTextSelected : undefined} />
              ) : null}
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
