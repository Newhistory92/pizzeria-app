import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { colors, placeholderTextOnCrema, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { useSession } from '@/store/session';

/**
 * Task 5 de la rebanada 2: camino de desarrollo. Existe sólo para poder
 * probar todo lo que viene después del login sin depender de un client ID
 * de Google (todavía no hay ninguno — ver `login.tsx`). Se pega acá el JWT
 * que da `npm run dev:token -- <email>`, corrido en el backend (Task 2) —
 * ese token YA es el `accessToken` real que emite nuestro backend, por eso
 * `signIn` se llama directo con el valor pegado: el dev-token script ya hizo
 * del lado del backend el trabajo que normalmente hace `api.loginWithGoogle`.
 *
 * Doble resguardo fuera de `__DEV__`, a propósito: además de que `login.tsx`
 * no enlaza hacia acá fuera de desarrollo, esta pantalla se niega por su
 * cuenta a mostrar el formulario si alguien llega igual a la ruta (por
 * ejemplo tipeando la URL en el Expo Router de desarrollo) — este camino
 * evita el login real, así que no alcanza con esconder sólo el enlace.
 */
export default function DevLoginScreen() {
  const { signIn } = useSession();
  const [token, setToken] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Hallazgo I2 de la revisión final — mismo motivo que `login.tsx`: si se
  // llegó acá con `?addressId=` (un 401 a mitad del checkout, o el enlace de
  // `login.tsx` que ya lo reenvía), volvemos derecho al checkout.
  //
  // `returnTo`: mismo mecanismo que `login.tsx` — ver su comentario grande.
  const { addressId, returnTo } = useLocalSearchParams<{ addressId?: string; returnTo?: string }>();

  if (!__DEV__) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}>
          <AppText variant="body">Esta pantalla sólo existe en desarrollo.</AppText>
        </View>
      </SafeAreaView>
    );
  }

  const handleSignIn = async () => {
    if (!token) {
      return;
    }
    setIsSigningIn(true);
    setErrorMessage(null);
    try {
      await signIn(token);
      // Ver el comentario de `addressId` más arriba — inline, no a través de
      // una variable `string` ancha (ver el mismo comentario en `login.tsx`).
      if (addressId) {
        router.replace(`/(customer)/checkout?addressId=${addressId}`);
      } else if (returnTo) {
        router.replace(returnTo as Parameters<typeof router.replace>[0]);
      } else {
        router.replace('/(customer)/address');
      }
    } catch {
      setErrorMessage('No se pudo iniciar sesión con ese token.');
    } finally {
      setIsSigningIn(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <AppText variant="title" style={styles.title}>
          Camino de desarrollo
        </AppText>
        <AppText variant="body" style={styles.subtitle}>
          {'Pegá acá el token que te dio `npm run dev:token -- <email>` en el backend.'}
        </AppText>

        <TextInput
          testID="dev-token-input"
          value={token}
          onChangeText={setToken}
          placeholder="Token de prueba"
          placeholderTextColor={placeholderTextOnCrema}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          style={styles.input}
        />

        <AppButton
          label={isSigningIn ? 'Entrando…' : 'Entrar como cliente de prueba'}
          variant="primary"
          testID="dev-login-button"
          onPress={handleSignIn}
          disabled={!token || isSigningIn}
        />

        {errorMessage ? (
          <AppText variant="label" style={styles.error}>
            {errorMessage}
          </AppText>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.crema,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  title: {
    marginBottom: spacing.xs,
  },
  subtitle: {
    marginBottom: spacing.sm,
  },
  input: {
    minHeight: 96,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.doradoTostado,
    color: textOnBackground.onDoradoTostado,
    padding: spacing.sm,
    textAlignVertical: 'top',
  },
  error: {
    color: colors.terracota,
  },
});
