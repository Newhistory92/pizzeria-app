import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { optionStates } from '@/lib/catalog/validation';
import { colors, disabledTextOnCrema, radii, spacing } from '@/lib/theme/tokens';
import type { CartHalf } from '@/store/cart';
import type { ProductCustomizationModifierGroupDto } from '@/types/api';

export type ModifierGroupProps = {
  group: ProductCustomizationModifierGroupDto;
  half: CartHalf;
  sizeId: string;
  onToggleOption: (optionId: string) => void;
  testIDPrefix?: string;
};

/**
 * Grupo de extras (modificadores) — Task 14. Usa `optionStates` (Task 14,
 * `lib/catalog/validation.ts`) para saber qué opciones están deshabilitadas
 * y por qué, por esta mitad y este tamaño.
 *
 * `optionStates` ya filtra las opciones sin precio para este tamaño. Con una
 * sola el grupo se dibuja igual: es una casilla, y se elige entre llevarla o
 * no. Sólo desaparece cuando no queda ninguna.
 */
export function ModifierGroup({ group, half, sizeId, onToggleOption, testIDPrefix = 'modifier-option' }: ModifierGroupProps) {
  const states = optionStates(group, half, sizeId);

  if (states.length === 0) {
    return null;
  }

  const optionsById = new Map(group.options.map((option) => [option.id, option]));

  return (
    <View style={styles.section} testID={`customize-group-${group.id}`}>
      <AppText variant="title">{group.name}</AppText>
      {group.minSelect > 0 ? (
        <AppText variant="label">Obligatorio: elegí al menos {group.minSelect}.</AppText>
      ) : null}
      <View style={styles.list}>
        {states.map((state) => {
          const option = optionsById.get(state.optionId);
          if (!option) {
            return null;
          }
          const isSelected = (half.addedOptionIds ?? []).includes(option.id);
          const priceCents = option.prices.find((price) => price.sizeId === sizeId)?.priceCents ?? 0;

          return (
            <Pressable
              key={option.id}
              testID={`${testIDPrefix}-${option.id}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected, disabled: state.disabled }}
              disabled={state.disabled}
              onPress={() => onToggleOption(option.id)}
              style={styles.row}
            >
              <View 
                style={[
                  styles.checkbox,
                  isSelected ? styles.checkboxChecked : null,
                  state.disabled ? styles.checkboxDisabled : null,
                ]}
              />
              <View style={styles.info}>
                <AppText variant="body" style={state.disabled ? styles.textDisabled : undefined}>
                  {option.name}
                </AppText>
                {state.disabled && state.reason ? (
                  <AppText variant="label" style={styles.reasonText} testID={`${testIDPrefix}-${option.id}-reason`}>
                    {state.reason}
                  </AppText>
                ) : null}
              </View>
              <Price cents={priceCents} style={state.disabled ? styles.textDisabled : undefined} />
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
  list: {
    gap: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.sm,
    paddingVertical: spacing.xs,
  },
  textDisabled: {
    color: disabledTextOnCrema,
  },
  info: {
    flex: 1,
    gap: spacing.xs,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: radii.sm,
    borderWidth: 2,
    borderColor: colors.oliva,
  },
  checkboxChecked: {
    backgroundColor: colors.oliva,
  },
  checkboxDisabled: {
    borderStyle: 'dashed',
    borderColor: disabledTextOnCrema,
  },
  reasonText: {
    color: colors.terracota,
  },
});
