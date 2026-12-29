import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as Google from 'expo-auth-session/providers/google';

import { AppButton } from '@/components/ui/button';
import { BrandLogo } from '@/components/ui/brand-logo';
import { AppText } from '@/components/ui/text';
import { api } from '@/lib/api/endpoints';
import { colors, disabledTextOnCrema, spacing } from '@/lib/theme/tokens';
import { useSession } from '@/store/session';

/**
 * Task 5 de la rebanada 2 (identidad y checkout): primera vez que se le pide
 * login al cliente — recién acá, y no antes (no al navegar el catálogo),
 * porque hasta este punto no hace falta saber quién es para mirar el menú.
 *
 * Todavía no existe ningún client ID de Google para la app móvil — ninguna
 * de las 3 credenciales pendientes existe hoy, en ningún entorno. Por eso
 * `clientId` se arma con `?? ''` y nunca con `undefined`: `expo-auth-session`
 * sólo lanza su invariante interno (`Client Id property ... must be defined`)
 * cuando el valor es literalmente `undefined`, así que pasar `''` deja que
 * el hook monte sin romper, con el pedido de auth simplemente nunca listo
 * para ejecutarse (ver `isGoogleConfigured` más abajo).
 */
const GOOGLE_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID;

export default function LoginScreen() {
  const { signIn } = useSession();
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Hallazgo I2 de la revisión final: si se llegó acá porque un 401 a mitad
  // del checkout redirigió con `?addressId=` (ver `useRedirectOnSignOut`),
  // volvemos derecho a esa dirección después de loguearse de nuevo, en vez
  // de mandar siempre a la pantalla de dirección — el cliente no tiene que
  // volver a elegir el pin ni completar el formulario de nuevo.
  //
  // `returnTo` es el mismo mecanismo para cualquier otro origen (hoy sólo
  // `account.tsx`, al tocar "Iniciar sesión" sin tener sesión): un `Href`
  // interno armado por esta misma app, nunca una URL externa. Tiene menos
  // prioridad que `addressId` — un login a mitad de checkout siempre vuelve
  // al checkout, nunca a otro lado.
  const { addressId, returnTo } = useLocalSearchParams<{ addressId?: string; returnTo?: string }>();

  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    clientId: GOOGLE_CLIENT_ID ?? '',
  });

  // Flujo real (recién va a poder ejercitarse cuando exista un client ID):
  // el hook de Google resuelve con un `id_token` → se lo mandamos a nuestro
  // backend (`api.loginWithGoogle`), que devuelve el `accessToken` propio de
  // la app → `signIn` lo persiste → navegamos a la dirección (o de vuelta al
  // checkout, si veníamos de ahí).
  useEffect(() => {
    if (response?.type !== 'success') {
      return;
    }
    const idToken = response.params.id_token;
    if (!idToken) {
      return;
    }

    let cancelled = false;
    (async () => {
      setIsSigningIn(true);
      setErrorMessage(null);
      try {
        const authResponse = await api.loginWithGoogle(idToken);
        await signIn(authResponse.accessToken);
        if (!cancelled) {
          // Ver el comentario de `addressId` más arriba. La rama se escribe
          // inline (no a través de una variable intermedia `string`) para
          // que `expo-router` pueda seguir verificando cada literal contra
          // sus rutas tipadas — una variable `string` ancha rompería esa
          // inferencia.
          if (addressId) {
            router.replace(`/(customer)/checkout?addressId=${addressId}`);
          } else if (returnTo) {
            router.replace(returnTo as Parameters<typeof router.replace>[0]);
          } else {
            router.replace('/(customer)/address');
          }
        }
      } catch {
        if (!cancelled) {
          setErrorMessage('No pudimos iniciar sesión con Google. Probá de nuevo.');
        }
      } finally {
        if (!cancelled) {
          setIsSigningIn(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [response, signIn, addressId, returnTo]);

  const isGoogleConfigured = Boolean(GOOGLE_CLIENT_ID);

  // Guardia explícita en el propio handler (no sólo en `disabled` del botón):
  // así tocar el botón nunca rompe nada, pase lo que pase con el `disabled`
  // nativo de `Pressable`.
  const handleGooglePress = () => {
    if (!isGoogleConfigured || !request || isSigningIn) {
      return;
    }
    promptAsync();
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <BrandLogo size="small" testID="login-brand-logo" />

        <AppText variant="display" style={styles.title}>
          Iniciá sesión
        </AppText>
        <AppText variant="body" style={styles.subtitle}>
          Te lo pedimos recién acá, y no antes, para mandarte el pedido y avisarte cómo va.
        </AppText>

        <AppButton
          label={isSigningIn ? 'Iniciando sesión…' : 'Continuar con Google'}
          variant="primary"
          testID="login-google-button"
          onPress={handleGooglePress}
          disabled={!isGoogleConfigured || !request || isSigningIn}
        />

        {!isGoogleConfigured ? (
          <AppText variant="label" style={styles.disabledReason}>
            El inicio de sesión con Google todavía no está disponible en esta versión de la app.
          </AppText>
        ) : null}

        {errorMessage ? (
          <AppText variant="label" style={styles.error}>
            {errorMessage}
          </AppText>
        ) : null}

        {__DEV__ ? (
          <AppButton
            label="Usar el camino de desarrollo"
            variant="secondary"
            testID="login-dev-path-button"
            onPress={() =>
              router.push(
                addressId
                  ? `/(customer)/dev-login?addressId=${addressId}`
                  : returnTo
                    ? `/(customer)/dev-login?returnTo=${encodeURIComponent(returnTo)}`
                    : '/(customer)/dev-login',
              )
            }
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.crema,
  },
  content: {
    flexGrow: 1,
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
  disabledReason: {
    color: disabledTextOnCrema,
  },
  error: {
    color: colors.terracota,
  },
});
