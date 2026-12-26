/**
 * Movimiento de marca: curvas resorte, 150–300ms, escala 0.95–1.05 al
 * presionar, salidas al 60–70% de las entradas. Todo lo que anima acá debe
 * consultar `useReducedMotion()` y, si está activado, no animar.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Config de `Animated.spring` para la entrada del feedback de presión (botones,
 * cards) — damping/mass/stiffness elegidos para asentar en ~`durations.enter`
 * ms (ver abajo). `Animated.spring` no tiene un parámetro de duración exacta,
 * así que la salida (que sí necesita ser más corta de forma garantizada, no
 * aproximada) se anima con `Animated.timing` usando `durations.exit` — ver
 * `components/ui/button.tsx`.
 */
export const pressSpring = {
  damping: 15,
  mass: 0.5,
  stiffness: 260,
  useNativeDriver: true,
} as const;

/** Escala objetivo al presionar (dentro de 0.95–1.05) y al soltar. */
export const pressScale = {
  pressed: 0.95,
  rest: 1,
} as const;

/**
 * Duraciones de entrada/salida en ms, dentro de 150–300ms. La salida es 68%
 * de la entrada (dentro del 60–70% pedido). `enter` es la duración a la que
 * `pressSpring` asienta aproximadamente; `exit` se usa como duración exacta
 * de `Animated.timing` al soltar, así el ratio es real y no solo documentado.
 */
export const durations = {
  enter: 250,
  exit: 170,
} as const;

export const springs = {
  press: pressSpring,
  scale: pressScale,
  duration: durations,
} as const;

/**
 * Refleja la preferencia de accesibilidad "Reduce Motion" del sistema.
 * Arranca en `false` y se actualiza en cuanto se conoce el valor real (y ante
 * cambios en vivo), para no bloquear el primer render.
 */
export function useReducedMotion(): boolean {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    let mounted = true;

    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) {
        setReducedMotion(enabled);
      }
    });

    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled: boolean) => {
      setReducedMotion(enabled);
    });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return reducedMotion;
}
