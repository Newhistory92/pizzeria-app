import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price } from '@/components/ui/price';
import { api } from '@/lib/api/endpoints';
import { describeLine } from '@/lib/cart/describe';
import { estimateLineTotalCents } from '@/lib/pricing/item';
import { estimateOrder } from '@/lib/pricing/order';
import { colors, radii, spacing } from '@/lib/theme/tokens';
import { useCart } from '@/store/cart';
import type { CartItem, RemovedEntry } from '@/store/cart';
import type {
  ActivePromotionDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicComboDto,
  PublicZoneDto,
} from '@/types/api';

/**
 * Task 15 del plan de `mobile-app-vitrina`: pantalla de carrito.
 *
 * Al entrar, reconcilia el carrito contra el catálogo vigente (Task 10,
 * Review Focus 4): pide el catálogo público y el detalle completo
 * (`ProductCustomizationDto`) de cada producto distinto referenciado por el
 * carrito, y llama a `reconcile`. Lo que `reconcile` saca (por id de
 * producto/tamaño/masa/extra/combo que ya no existe) se avisa con un
 * mensaje genérico por motivo — el carrito nunca guarda nombres, sólo ids, así
 * que no hay nombre legible que mostrar (ver `store/cart.ts`).
 *
 * El desglose de precio (subtotal/envío/descuento/total) sale siempre de
 * `estimateOrder` (Task 9) — nunca se calcula nada de precio a mano acá. El
 * total queda rotulado como "estimado": la app nunca promete el precio final
 * exacto (puede variar contra lo que calcule el backend al confirmar).
 */
export default function CartScreen() {
  const router = useRouter();
  const { cart, isHydrated, removeItem, setItemQuantity, addCombo, removeCombo, reconcile } = useCart();

  const [catalog, setCatalog] = useState<PublicCatalogDto | null>(null);
  const [customizations, setCustomizations] = useState<ProductCustomizationDto[] | null>(null);
  const [promotions, setPromotions] = useState<ActivePromotionDto[]>([]);
  const [zones, setZones] = useState<PublicZoneDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [removedNotices, setRemovedNotices] = useState<string[]>([]);
  // `false` entre que termina la carga y termina `reconcile` (el efecto de
  // abajo) — evita calcular precios contra un carrito que todavía puede
  // tener una línea inválida (Review Focus 4): sin esta bandera,
  // `estimateOrder`/`estimateLineTotalCents` podrían tirar al toparse, por
  // un instante, con un `productId` que ya no está en `customizations`.
  const [isReconciled, setIsReconciled] = useState(false);

  // Reconciliar es un efecto de "entrar a la pantalla", una sola vez por
  // carga de datos — no en cada cambio del carrito (cambiar una cantidad no
  // tiene que volver a pedir nada ni volver a reconciliar).
  const hasReconciledRef = useRef(false);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    setIsReconciled(false);
    hasReconciledRef.current = false;

    const productIds = Array.from(
      new Set(cart.items.flatMap((item) => item.halves.map((half) => half.productId))),
    );

    Promise.all([api.catalog(), api.activePromotions(), api.zones()])
      .then(async ([catalogResult, promotionsResult, zonesResult]) => {
        if (cancelled) {
          return;
        }

        // Un producto que ya no existe en el catálogo 404ea acá — eso no es
        // un error de pantalla, es exactamente lo que `reconcile` necesita
        // detectar y sacar del carrito. `Promise.allSettled` para que un
        // producto dado de baja no tire abajo la carga del resto.
        const productResults = await Promise.allSettled(productIds.map((id) => api.product(id)));
        if (cancelled) {
          return;
        }
        const products = productResults
          .filter(
            (result): result is PromiseFulfilledResult<ProductCustomizationDto> => result.status === 'fulfilled',
          )
          .map((result) => result.value);

        setCatalog(catalogResult);
        setPromotions(promotionsResult);
        setZones(zonesResult);
        setCustomizations(products);
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudo cargar tu carrito.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch de "entrar a la pantalla": sólo depende de la hidratación y de un reintento manual, no de cada cambio del carrito.
  }, [isHydrated, reloadToken]);

  useEffect(() => {
    if (!catalog || !customizations || hasReconciledRef.current) {
      return;
    }
    hasReconciledRef.current = true;
    const removed = reconcile(catalog, customizations);
    setRemovedNotices(removed.length > 0 ? buildRemovedNotices(removed) : []);
    setIsReconciled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reconcile` cambia de identidad con cada cambio de carrito; sólo nos interesa correrlo una vez que termina de cargar `catalog`/`customizations`.
  }, [catalog, customizations]);

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  const products = customizations ?? [];
  const combos = catalog?.combos ?? [];
  const zone = zones.find((z) => z.id === cart.zoneId) ?? null;
  const deliveryFeeCents = zone?.deliveryFeeCents ?? 0;

  const isEmpty = cart.items.length === 0 && cart.comboIds.length === 0;

  // Antes de `isReconciled` el carrito todavía puede tener una línea
  // inválida contra `products` (Review Focus 4) — ni este cálculo ni las
  // filas de ítems/combos se muestran hasta entonces, así que acá no hace
  // falta un try/catch para un `productId` transitoriamente ausente.
  const estimate = isReconciled
    ? estimateOrder({
        items: cart.items,
        comboIds: cart.comboIds,
        catalog: products,
        combos,
        deliveryFeeCents,
        promotions,
      })
    : { subtotalCents: 0, deliveryFeeCents, discountCents: 0, discountLabel: null, totalCents: deliveryFeeCents };

  // `Estimate` (Task 9) no distingue el TIPO de promo ganadora — sólo deja
  // `deliveryFeeCents` ya en 0 y `discountCents`/`discountLabel` del
  // descuento, para `percent`/`fixed` Y para `free_delivery` por igual. Sin
  // distinguir el caso acá, una promo de envío gratis mostraría a la vez
  // "Envío $0" y una fila de "Descuento" por el valor del envío — el
  // desglose no cerraría a simple vista (Subtotal + Envío − Descuento no da
  // el Total mostrado, porque el envío ya estaba descontado adentro).
  //
  // Se reconstruye comparando contra `deliveryFeeCents` de ARRIBA — el envío
  // ORIGINAL de la zona, el que se le pasa a `estimateOrder` como input —
  // porque sólo `free_delivery` hace que el descuento ganador sea
  // exactamente ese valor Y que el envío post-cómputo quede en 0 a la vez;
  // un `percent`/`fixed` nunca toca `estimate.deliveryFeeCents`.
  const isFreeDeliveryDiscount =
    estimate.discountCents > 0 && estimate.deliveryFeeCents === 0 && estimate.discountCents === deliveryFeeCents;

  const comboCounts = new Map<string, number>();
  for (const comboId of cart.comboIds) {
    comboCounts.set(comboId, (comboCounts.get(comboId) ?? 0) + 1);
  }

  const showContent = !isLoading && !error && isReconciled;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText variant="display" style={styles.title}>
          Tu carrito
        </AppText>

        {removedNotices.map((notice, index) => (
          <AppText key={index} variant="label" style={styles.noticeText} testID={`cart-removed-notice-${index}`}>
            {notice}
          </AppText>
        ))}

        {isLoading ? (
          <View style={styles.statusBox}>
            <ActivityIndicator color={colors.terracota} />
            <AppText variant="body" style={styles.statusText}>
              Cargando tu carrito…
            </AppText>
          </View>
        ) : null}

        {error ? (
          <View style={styles.statusBox}>
            <AppText variant="body" style={styles.statusText}>
              {error}
            </AppText>
            <AppButton label="Reintentar" variant="secondary" testID="cart-retry-button" onPress={reload} />
          </View>
        ) : null}

        {showContent && isEmpty ? (
          <View style={styles.statusBox} testID="cart-empty-state">
            <AppText variant="body" style={styles.statusText}>
              Tu carrito está vacío.
            </AppText>
            <AppButton
              label="Ver el menú"
              variant="primary"
              testID="cart-go-to-catalog-button"
              onPress={() => router.push('/(customer)/catalog')}
            />
          </View>
        ) : null}

        {showContent && !isEmpty ? (
          <>
            <View style={styles.items}>
              {cart.items.map((item, index) => (
                <CartItemRow
                  key={index}
                  item={item}
                  index={index}
                  description={describeLine(item, products)}
                  lineTotalCents={estimateLineTotalCents(item, products)}
                  onIncrease={() => setItemQuantity(index, item.quantity + 1)}
                  onDecrease={() => setItemQuantity(index, Math.max(1, item.quantity - 1))}
                  onRemove={() => removeItem(index)}
                />
              ))}

              {Array.from(comboCounts.entries()).map(([comboId, count]) => {
                const combo = combos.find((c) => c.id === comboId);
                if (!combo) {
                  return null;
                }
                return (
                  <CartComboRow
                    key={comboId}
                    combo={combo}
                    count={count}
                    onIncrease={() => addCombo(comboId)}
                    onDecrease={() => removeCombo(comboId)}
                  />
                );
              })}
            </View>

            <View style={styles.breakdown} testID="cart-breakdown">
              <BreakdownRow label="Subtotal" cents={estimate.subtotalCents} testID="cart-subtotal" />
              <DeliveryFeeRow
                cents={estimate.deliveryFeeCents}
                promoLabel={isFreeDeliveryDiscount ? estimate.discountLabel : null}
                testID="cart-delivery-fee"
              />
              {!isFreeDeliveryDiscount && estimate.discountCents > 0 ? (
                <BreakdownRow
                  label={estimate.discountLabel ?? 'Descuento'}
                  cents={-estimate.discountCents}
                  testID="cart-discount"
                />
              ) : null}
              <BreakdownRow
                label="Total estimado"
                cents={estimate.totalCents}
                testID="cart-total"
                emphasized
              />
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function CartItemRow({
  item,
  index,
  description,
  lineTotalCents,
  onIncrease,
  onDecrease,
  onRemove,
}: {
  item: CartItem;
  index: number;
  description: string;
  lineTotalCents: number;
  onIncrease: () => void;
  onDecrease: () => void;
  onRemove: () => void;
}) {
  return (
    <View style={styles.itemRow} testID={`cart-item-${index}`}>
      <View style={styles.itemInfo}>
        <AppText variant="body" testID={`cart-item-${index}-description`}>
          {description}
        </AppText>
        <Price cents={lineTotalCents} testID={`cart-item-${index}-price`} />
      </View>
      <View style={styles.quantityRow}>
        <AppButton
          label="−"
          variant="secondary"
          testID={`cart-item-${index}-decrease`}
          disabled={item.quantity <= 1}
          onPress={onDecrease}
        />
        <AppText variant="label" testID={`cart-item-${index}-quantity`}>
          {item.quantity}
        </AppText>
        <AppButton label="+" variant="secondary" testID={`cart-item-${index}-increase`} onPress={onIncrease} />
        <AppButton label="Quitar" variant="secondary" testID={`cart-item-${index}-remove`} onPress={onRemove} />
      </View>
    </View>
  );
}

function CartComboRow({
  combo,
  count,
  onIncrease,
  onDecrease,
}: {
  combo: PublicComboDto;
  count: number;
  onIncrease: () => void;
  onDecrease: () => void;
}) {
  return (
    <View style={styles.itemRow} testID={`cart-combo-${combo.id}`}>
      <View style={styles.itemInfo}>
        <AppText variant="body" testID={`cart-combo-${combo.id}-description`}>
          {count}x {combo.name}
        </AppText>
        <Price cents={combo.priceCents * count} testID={`cart-combo-${combo.id}-price`} />
      </View>
      <View style={styles.quantityRow}>
        <AppButton
          label="−"
          variant="secondary"
          testID={`cart-combo-${combo.id}-decrease`}
          onPress={onDecrease}
        />
        <AppText variant="label" testID={`cart-combo-${combo.id}-quantity`}>
          {count}
        </AppText>
        <AppButton label="+" variant="secondary" testID={`cart-combo-${combo.id}-increase`} onPress={onIncrease} />
      </View>
    </View>
  );
}

/**
 * Fila de envío. Con una promo de envío gratis vigente (`promoLabel` no
 * nulo) el envío ya está en 0 por el propio `estimateOrder` (Task 9) — acá
 * se muestra "Gratis" con el nombre de esa promo al lado, en vez de un
 * "$0" pelado, y SIN una fila de "Descuento" aparte (ver `isFreeDeliveryDiscount`
 * más arriba): así el desglose cierra a simple vista, Subtotal + este envío
 * (0) = Total.
 */
function DeliveryFeeRow({
  cents,
  promoLabel,
  testID,
}: {
  cents: number;
  promoLabel: string | null;
  testID: string;
}) {
  if (promoLabel) {
    return (
      <View style={styles.breakdownRow}>
        <AppText variant="body">Envío</AppText>
        <AppText variant="body" testID={testID}>{`Gratis (${promoLabel})`}</AppText>
      </View>
    );
  }
  return <BreakdownRow label="Envío" cents={cents} testID={testID} />;
}

function BreakdownRow({
  label,
  cents,
  testID,
  emphasized,
}: {
  label: string;
  cents: number;
  testID: string;
  emphasized?: boolean;
}) {
  return (
    <View style={styles.breakdownRow}>
      <AppText variant={emphasized ? 'title' : 'body'}>{label}</AppText>
      <Price cents={cents} testID={testID} style={emphasized ? styles.totalPrice : undefined} />
    </View>
  );
}

const REMOVAL_MESSAGES: Record<RemovedEntry['reason'], string> = {
  producto: 'Un producto de tu pedido ya no está disponible y lo sacamos del carrito.',
  tamaño: 'Un tamaño que habías elegido ya no está disponible y sacamos esa línea del carrito.',
  masa: 'Una de las masas que habías elegido ya no está disponible y sacamos esa línea del carrito.',
  extra: 'Un extra que habías agregado ya no está disponible y sacamos esa línea del carrito.',
  combo: 'Un combo de tu carrito ya no está disponible y lo sacamos.',
};

/** Un mensaje genérico por cada `reason` distinto presente en `removed` — nunca el id (`label`) crudo. */
function buildRemovedNotices(removed: RemovedEntry[]): string[] {
  const reasons = Array.from(new Set(removed.map((entry) => entry.reason)));
  return reasons.map((reason) => REMOVAL_MESSAGES[reason]);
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
  noticeText: {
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
  items: {
    gap: spacing.sm,
  },
  itemRow: {
    gap: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.doradoTostado,
    padding: spacing.sm,
  },
  itemInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  quantityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  breakdown: {
    gap: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.oliva,
    paddingTop: spacing.md,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  totalPrice: {
    fontSize: 20,
  },
});
