import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing } from '@/lib/theme/tokens';

export type IngredientListProps = {
  ingredients: Array<{ id: string; name: string; removable: boolean }>;
  removedIds: string[];
  onToggle: (ingredientId: string) => void;
  testIDPrefix?: string;
};

/**
 * Lista de ingredientes removibles del tamaño elegido — Task 14. Un
 * ingrediente no removible se muestra (para que el cliente sepa que lleva
 * ese ingrediente) pero no se puede destildar: su fila queda deshabilitada.
 *
 * Sin ingredientes para este tamaño, no hay nada que mostrar.
 */
export function IngredientList({ ingredients, removedIds, onToggle, testIDPrefix = 'ingredient' }: IngredientListProps) {
  if (ingredients.length === 0) {
    return null;
  }

  return (
    <View style={styles.section} testID={`${testIDPrefix}-list`}>
      <AppText variant="title">Ingredientes</AppText>
      <View style={styles.list}>
        {ingredients.map((ingredient) => {
          const removed = removedIds.includes(ingredient.id);
          return (
            <Pressable
              key={ingredient.id}
              testID={`${testIDPrefix}-${ingredient.id}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: !removed, disabled: !ingredient.removable }}
              disabled={!ingredient.removable}
              onPress={() => onToggle(ingredient.id)}
              style={styles.row}
            >
              <View style={[styles.checkbox, !removed ? styles.checkboxChecked : null]} />
              <AppText variant="body" style={removed ? styles.removedText : undefined}>
                {ingredient.name}
              </AppText>
              {!ingredient.removable ? <AppText variant="label">no removible</AppText> : null}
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
    paddingVertical: spacing.xs,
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
  removedText: {
    textDecorationLine: 'line-through',
  },
});
