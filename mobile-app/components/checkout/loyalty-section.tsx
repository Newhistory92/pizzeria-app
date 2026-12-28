import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { LoyaltyBalanceDto } from '@/types/api';

export interface LoyaltySectionProps {
  /** Saldo de sellos del cliente (Task 1: `api.loyalty`) — `rewards[].affordable` ya viene calculado por el backend. */
  balance: LoyaltyBalanceDto;
  selectedRewardId: string | null;
  /** `null` para deseleccionar (hallazgo I6 de la revisión final). */
  onSelect: (rewardId: string | null) => void;
}

/**
 * Sellos y premios del checkout — Task 12 de la rebanada 2 (identidad y
 * checkout). Un premio `affordable` es tocable y notifica `onSelect`; uno que
 * no alcanza se muestra apagado, sin `Pressable`, y dice cuántos sellos
 * faltan. Tocar el premio YA elegido lo deselecciona (I6 de la revisión
 * final) — antes volvía a elegir el mismo, sin forma de sacarlo del pedido
 * sin elegir otro.
 */
export function LoyaltySection({ balance, selectedRewardId, onSelect }: LoyaltySectionProps) {
  return (
    <View style={styles.container} testID="loyalty-section">
      <AppText variant="title">Tus sellos: {balance.stamps}</AppText>
      {balance.rewards.map((reward) => {
        if (!reward.affordable) {
          const missingStamps = reward.stampsRequired - balance.stamps;
          return (
            <View key={reward.id} style={styles.rewardDisabled} testID={`loyalty-reward-${reward.id}`}>
              <AppText variant="body" style={styles.disabledText}>
                {reward.name}
              </AppText>
              <AppText variant="label" style={styles.disabledText}>
                Te faltan {missingStamps} sellos
              </AppText>
            </View>
          );
        }

        const selected = reward.id === selectedRewardId;
        return (
          <Pressable
            key={reward.id}
            onPress={() => onSelect(selected ? null : reward.id)}
            testID={`loyalty-reward-${reward.id}`}
          >
            <View style={[styles.reward, selected ? styles.rewardSelected : undefined]}>
              <AppText variant="body">{reward.name}</AppText>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  reward: {
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.oliva,
  },
  rewardSelected: {
    borderColor: colors.terracota,
  },
  rewardDisabled: {
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.doradoTostado,
  },
  // `disabledTextOnCrema` está verificado sólo sobre fondo crema (5.14:1);
  // este texto va sobre `doradoTostado`, cuyo par correcto (ya documentado en
  // `textOnBackground`, 5.80:1) es `colors.oliva` — NO el mismo valor.
  disabledText: {
    color: textOnBackground.onDoradoTostado,
  },
});
