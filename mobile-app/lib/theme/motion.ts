/**
 * Movimiento de marca: curvas resorte, 150–300ms, escala 0.95–1.05 al
 * presionar, salidas al 60–70% de las entradas. Todo lo que anima acá debe
 * consultar `useReducedMotion()` y, si está activado, no animar.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Config de `Animated.spring` para el feedback de presión (botones, cards). */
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

/** Duraciones de entrada/salida en ms. La salida es ~68% de la entrada (60–70%). */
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
