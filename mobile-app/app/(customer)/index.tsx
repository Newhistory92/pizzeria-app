import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { CartBar } from '@/components/cart/cart-bar';
import { ActiveOrderBanner } from '@/components/order/active-order-banner';
import { PromoBannerCarousel } from '@/components/promotions/promo-banner-carousel';
import { AppButton } from '@/components/ui/button';
import { BrandLogo } from '@/components/ui/brand-logo';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { useActiveOrder } from '@/hooks/use-active-order';
import { usePromotions } from '@/hooks/use-promotions';
import { useStoreStatus } from '@/hooks/use-store-status';
import { useZones } from '@/hooks/use-zones';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { PublicZoneDto, StoreStatusResponse } from '@/types/api';

/**
 * Task 12: pantalla de inicio — reemplaza al andamiaje de Expo de Task 5
 * (`app/index.tsx`, borrado: dos rutas índice conviviendo chocan en
 * expo-router).
 *
 * `open` (horario) y `acceptingOrders` (el dueño pausó pedidos a mano) son
 * dos estados independientes de `StoreStatusResponse` (Task 7) — se pueden
 * dar a la vez (abierto por horario pero pausado) — así que se muestran como
 * dos avisos separados, nunca combinados en un solo mensaje.
 *
 * El acceso al catálogo (Task 13) queda siempre habilitado, incluso con el
 * local cerrado o pausado: el dueño decide si acepta el pedido recién al
 * finalizar la compra, no acá.
 *
 * Task 9 de la rebanada 3 (seguimiento): la franja del pedido en curso
 * (`ActiveOrderBanner`) es una pieza aparte, independiente de todo lo de
 * arriba — mismo espíritu de "separar en vez de combinar en un solo
 * mensaje". Va primera, arriba de todo, y sólo se muestra si
 * `useActiveOrder` encontró un pedido en curso.
 *
 * El avatar de la esquina (`home-account-button`) es el único acceso a
 * "Mi cuenta" (`account.tsx`): zona, pedidos y puntos de fidelidad quedaron
 * unificados ahí — "Mis pedidos" ya no tiene su propio botón acá. El
 * carrusel de banners (`PromoBannerCarousel`, antes en `zone.tsx`) se movió
 * a esta pantalla, entre "Ver el menú" y el carrito: es donde el cliente ya
 * está mirando para pedir, no en la pantalla intermedia de elegir zona. El
 * aviso de texto plano de promociones (antes acá, en ámbar) se sacó del
 * todo — quedaba redundante con el carrusel de fotos, que ya cubre lo
 * mismo con más detalle.
 */
export default function HomeScreen() {
  const router = useRouter();
  const { cart } = useCart();
  const { status } = useStoreStatus();
  const { promotions } = usePromotions();
  const { zones } = useZones();
  const { order: activeOrder } = useActiveOrder();

  const selectedZone = useMemo(
    () => zones.find((zone) => zone.id === cart.zoneId) ?? null,
    [zones, cart.zoneId],
  );

  // Alcanza con chequear si existe una promo de envío gratis vigente — no
  // hace falta `estimateOrder` (Task 9) acá, esa es la lógica completa del
  // carrito.
  const hasFreeDeliveryPromo = promotions.some((promo) => promo.discountType === 'free_delivery');

  const goToMenu = () => router.push('/(customer)/catalog');
  const goToZone = () => router.push('/(customer)/zone');
  const goToAccount = () => router.push('/(customer)/account');

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable
          testID="home-account-button"
          accessibilityRole="button"
          accessibilityLabel="Mi cuenta"
          onPress={goToAccount}
          style={styles.avatar}
        >
          <AppText variant="label" style={styles.avatarGlyph}>
            👤
          </AppText>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {activeOrder ? <ActiveOrderBanner order={activeOrder} /> : null}

        <BrandLogo size="large" testID="home-brand-logo" />

        {status ? <StoreStatusBanner status={status} /> : null}

        <ZoneSection zone={selectedZone} hasFreeDeliveryPromo={hasFreeDeliveryPromo} onPressZone={goToZone} />

        <AppButton label="Ver el menú" variant="primary" testID="home-menu-button" onPress={goToMenu} />

        <PromoBannerCarousel promotions={promotions} />
      </ScrollView>
      <View style={styles.footer}>
        <CartBar />
      </View>
    </SafeAreaView>
  );
}

function StoreStatusBanner({ status }: { status: StoreStatusResponse }) {
  return (
    <View style={styles.statusBox} testID="home-store-status">
      {status.open ? (
        <AppText variant="body" testID="home-store-status-schedule">
          Abierto hasta las {status.closesAt}
        </AppText>
      ) : (
        <AppText variant="body" testID="home-store-status-schedule">
          {status.opensAt ? `Cerrado. Abre a las ${status.opensAt}` : 'Cerrado por ahora.'}
        </AppText>
      )}
      {!status.acceptingOrders ? (
        <AppText variant="label" style={styles.pausedText} testID="home-store-status-paused">
          Por ahora no estamos tomando pedidos nuevos.
        </AppText>
      ) : null}
    </View>
  );
}

function ZoneSection({
  zone,
  hasFreeDeliveryPromo,
  onPressZone,
}: {
  zone: PublicZoneDto | null;
  hasFreeDeliveryPromo: boolean;
  onPressZone: () => void;
}) {
  if (!zone) {
    return (
      <View style={styles.zoneCard} testID="home-zone-card">
        <AppText variant="body" testID="home-zone-invite">
          Elegí tu zona de entrega para ver el costo y el tiempo de envío.
        </AppText>
        <AppButton
          label="Elegir zona"
          variant="secondary"
          testID="home-choose-zone-button"
          onPress={onPressZone}
        />
      </View>
    );
  }

  return (
    <View style={styles.zoneCard} testID="home-zone-card">
      <AppText variant="title" style={styles.zoneTitle}>
        {zone.name}
      </AppText>
      <AppText variant="label">
        {zone.etaMinMinutes}–{zone.etaMaxMinutes} min
      </AppText>
      {hasFreeDeliveryPromo ? (
        <AppText variant="body" testID="home-zone-fee" style={styles.zoneTitle}>
          Envío gratis
        </AppText>
      ) : (
        <Price cents={zone.deliveryFeeCents} testID="home-zone-fee" />
      )}
      <AppButton
        label="Cambiar zona"
        variant="secondary"
        testID="home-change-zone-button"
        onPress={onPressZone}
      />
    </View>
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
  header: {
    alignItems: 'flex-end',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: colors.doradoTostado,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarGlyph: {
    color: textOnBackground.onDoradoTostado,
    fontSize: 18,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  statusBox: {
    gap: spacing.xs,
  },
  pausedText: {
    color: colors.terracota,
  },
  zoneCard: {
    gap: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.doradoTostado,
    padding: spacing.md,
  },
  zoneTitle: {
    color: textOnBackground.onDoradoTostado,
  },
});
