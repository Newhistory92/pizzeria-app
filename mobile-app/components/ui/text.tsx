import { Text, type TextProps, type TextStyle } from 'react-native';

import { colors, textOnBackground } from '@/lib/theme/tokens';
import { fontFamily } from '@/lib/theme/typography';

export type AppTextVariant = 'display' | 'title' | 'body' | 'label';

export type AppTextProps = TextProps & {
  variant?: AppTextVariant;
};

/**
 * Texto de marca. `display`/`title` usan Cormorant Garamond cursiva;
 * `body`/`label` usan Manrope — Cormorant nunca va en texto chico ni labels.
 */
export function AppText({ variant = 'body', style, ...rest }: AppTextProps) {
  return <Text style={[variantStyles[variant], style]} {...rest} />;
}

const variantStyles: Record<AppTextVariant, TextStyle> = {
  display: {
    fontFamily: fontFamily.display,
    fontSize: 34,
    lineHeight: 40,
    color: textOnBackground.onCrema,
  },
  title: {
    fontFamily: fontFamily.title,
    fontSize: 24,
    lineHeight: 30,
    color: textOnBackground.onCrema,
  },
  body: {
    fontFamily: fontFamily.body,
    fontSize: 16,
    lineHeight: 22,
    color: colors.oliva,
  },
  label: {
    fontFamily: fontFamily.label,
    fontSize: 13,
    lineHeight: 16,
    color: colors.oliva,
  },
};
