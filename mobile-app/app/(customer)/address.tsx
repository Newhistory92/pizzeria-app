import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Location from 'expo-location';

import { OsmMap, type MapPoint } from '@/components/address/osm-map';
import { AppButton } from '@/components/ui/button';
import { formatPriceARS } from '@/components/ui/price';
import { AppText } from '@/components/ui/text';
import { useAddresses } from '@/hooks/use-addresses';
import { useRedirectOnSignOut } from '@/hooks/use-redirect-on-sign-out';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { colors, placeholderTextOnCrema, radii, spacing, textOnBackground } from '@/lib/theme/tokens';
import type { AddressDto, ResolveZoneResponse } from '@/types/api';

/** Centro de San Juan capital — fallback del pin mientras no hay GPS real o si se deniega el permiso. */
const SAN_JUAN_CENTER: MapPoint = { lat: -31.5375, lng: -68.5364 };

/**
 * Task 8 de la rebanada 2: pantalla de dirección. Combina tres caminos para
 * llegar al checkout:
 *
 * 1. Elegir una dirección ya guardada (`useAddresses().addresses`) — salta
 *    directo a `/checkout`, sin tocar el mapa ni el formulario, porque esa
 *    dirección ya tiene zona y envío resueltos del lado del servidor.
 * 2. Marcar el pin (arranca en `SAN_JUAN_CENTER`, se corrige con el GPS si
 *    hay permiso) y completar el formulario para guardar una nueva.
 * 3. Volver acá con `?invalidAddress=1` (Review Focus 5 del plan) porque el
 *    checkout detectó que la dirección elegida ya no sirve — se explica el
 *    motivo arriba de todo, sin bloquear los otros dos caminos.
 */
export default function AddressScreen() {
  const router = useRouter();
  const { invalidAddress } = useLocalSearchParams<{ invalidAddress?: string }>();
  const { addresses, create } = useAddresses();
  useRedirectOnSignOut();

  // Hallazgo I9 de la revisión final: `initialCenter` (el centro con el que
  // se construye el mapa) y `pin` (la posición actual, la que se guarda) son
  // dos estados DISTINTOS a propósito. `initialCenter` sólo cambia cuando el
  // GPS resuelve y el cliente todavía no movió el pin a mano — nunca por un
  // `dragend` — así que es lo único que se le pasa a `<OsmMap center={...}>`:
  // si `center` estuviera atado a `pin` (como antes), cada arrastre
  // regeneraría el HTML completo del WebView (recarga Leaflet, se pierde el
  // zoom). `pin` sigue siendo la única fuente de la coordenada que se guarda.
  const [initialCenter, setInitialCenter] = useState<MapPoint>(SAN_JUAN_CENTER);
  const [pin, setPin] = useState<MapPoint>(SAN_JUAN_CENTER);
  const [label, setLabel] = useState('');
  const [formattedAddress, setFormattedAddress] = useState('');
  const [referenceNote, setReferenceNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [locationDenied, setLocationDenied] = useState(false);

  // `true` en cuanto el cliente arrastra el pin — un GPS que resuelve TARDE
  // (después de ese arrastre) no puede pisarlo (I9: la mitad "race" del
  // hallazgo). `useRef`, no estado: no hace falta re-renderizar por esto, y
  // tiene que poder leerse de forma síncrona apenas se mueve el pin.
  const hasManualPin = useRef(false);
  const isMountedRef = useRef(true);
  useEffect(
    () => () => {
      isMountedRef.current = false;
    },
    [],
  );

  // Se pide el permiso de ubicación ya al montar — a diferencia de
  // `zone.tsx`, acá el pin necesita un punto de partida apenas se ve el
  // mapa. Si se deniega o falla, el pin se queda en `SAN_JUAN_CENTER` y se
  // ofrece un botón para volver a pedirlo (I11: antes no había forma de
  // reintentarlo sin salir de la pantalla).
  const requestLocation = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        if (isMountedRef.current) {
          setLocationDenied(true);
        }
        return;
      }
      if (isMountedRef.current) {
        setLocationDenied(false);
      }
      const position = await Location.getCurrentPositionAsync();
      if (isMountedRef.current && !hasManualPin.current) {
        const gpsPoint = { lat: position.coords.latitude, lng: position.coords.longitude };
        setInitialCenter(gpsPoint);
        setPin(gpsPoint);
      }
    } catch {
      if (isMountedRef.current) {
        setLocationDenied(true);
      }
    }
  }, []);

  useEffect(() => {
    requestLocation();
  }, [requestLocation]);

  const handlePinMove = (point: MapPoint) => {
    hasManualPin.current = true;
    setPin(point);
  };

  // Zona resuelta EN VIVO para el pin actual (I11, §7.13 del spec) — mismo
  // endpoint que ya usa `useZones().locateZone`/`checkout.tsx`, nunca una
  // zona calculada a mano acá. Es sólo informativo: guardar la dirección
  // sigue mandando lat/lng tal cual, y es el backend quien decide la zona de
  // verdad al crearla.
  const [resolvedZone, setResolvedZone] = useState<ResolveZoneResponse | null>(null);
  const [zoneLookup, setZoneLookup] = useState<'loading' | 'resolved' | 'outOfArea' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    setZoneLookup('loading');

    (async () => {
      try {
        const zone = await api.resolveZone(pin.lat, pin.lng);
        if (!cancelled) {
          setResolvedZone(zone);
          setZoneLookup('resolved');
        }
      } catch (cause) {
        if (cancelled) {
          return;
        }
        setResolvedZone(null);
        setZoneLookup(cause instanceof ApiError && cause.status === 404 ? 'outOfArea' : 'error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pin.lat, pin.lng]);

  const goToCheckout = (addressId: string) => {
    router.push(`/(customer)/checkout?addressId=${addressId}`);
  };

  const handleSelectSavedAddress = (address: AddressDto) => {
    goToCheckout(address.id);
  };

  const handleContinue = async () => {
    if (!label || !formattedAddress || isSaving) {
      return;
    }
    setIsSaving(true);
    setSaveError(null);

    const result = await create({
      label,
      lat: pin.lat,
      lng: pin.lng,
      formattedAddress,
      referenceNote: referenceNote || undefined,
    });

    setIsSaving(false);

    switch (result.status) {
      case 'created':
        goToCheckout(result.address.id);
        break;
      case 'outOfArea':
        setSaveError('Esa ubicación queda fuera de nuestra zona de reparto. Probá moviendo el pin.');
        break;
      case 'error':
        setSaveError(result.message);
        break;
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        {invalidAddress ? (
          <AppText variant="label" style={styles.warning} testID="address-invalid-warning">
            Esa dirección ya no está disponible. Elegí otra de tu lista o guardá una nueva.
          </AppText>
        ) : null}

        <AppText variant="display" style={styles.title}>
          Tu dirección
        </AppText>

        {addresses.length > 0 ? (
          <View style={styles.savedList}>
            <AppText variant="title">Direcciones guardadas</AppText>
            {addresses.map((address) => (
              <AppButton
                key={address.id}
                label={`${address.label} — ${address.formattedAddress}`}
                variant="secondary"
                testID={`saved-address-${address.id}`}
                onPress={() => handleSelectSavedAddress(address)}
              />
            ))}
          </View>
        ) : null}

        <AppText variant="title">Nueva dirección</AppText>
        <AppText variant="body">Arrastrá el pin hasta tu ubicación exacta.</AppText>
        <View style={styles.map}>
          <OsmMap center={initialCenter} onPinMove={handlePinMove} />
        </View>

        {locationDenied ? (
          <AppButton
            label="Volver a pedir mi ubicación"
            variant="secondary"
            testID="address-retry-location-button"
            onPress={requestLocation}
          />
        ) : null}

        {zoneLookup === 'resolved' && resolvedZone ? (
          <AppText variant="label" testID="address-zone-info">
            {resolvedZone.name} · Envío {formatPriceARS(resolvedZone.deliveryFeeCents)}
          </AppText>
        ) : null}
        {zoneLookup === 'outOfArea' ? (
          <AppText variant="label" style={styles.warning} testID="address-zone-out-of-area">
            Ese punto queda fuera de nuestra zona de reparto.
          </AppText>
        ) : null}

        <TextInput
          testID="address-label-input"
          value={label}
          onChangeText={setLabel}
          placeholder="Apodo (ej. Casa)"
          placeholderTextColor={placeholderTextOnCrema}
          autoCapitalize="none"
          style={styles.input}
        />
        <TextInput
          testID="address-formatted-input"
          value={formattedAddress}
          onChangeText={setFormattedAddress}
          placeholder="Dirección (ej. Av. Libertador 1234)"
          placeholderTextColor={placeholderTextOnCrema}
          autoCapitalize="none"
          style={styles.input}
        />
        <TextInput
          testID="address-reference-input"
          value={referenceNote}
          onChangeText={setReferenceNote}
          placeholder="Referencia (opcional, ej. portón verde)"
          placeholderTextColor={placeholderTextOnCrema}
          autoCapitalize="none"
          style={styles.input}
        />

        {saveError ? (
          <AppText variant="label" style={styles.warning} testID="address-save-error">
            {saveError}
          </AppText>
        ) : null}

        <AppButton
          label={isSaving ? 'Guardando…' : 'Continuar'}
          variant="primary"
          testID="address-continue-button"
          onPress={handleContinue}
          disabled={!label || !formattedAddress || isSaving}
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
  warning: {
    color: colors.terracota,
  },
  savedList: {
    gap: spacing.sm,
  },
  map: {
    height: 260,
    borderRadius: radii.md,
    overflow: 'hidden',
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
