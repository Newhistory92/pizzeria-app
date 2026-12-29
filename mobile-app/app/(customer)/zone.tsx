import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { useZones } from '@/hooks/use-zones';
import { colors, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { PublicZoneDto } from '@/types/api';

/**
 * Task 11: primera pantalla real de la app — elegir la zona de entrega.
 * Sin Google: la ubicación usa el GPS nativo vía `expo-location`
 * (`useZones().locateZone`), que sólo pide permiso cuando se toca "usar mi
 * ubicación" — nunca al montar esta pantalla.
 *
 * `returnTo` (opcional): a dónde seguir después de confirmar la zona, cuando
 * se llegó acá desde el carrusel de promos del inicio sin tener zona elegida
 * todavía (`PromoBannerCarousel.goToPromo`) — un `Href` interno armado por
 * esta misma app, nunca una URL externa. Sin `returnTo` (el caso de siempre:
 * "Cambiar zona" desde el inicio), `handleConfirm` sigue haciendo
 * `router.back()` como antes.
 */
export default function ZoneScreen() {
  const router = useRouter();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const { cart, isHydrated, setZoneId } = useCart();
  const { zones, isLoading, error, reload, isLocating, locateZone } = useZones();
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(cart.zoneId);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);

  // `useCart()` hidrata el carrito persistido de forma asíncrona (arranca en
  // `emptyCart()` con `zoneId: null` e `isHydrated: false`) — el valor que
  // tomó el `useState` de arriba en el primer render puede haber quedado
  // "viejo". En cuanto termina de hidratar, sincronizamos una única vez con
  // lo que haya en el carrito, sin pisar una selección que el usuario ya
  // haya hecho a mano en esta misma pantalla.
  const hasSyncedFromCart = useRef(false);
  useEffect(() => {
    if (isHydrated && !hasSyncedFromCart.current) {
      hasSyncedFromCart.current = true;
      setSelectedZoneId(cart.zoneId);
    }
  }, [isHydrated, cart.zoneId]);

  /**
   * Cualquier selección hecha por el usuario (a mano o por ubicación) —
   * pase antes o después de que termine la hidratación — "consume" la
   * sincronización pendiente de arriba, así el efecto nunca la pisa con
   * el `zoneId` que venía del storage. Sin esto hay una ventana real: si
   * el usuario toca una zona mientras `isHydrated` todavía es `false`, el
   * efecto corre poco después y reemplaza su elección.
   */
  const selectZone = (zoneId: string) => {
    hasSyncedFromCart.current = true;
    setSelectedZoneId(zoneId);
  };

  const handleUseLocation = async () => {
    setLocationMessage(null);
    const result = await locateZone();

    switch (result.status) {
      case 'resolved':
        selectZone(result.zone.zoneId);
        break;
      case 'denied':
        setLocationMessage('No se pudo acceder a tu ubicación. Elegí tu zona de la lista.');
        break;
      case 'outOfCoverage':
        setLocationMessage('Tu ubicación está fuera del área de reparto. Elegí tu zona de la lista.');
        break;
      case 'error':
        setLocationMessage('No se pudo obtener tu ubicación. Elegí tu zona de la lista.');
        break;
    }
  };

  const handleConfirm = () => {
    if (!selectedZoneId) {
      return;
    }
    setZoneId(selectedZoneId);
    if (returnTo) {
      router.replace(returnTo as Parameters<typeof router.replace>[0]);
    } else {
      router.back();
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Elegí tu zona
        </AppText>
        <AppText variant="body" style={styles.subtitle}>
          Así calculamos el costo y el tiempo de envío.
        </AppText>

        <AppButton
          label={isLocating ? 'Buscando tu ubicación…' : 'Usar mi ubicación'}
          variant="secondary"
          testID="zone-use-location-button"
          onPress={handleUseLocation}
          disabled={isLocating}
        />

        {locationMessage ? (
          <AppText variant="label" style={styles.locationMessage}>
            {locationMessage}
          </AppText>
        ) : null}

        {isLoading ? (
          <View style={styles.statusBox}>
            <ActivityIndicator color={colors.terracota} />
            <AppText variant="body" style={styles.statusText}>
              Cargando zonas de entrega…
            </AppText>
          </View>
        ) : null}

        {error ? (
          <View style={styles.statusBox}>
            <AppText variant="body" style={styles.statusText}>
              {error}
            </AppText>
            <AppButton label="Reintentar" variant="secondary" testID="zone-retry-button" onPress={reload} />
          </View>
        ) : null}

        {!isLoading && !error ? (
          <View style={styles.zoneList}>
            {zones.map((zone) => (
              <ZoneRow
                key={zone.id}
                zone={zone}
                selected={zone.id === selectedZoneId}
                onPress={() => selectZone(zone.id)}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <AppButton
          label="Confirmar zona"
          variant="primary"
          testID="zone-confirm-button"
          onPress={handleConfirm}
          disabled={!selectedZoneId}
        />
      </View>
    </SafeAreaView>
  );
}

function ZoneRow({
  zone,
  selected,
  onPress,
}: {
  zone: PublicZoneDto;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={`zone-option-${zone.id}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.zoneRow, selected ? styles.zoneRowSelected : null]}
    >
      <View style={styles.zoneRowText}>
        {/* `title` por defecto pinta terracota (pensado para fondo crema/oliva);
            acá el fondo es dorado tostado, así que forzamos oliva — la única
            combinación verificada en `tokens.ts` para ese fondo. */}
        <AppText variant="title" style={styles.zoneRowTitle}>
          {zone.name}
        </AppText>
        <AppText variant="label">
          {zone.etaMinMinutes}–{zone.etaMaxMinutes} min
        </AppText>
      </View>
      <Price cents={zone.deliveryFeeCents} />
    </Pressable>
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
  subtitle: {
    marginBottom: spacing.sm,
  },
  locationMessage: {
    color: colors.terracota,
  },
  statusBox: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
  statusText: {
    textAlign: 'center',
  },
  zoneList: {
    gap: spacing.sm,
  },
  zoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: colors.doradoTostado,
    backgroundColor: colors.doradoTostado,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  zoneRowSelected: {
    borderColor: colors.terracota,
  },
  zoneRowTitle: {
    color: textOnBackground.onDoradoTostado,
  },
  zoneRowText: {
    gap: spacing.xs,
  },
  footer: {
    padding: spacing.lg,
  },
});
