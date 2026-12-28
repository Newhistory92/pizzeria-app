import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { AppButton } from '@/components/ui/button';
import { AppText } from '@/components/ui/text';
import { Price, formatPriceARS } from '@/components/ui/price';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { describeLine } from '@/lib/cart/describe';
import { estimateLineTotalCents } from '@/lib/pricing/item';
import { estimateOrder } from '@/lib/pricing/order';
import { colors, disabledTextOnCrema, radii, spacing } from '@/lib/theme/tokens';
import { reconcileCart, useCart } from '@/store/cart';
import type { Cart, CartItem, RemovedEntry } from '@/store/cart';
import { useSession } from '@/store/session';
import type {
  ActivePromotionDto,
  ProductCustomizationDto,
  PublicCatalogDto,
  PublicComboDto,
  PublicZoneDto,
  StoreStatusResponse,
} from '@/types/api';

interface CartData {
  catalog: PublicCatalogDto;
  products: ProductCustomizationDto[];
  /** Los productos por los que se preguntó: de los demás no se sabe nada todavía. */
  requestedIds: Set<string>;
  promotions: ActivePromotionDto[];
  zones: PublicZoneDto[];
  storeStatus: StoreStatusResponse;
}

function productIdsIn(cart: Cart): string[] {
  return Array.from(new Set(cart.items.flatMap((item) => item.halves.map((half) => half.productId))));
}

/**
 * Detalle de un producto, o `null` si el servidor dice que no existe (404).
 * Cualquier otro error se propaga: un 500 o un corte de red no prueban que el
 * producto se haya dado de baja, y no pueden costarle líneas al carrito.
 */
async function loadProductOrNull(id: string): Promise<ProductCustomizationDto | null> {
  try {
    return await api.product(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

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
 * El carrito es compartido y esta pantalla puede quedar montada debajo de
 * otras: si se agrega algo que los datos cargados acá no conocen, vuelve a
 * cargarlos antes de calcular nada.
 *
 * El desglose de precio (subtotal/envío/descuento/total) sale siempre de
 * `estimateOrder` (Task 9) — nunca se calcula nada de precio a mano acá. El
 * total queda rotulado como "estimado": la app nunca promete el precio final
 * exacto (puede variar contra lo que calcule el backend al confirmar).
 */
export default function CartScreen() {
  const router = useRouter();
  const { user } = useSession();
  const { cart, isHydrated, removeItem, setItemQuantity, addCombo, removeCombo, reconcile } = useCart();

  const [data, setData] = useState<CartData | null>(null);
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

  useEffect(() => {
    if (!isHydrated) {
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    setIsReconciled(false);

    const productIds = productIdsIn(cart);

    Promise.all([
      api.catalog(),
      api.activePromotions(),
      api.zones(),
      api.storeStatus(),
      Promise.all(productIds.map(loadProductOrNull)),
    ])
      .then(([catalog, promotions, zones, storeStatus, details]) => {
        if (!cancelled) {
          setData({
            catalog,
            promotions,
            zones,
            storeStatus,
            products: details.filter((detail) => detail !== null),
            requestedIds: new Set(productIds),
          });
        }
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

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  // Una sola vez por carga de datos, no en cada cambio del carrito: cambiar
  // una cantidad no tiene que volver a pedir ni a reconciliar nada.
  useEffect(() => {
    if (!data) {
      return;
    }
    if (productIdsIn(cart).some((id) => !data.requestedIds.has(id))) {
      // Se agregó algo mientras se cargaba: no se sabe si existe, así que no
      // se lo puede sacar por "no disponible".
      reload();
      return;
    }
    const removed = reconcile(data.catalog, data.products);
    // Una recarga posterior no borra un aviso que el cliente quizá no leyó.
    setRemovedNotices((previous) => Array.from(new Set([...previous, ...buildRemovedNotices(removed)])));
    setIsReconciled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `cart` y `reconcile` cambian con cada edición del carrito; sólo interesa correrlo cuando termina una carga.
  }, [data]);

  // Ya reconciliado, cualquier línea que estos datos no puedan calcular es
  // algo agregado después desde otra pantalla.
  const isStale = useMemo(
    () => data !== null && isReconciled && reconcileCart(cart, data.catalog, data.products).removed.length > 0,
    [cart, data, isReconciled],
  );
  useEffect(() => {
    if (isStale) {
      reload();
    }
  }, [isStale, reload]);
  const isReady = isReconciled && !isStale;

  const products = data?.products ?? [];
  const combos = data?.catalog.combos ?? [];
  const promotions = data?.promotions ?? [];
  const zones = data?.zones ?? [];
  const zone = zones.find((z) => z.id === cart.zoneId) ?? null;
  const deliveryFeeCents = zone?.deliveryFeeCents ?? 0;

  const isEmpty = cart.items.length === 0 && cart.comboIds.length === 0;

  // Antes de `isReady` el carrito todavía puede tener una línea
  // inválida contra `products` (Review Focus 4) — ni este cálculo ni las
  // filas de ítems/combos se muestran hasta entonces, así que acá no hace
  // falta un try/catch para un `productId` transitoriamente ausente.
  const estimate = isReady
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

  const showContent = !isLoading && !error && isReady;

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

            {data ? (
              <CheckoutGate
                storeStatus={data.storeStatus}
                subtotalCents={estimate.subtotalCents}
                onPress={() => router.push(user ? '/(customer)/address' : '/(customer)/login')}
              />
            ) : null}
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
        <AppText variant="body" style={styles.itemDescription} testID={`cart-item-${index}-description`}>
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
        <AppText variant="body" style={styles.itemDescription} testID={`cart-combo-${combo.id}-description`}>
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

/**
 * La puerta del checkout (Task 6, §7.11 del spec): el corte va acá, antes
 * del login, porque es el primer lugar donde la pantalla ya tiene tanto el
 * estado del local como el subtotal estimado.
 *
 * Los tres motivos de bloqueo son independientes entre sí y pueden darse a
 * la vez (local cerrado Y pausado Y bajo el mínimo) — por eso se evalúan en
 * este orden de prioridad fijo, nunca combinados: local cerrado primero
 * (ni "no se están tomando pedidos" ni el de mínimo tienen sentido mostrar
 * si ni siquiera es horario de atención), pausado manualmente segundo, y
 * recién al final, si el local está abierto y tomando pedidos, el mínimo.
 *
 * El mínimo se compara contra `subtotalCents` (lo que ya calculó
 * `estimateOrder`), nunca contra el total con envío — el envío no cuenta
 * para el pedido mínimo.
 */
function CheckoutGate({
  storeStatus,
  subtotalCents,
  onPress,
}: {
  storeStatus: StoreStatusResponse;
  subtotalCents: number;
  onPress: () => void;
}) {
  const missingCents = storeStatus.minOrderAmountCents - subtotalCents;

  let blockedReason: string | null = null;
  if (!storeStatus.open) {
    blockedReason = storeStatus.opensAt
      ? `Cerrado por ahora. Abre a las ${storeStatus.opensAt}.`
      : 'Cerrado por ahora.';
  } else if (!storeStatus.acceptingOrders) {
    blockedReason = 'No estamos tomando pedidos en este momento.';
  } else if (missingCents > 0) {
    blockedReason = `Te faltan ${formatPriceARS(missingCents)} para el pedido mínimo.`;
  }

  return (
    <View style={styles.checkoutGate}>
      <AppButton
        label="Ir al checkout"
        variant="primary"
        testID="checkout-button"
        disabled={blockedReason !== null}
        onPress={onPress}
      />
      {blockedReason ? (
        <AppText variant="label" style={styles.checkoutBlockedReason} testID="cart-checkout-blocked-reason">
          {blockedReason}
        </AppText>
      ) : null}
    </View>
  );
}

const REMOVAL_MESSAGES: Record<RemovedEntry['reason'], string> = {
  producto: 'Un producto de tu pedido ya no está disponible y lo sacamos del carrito.',
  tamaño: 'Un tamaño que habías elegido ya no está disponible y sacamos esa línea del carrito.',
  masa: 'Una de las masas que habías elegido ya no está disponible y sacamos esa línea del carrito.',
  extra: 'Un extra que habías agregado ya no está disponible y sacamos esa línea del carrito.',
  mitades: 'Una pizza mitad y mitad de tu pedido ya no se puede pedir así y la sacamos del carrito.',
  ingrediente:
    'Un ingrediente que habías pedido sacar ya no se puede quitar y sacamos esa línea del carrito. Volvé a armarla desde el menú.',
  opciones:
    'Cambiaron las opciones de un producto de tu pedido y lo sacamos del carrito. Volvé a armarlo desde el menú.',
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
  // Sin esto, un nombre largo empuja el precio fuera de la pantalla en vez de
  // cortarse en dos líneas.
  itemDescription: {
    flex: 1,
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
  checkoutGate: {
    gap: spacing.xs,
  },
  checkoutBlockedReason: {
    color: disabledTextOnCrema,
    textAlign: 'center',
  },
});
