import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { fontFamily } from '@/lib/theme/typography';

export interface DeliveryCodeProps {
  /** Código de 4 caracteres (Task 1/2 de esta rebanada) — vista estática: el repartidor lo carga en otra app. */
  code: string;
}

/**
 * El código que el cliente le dicta al repartidor en la puerta — Task 7,
 * §7.7 del spec. Quien decide cuándo mostrarlo es la pantalla (entre
 * `pending_acceptance` y `on_the_way`, nunca mientras se verifica el pago ni
 * en un pedido ya entregado o muerto); acá sólo se lo muestra.
 *
 * Important 7 de la revisión final: faltaba la leyenda de abajo (sin ella
 * nada le dice al cliente para qué sirve el código) y el código en sí iba
 * en `variant="title"` — Cormorant cursiva, el mismo tamaño que un subtítulo
 * cualquiera. El repartidor tiene que poder leerlo de la pantalla del
 * cliente en la puerta, así que ahora es el elemento más grande y prominente
 * de la tarjeta: tamaño propio (más grande que `display`), la familia
 * "price" (Manrope bold, sin cursiva — la misma que usa `Price` para los
 * montos, el otro dato numérico grande de la app) y letter-spacing para que
 * los cuatro caracteres no se amontonen.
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
      <AppText testID="order-delivery-code" style={[styles.text, styles.code]}>
        {code}
      </AppText>
      <AppText variant="label" style={styles.text}>
        decíselo al repartidor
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
  code: {
    fontFamily: fontFamily.price,
    fontSize: 40,
    lineHeight: 48,
    letterSpacing: 6,
  },
});
