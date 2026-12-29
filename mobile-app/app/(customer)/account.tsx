import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { useLoyalty } from '@/hooks/use-loyalty';
import { useRedirectOnSignOut } from '@/hooks/use-redirect-on-sign-out';
import { useZones } from '@/hooks/use-zones';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import { useSession, type SessionUser } from '@/store/session';

/**
 * "Mi cuenta" — único punto de entrada a zona de entrega, historial de
 * pedidos y puntos de fidelidad, en vez de accesos sueltos por el inicio
 * (ver el comentario grande de `index.tsx`). Se llega acá tocando el avatar
 * de la esquina del inicio, sin importar si hay sesión o no: un cliente sin
 * loguear ve una invitación a iniciar sesión en vez de que el avatar lo
 * mande directo al login — esta pantalla es la que decide qué mostrar según
 * `useSession().user`.
 */
export default function AccountScreen() {
  const { user, isHydrated } = useSession();
  const router = useRouter();

  if (!isHydrated) {
    return <SafeAreaView style={styles.safeArea} testID="account-loading" />;
  }

  if (!user) {
    return (
      <GuestAccount
        onLogin={() => router.push('/(customer)/login?returnTo=/(customer)/account')}
      />
    );
  }

  return <LoggedInAccount user={user} />;
}

function GuestAccount({ onLogin }: { onLogin: () => void }) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Mi cuenta
        </AppText>
        <AppText variant="body">
          Iniciá sesión para ver tu zona, tus pedidos y tus puntos.
        </AppText>
        <AppButton
          label="Iniciar sesión"
          variant="primary"
          testID="account-login-button"
          onPress={onLogin}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function LoggedInAccount({ user }: { user: SessionUser }) {
  const router = useRouter();
  const { signOut } = useSession();
  const { cart } = useCart();
  const { zones } = useZones();
  const { balance } = useLoyalty();

  // Mismo criterio que las otras pantallas que requieren sesión: si se cae
  // a mitad de camino (token vencido/revocado mientras el cliente mira esta
  // pantalla), redirige al login en vez de dejar "Mis pedidos"/puntos rotos.
  useRedirectOnSignOut();

  const selectedZone = useMemo(
    () => zones.find((zone) => zone.id === cart.zoneId) ?? null,
    [zones, cart.zoneId],
  );

  const handleSignOut = () => {
    signOut();
    router.replace('/(customer)/index');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Mi cuenta
        </AppText>
        <AppText variant="title">{user.name ?? user.email}</AppText>

        <View style={styles.section}>
          <AppText variant="label" style={styles.sectionLabel}>
            Zona de entrega
          </AppText>
          <AppText variant="body">
            {selectedZone ? selectedZone.name : 'Todavía no elegiste una zona.'}
          </AppText>
          <AppButton
            label={selectedZone ? 'Cambiar zona' : 'Elegir zona'}
            variant="secondary"
            testID="account-change-zone-button"
            onPress={() => router.push('/(customer)/zone')}
          />
        </View>

        <View style={styles.section}>
          <AppText variant="label" style={styles.sectionLabel}>
            Puntos de fidelidad
          </AppText>
          <AppText variant="body">
            {balance ? `${balance.stamps} sellos acumulados` : 'Cargando…'}
          </AppText>
        </View>

        <AppButton
          label="Mis pedidos"
          variant="secondary"
          testID="account-my-orders-button"
          onPress={() => router.push('/(customer)/orders')}
        />

        <AppButton
          label="Cerrar sesión"
          variant="secondary"
          testID="account-sign-out-button"
          onPress={handleSignOut}
        />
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
    padding: spacing.lg,
    gap: spacing.md,
  },
  title: {
    marginBottom: spacing.xs,
  },
  section: {
    gap: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.doradoTostado,
    padding: spacing.md,
  },
  sectionLabel: {
    color: textOnBackground.onDoradoTostado,
  },
});
