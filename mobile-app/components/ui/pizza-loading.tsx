import { StyleSheet } from 'react-native';
import LottieView from 'lottie-react-native';

export type PizzaLoadingProps = {
  testID?: string;
};

/**
 * Reemplaza el `ActivityIndicator` en las pantallas de carga con más
 * tráfico/espera (catálogo, checkout, pedido) por la animación de marca.
 */
export function PizzaLoading({ testID }: PizzaLoadingProps) {
  return (
    <LottieView
      testID={testID}
      source={require('@/assets/animations/pizza-loading.json')}
      autoPlay
      loop
      style={styles.animation}
    />
  );
}

const styles = StyleSheet.create({
  animation: {
    width: 120,
    height: 120,
  },
});
