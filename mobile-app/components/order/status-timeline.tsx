import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing } from '@/lib/theme/tokens';
import type { TrackingStep } from '@/lib/orders/timeline';

export interface StatusTimelineProps {
  /** Los tres pasos ya resueltos por `trackingSteps` (Task 4) — acá sólo se dibujan. */
  steps: TrackingStep[];
}

/**
 * Los tres pasos del seguimiento (confirmado, en camino, entregado) — Task 7,
 * §7.7 del spec. `step.done`/`step.at` ya vienen resueltos por
 * `trackingSteps`; este componente no decide nada, sólo pinta cada paso con
 * su punto (prendido en terracota, apagado en dorado tostado) y su hora
 * cuando la tiene.
 */
export function StatusTimeline({ steps }: StatusTimelineProps) {
  return (
    <View style={styles.container} testID="order-timeline">
      {steps.map((step) => (
        <View key={step.key} style={styles.step}>
          <View style={[styles.dot, step.done ? styles.dotDone : styles.dotPending]} />
          <AppText variant="body" style={styles.label}>
            {step.label}
          </AppText>
          {/* `testID` en la hora (no en toda la fila): así
              `toHaveTextContent` puede pedir sólo la hora sin que el label
              del paso se le sume al contenido — y el elemento sigue
              presente (vacío) aun sin hora, para que un paso que todavía no
              se cumplió se pueda encontrar igual por este mismo `testID`. */}
          <AppText variant="label" testID={`order-step-${step.key}`} style={styles.time}>
            {step.at ?? ''}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dot: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: radii.full,
  },
  dotDone: {
    backgroundColor: colors.terracota,
  },
  dotPending: {
    backgroundColor: colors.doradoTostado,
  },
  label: {
    flex: 1,
  },
  time: {
    color: colors.oliva,
  },
});
