import { StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { colors, radii, spacing } from '@/lib/theme/tokens';
import type { PublicComboDto } from '@/types/api';

export type ComboCardProps = {
  combo: PublicComboDto;
  onAdd: (combo: PublicComboDto) => void;
};

/**
 * Tarjeta de combo — Task 13 del plan de `mobile-app-vitrina`. Lista "lo que
 * incluye" directo de `PublicComboItemDto` (son strings de display —
 * `productName`/`sizeName`/`crustName` — no ids, así que no hace falta
 * resolver nada contra el catálogo para mostrarlo).
 */
export function ComboCard({ combo, onAdd }: ComboCardProps) {
  return (
    <View testID={`catalog-combo-${combo.id}`} style={styles.card}>
      <View style={styles.header}>
        <AppText variant="title" style={styles.name}>
          {combo.name}
        </AppText>
        <Price cents={combo.priceCents} />
      </View>
      <View style={styles.items}>
        {combo.items.map((item, index) => (
          <AppText key={index} variant="label" testID={`catalog-combo-${combo.id}-item-${index}`}>
            {item.quantity}x {item.productName} ({item.sizeName}, {item.crustName})
          </AppText>
        ))}
      </View>
      <AppButton
        label="Agregar combo"
        accessibilityLabel={`Agregar ${combo.name}`}
        testID={`catalog-combo-${combo.id}-add`}
        onPress={() => onAdd(combo)}
        style={styles.addButton}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.doradoTostado,
    padding: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  name: {
    flex: 1,
  },
  items: {
    gap: 2,
  },
  addButton: {
    marginTop: spacing.xs,
  },
});
