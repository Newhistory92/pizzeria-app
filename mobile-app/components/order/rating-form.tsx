import { useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { colors, placeholderTextOnCrema, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { OrderDto } from '@/types/api';

export interface RatingFormProps {
  /** El pedido a calificar — `POST /orders/:id/rating` (Task 2). */
  orderId: string;
  /** La calificación ya puesta, o `null` si todavía no se calificó. */
  rating: OrderDto['rating'];
}

const STAR_VALUES = [1, 2, 3, 4, 5] as const;

/**
 * Calificación con estrellas de un pedido entregado — Task 8, §7.7 del
 * spec. La pantalla sólo decide CUÁNDO mostrar este componente (pedido
 * `delivered`); de ahí para adentro, el componente decide QUÉ mostrar:
 * mientras no hay calificación (ni la que vino en `rating` ni una recién
 * puesta) dibuja el formulario, y en cuanto hay una, sólo las estrellas de
 * sólo lectura.
 *
 * El botón se deshabilita mientras la llamada está en vuelo — pero eso solo
 * no alcanza contra un doble toque de verdad: dos toques que llegan en el
 * mismo tick de React ven el mismo render todavía, así que un guard basado
 * en el estado (`isSubmitting`) vería `false` en los dos — la condición
 * sigue pasando en el segundo toque igual que en el primero. Por eso el
 * guard real es `submittingRef` (un `ref`, que cambia en el momento, no en
 * el próximo render): se consulta y se prende de forma síncrona, antes de
 * cualquier `await`, así que el segundo toque lo ve prendido aunque todavía
 * no haya habido un re-render de por medio. `isSubmitting` (estado) sigue
 * existiendo sólo para deshabilitar el botón visualmente.
 *
 * Un 409 (alguien calificó este mismo pedido desde otro dispositivo) se
 * trata como éxito, no como error: el pedido queda calificado, que es lo
 * que el cliente quería (§7.7 del spec) — nunca le mostramos "no pudimos".
 */
export function RatingForm({ orderId, rating: initialRating }: RatingFormProps) {
  const [rating, setRating] = useState(initialRating);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const submittingRef = useRef(false);

  if (rating) {
    return (
      <View testID="order-rating-given" style={styles.container}>
        <AppText variant="label">tu calificación</AppText>
        <AppText variant="title" style={styles.starsGiven}>
          {STAR_VALUES.map((value) => (value <= rating.stars ? '★' : '☆')).join(' ')}
        </AppText>
      </View>
    );
  }

  const handleSubmit = async () => {
    if (submittingRef.current || stars === 0) {
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);
    const trimmedComment = comment.trim();
    const commentToSend = trimmedComment.length > 0 ? trimmedComment : null;
    try {
      await api.rateOrder(orderId, stars, commentToSend);
      setRating({ stars, comment: commentToSend, createdAt: new Date().toISOString() });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        // Ya está calificado (otro dispositivo se nos adelantó) — es lo que
        // el cliente quería, así que se muestra igual que un envío propio.
        // Minor de la revisión final: la calificación real guardada por ese
        // otro dispositivo puede ser distinta a la que se tocó acá (p. ej.
        // tocó 5 pero el otro aparato puso 3) — mostrar las estrellas
        // locales sería mentir, así que se refresca el pedido para traer la
        // de verdad. Si ni siquiera eso se puede (sin red justo ahora), se
        // muestra la local como último recurso: mejor eso que dejar al
        // cliente de nuevo frente al formulario, que volvería a chocar con
        // el mismo 409.
        try {
          const freshOrder = await api.order(orderId);
          setRating(
            freshOrder.rating ?? { stars, comment: commentToSend, createdAt: new Date().toISOString() },
          );
        } catch {
          setRating({ stars, comment: commentToSend, createdAt: new Date().toISOString() });
        }
        return;
      }
      // Error real (de red o del servidor): se deja reintentar. Important 6
      // de la revisión final: antes el botón volvía a su estado inicial sin
      // decir nada — el cliente podía creer que ya se había mandado y se iba
      // sin saber que su calificación no se guardó.
      submittingRef.current = false;
      setIsSubmitting(false);
      setErrorMessage('no pudimos guardar tu calificación. probá de nuevo.');
    }
  };

  return (
    <View testID="order-rating-form" style={styles.container}>
      <AppText variant="label">calificá tu pedido</AppText>
      <View style={styles.starsRow}>
        {STAR_VALUES.map((value) => (
          <Pressable
            key={value}
            testID={`order-rating-star-${value}`}
            accessibilityRole="button"
            accessibilityLabel={`${value} estrella${value === 1 ? '' : 's'}`}
            onPress={() => setStars(value)}
          >
            <AppText variant="title" style={value <= stars ? styles.starFilled : styles.starEmpty}>
              {value <= stars ? '★' : '☆'}
            </AppText>
          </Pressable>
        ))}
      </View>
      <TextInput
        testID="order-rating-comment"
        value={comment}
        onChangeText={setComment}
        placeholder="contanos cómo te fue (opcional)"
        placeholderTextColor={placeholderTextOnCrema}
        multiline
        style={styles.input}
      />
      <AppButton
        label={isSubmitting ? 'enviando…' : 'enviar calificación'}
        testID="order-rating-submit"
        disabled={isSubmitting || stars === 0}
        onPress={handleSubmit}
      />
      {errorMessage ? (
        <AppText variant="label" testID="order-rating-error" style={styles.errorText}>
          {errorMessage}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  starsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  starFilled: {
    color: colors.terracota,
  },
  starEmpty: {
    color: colors.doradoTostado,
  },
  starsGiven: {
    color: colors.terracota,
  },
  errorText: {
    color: colors.terracota,
  },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.doradoTostado,
    color: textOnBackground.onDoradoTostado,
    padding: spacing.sm,
  },
});
