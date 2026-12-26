import { useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { pressScale, pressSpring, useReducedMotion } from '@/lib/theme/motion';
import { AppText } from './text';

export type AppButtonVariant = 'primary' | 'secondary';

export type AppButtonProps = Omit<PressableProps, 'style'> & {
  label: string;
  variant?: AppButtonVariant;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Botón base de marca. Al presionar escala 0.95–1.05 con curva resorte
 * (150–300ms); si `useReducedMotion()` está activo, no anima — queda en su
 * escala de reposo todo el tiempo.
 */
export function AppButton({
  label,
  variant = 'primary',
  style,
  onPressIn,
  onPressOut,
  testID = 'app-button',
  ...rest
}: AppButtonProps) {
  const reducedMotion = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(pressScale.rest));

  const handlePressIn = (event: GestureResponderEvent) => {
    if (!reducedMotion) {
      Animated.spring(scale, { toValue: pressScale.pressed, ...pressSpring }).start();
    }
    onPressIn?.(event);
  };

  const handlePressOut = (event: GestureResponderEvent) => {
    if (!reducedMotion) {
      Animated.spring(scale, { toValue: pressScale.rest, ...pressSpring }).start();
    }
    onPressOut?.(event);
  };

  const { backgroundColor, textColor } = variantColors[variant];

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      {...rest}
    >
      <Animated.View style={[styles.base, { backgroundColor, transform: [{ scale }] }, style]}>
        <AppText variant="label" style={{ color: textColor }}>
          {label}
        </AppText>
      </Animated.View>
    </Pressable>
  );
}

const variantColors: Record<AppButtonVariant, { backgroundColor: string; textColor: string }> = {
  primary: { backgroundColor: colors.terracota, textColor: textOnBackground.onTerracota },
  secondary: { backgroundColor: colors.crema, textColor: textOnBackground.onCrema },
};

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
});
