import { useEffect, useMemo, useRef, useState } from 'react';
import type { LayoutChangeEvent, ScrollViewInstance } from 'react-native';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { colors, radii, spacing } from '@/lib/theme/tokens';
import type { ActivePromotionDto } from '@/types/api';

/** Cada cuánto avanza sola la promoción visible, en ms. */
const AUTO_ADVANCE_MS = 4000;

export type PromoBannerCarouselProps = {
  promotions: ActivePromotionDto[];
};

/**
 * Banners de promoción en la pantalla de elegir zona — estilo
 * McDonald's/PedidosYa: imagen a todo el ancho, deslizable, que al tocarla
 * lleva al catálogo para que el cliente arranque un pedido. Las promociones
 * de este sistema son descuentos automáticos por día/horario (nunca un
 * cupón con una pantalla de detalle propia) — "ir a la promoción" es, en
 * los hechos, ir a pedir: el descuento se aplica solo al llegar al carrito.
 *
 * Sólo se muestran las promociones que tienen foto cargada desde el admin
 * (`imageUrl`/`imageThumbUrl`, Task 9 del plan de marketing) — una
 * promoción sin foto sigue apareciendo como aviso de texto en el inicio
 * (`usePromotions` + `HomeScreen`), pero no tiene nada que mostrar acá. Sin
 * ninguna promoción con foto, este componente no dibuja nada.
 *
 * El ancho de cada página sale de medir el propio contenedor (`onLayout`),
 * no de `useWindowDimensions`: este carrusel vive adentro del `padding` de
 * la pantalla (ver `zone.tsx`), así que el ancho de la ventana completa
 * desbordaría ese margen.
 */
export function PromoBannerCarousel({ promotions }: PromoBannerCarouselProps) {
  const router = useRouter();
  const banners = useMemo(
    () => promotions.filter((promo) => promo.imageUrl || promo.imageThumbUrl),
    [promotions],
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);

  // El avance solo nunca depende de conocer el ancho real del contenedor
  // (`containerWidth` puede seguir en 0, p. ej. en los tests, donde
  // `onLayout` nunca corre): el índice activo —y los indicadores— tienen que
  // avanzar solos igual. `scrollTo` (el desplazamiento visual real) es lo
  // único condicionado a tener un ancho medido.
  useEffect(() => {
    if (banners.length < 2) {
      return;
    }
    const interval = setInterval(() => {
      setActiveIndex((current) => {
        const next = (current + 1) % banners.length;
        if (containerWidth > 0) {
          scrollRef.current?.scrollTo({ x: next * containerWidth, animated: true });
        }
        return next;
      });
    }, AUTO_ADVANCE_MS);
    return () => clearInterval(interval);
  }, [banners.length, containerWidth]);

  if (banners.length === 0) {
    return null;
  }

  const handleLayout = (event: LayoutChangeEvent) => {
    setContainerWidth(event.nativeEvent.layout.width);
  };

  const goToMenu = () => router.push('/(customer)/catalog');

  return (
    <View testID="promo-banners" onLayout={handleLayout}>
      <ScrollView ref={scrollRef} horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
        {banners.map((promo) => (
          <Pressable
            key={promo.id}
            testID={`promo-banner-${promo.id}`}
            accessibilityRole="button"
            accessibilityLabel={promo.name}
            onPress={goToMenu}
            style={[styles.frame, containerWidth ? { width: containerWidth } : null]}
          >
            <Image
              testID={`promo-banner-${promo.id}-image`}
              source={{ uri: promo.imageUrl ?? promo.imageThumbUrl ?? undefined }}
              style={styles.image}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
          </Pressable>
        ))}
      </ScrollView>

      {banners.length > 1 ? (
        <View testID="promo-banners-dots" style={styles.dots}>
          {banners.map((promo, index) => (
            <View
              key={promo.id}
              testID={`promo-banners-dot-${index}`}
              accessibilityState={{ selected: index === activeIndex }}
              style={[styles.dot, index === activeIndex ? styles.dotActive : null]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    aspectRatio: 16 / 9,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.doradoTostado,
  },
  dotActive: {
    backgroundColor: colors.terracota,
  },
});
