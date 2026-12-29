import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';

export interface DeliveryCodeProps {
  /** Código de 4 caracteres (Task 1/2 de esta rebanada) — vista estática: el repartidor lo carga en otra app. */
  code: string;
}

/**
 * El código que el cliente le dicta al repartidor en la puerta — Task 7,
 * §7.7 del spec. Quien decide cuándo mostrarlo es la pantalla (entre
 * `pending_acceptance` y `on_the_way`, nunca mientras se verifica el pago ni
 * en un pedido ya entregado o muerto); acá sólo se lo muestra.
 */
export function DeliveryCode({ code }: DeliveryCodeProps) {
  return (
    <View style={styles.container}>
      <AppText variant="label" style={styles.text}>
        código de entrega
      </AppText>
      {/* `testID` sólo en el código: `toHaveTextContent` lo compara contra
          el contenido entero del elemento, y el label de arriba no tiene
          que sumarse a esa comparación. */}
      <AppText variant="title" testID="order-delivery-code" style={styles.text}>
        {code}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.ambar,
    borderRadius: radii.md,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.xs,
  },
  text: {
    color: textOnBackground.onAmbar,
  },
});
