import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/text';
import { api } from '@/lib/api/endpoints';
import { describeLine } from '@/lib/cart/describe';
import { spacing } from '@/lib/theme/tokens';
import type { Cart } from '@/store/cart';
import type { ProductCustomizationDto, PublicComboDto } from '@/types/api';

export interface OrderSummaryProps {
  cart: Cart;
}

/**
 * Lista simple de lo que se está por pedir — hallazgo I11 de la revisión
 * final (§7.13 del spec): el checkout no mostraba ningún detalle de qué
 * contiene el pedido antes de confirmar. Texto simple alcanza (nombre y
 * cantidad); no hace falta el desglose rico que ya tiene `cart.tsx`
 * (tamaño/masa/ingredientes por mitad).
 *
 * El carrito sólo guarda ids (nunca nombres, ver `store/cart.tsx`), así que
 * hace falta el mismo catálogo que usa `cart.tsx` para poder describir cada
 * línea — una llamada liviana y duplicada con la de esa pantalla, a
 * propósito (no hay una caché compartida, fuera de alcance acá).
 *
 * Si la carga falla (red, o un producto dado de baja entre que se armó el
 * carrito y se llegó al checkout), se degrada en silencio: esta lista es
 * informativa, nunca bloquea confirmar — el pedido se arma siempre contra
 * el catálogo vigente, del lado del servidor.
 */
export function OrderSummary({ cart }: OrderSummaryProps) {
  const [products, setProducts] = useState<ProductCustomizationDto[]>([]);
  const [combos, setCombos] = useState<PublicComboDto[]>([]);

  useEffect(() => {
    let cancelled = false;
    const productIds = Array.from(new Set(cart.items.flatMap((item) => item.halves.map((half) => half.productId))));

    (async () => {
      try {
        const [catalog, details] = await Promise.all([
          api.catalog(),
          Promise.all(productIds.map((id) => api.product(id).catch(() => null))),
        ]);
        if (!cancelled) {
          setCombos(catalog.combos);
          setProducts(details.filter((detail): detail is ProductCustomizationDto => detail !== null));
        }
      } catch {
        // Sin catálogo no hay nombres que mostrar — la lista queda vacía
        // (ver comentario de arriba, nunca rompe la pantalla).
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sólo al montar: el carrito no cambia dentro del checkout (se confirma o se abandona, nunca se edita acá).
  }, []);

  const comboCounts = new Map<string, number>();
  for (const comboId of cart.comboIds) {
    comboCounts.set(comboId, (comboCounts.get(comboId) ?? 0) + 1);
  }

  if (cart.items.length === 0 && comboCounts.size === 0) {
    return null;
  }

  return (
    <View style={styles.container} testID="checkout-order-summary">
      <AppText variant="title">Tu pedido</AppText>
      {cart.items.map((item, index) => (
        <AppText variant="body" key={index} testID={`checkout-summary-item-${index}`}>
          {item.quantity}× {describeLine(item, products) || 'Producto'}
        </AppText>
      ))}
      {Array.from(comboCounts.entries()).map(([comboId, count]) => {
        const combo = combos.find((candidate) => candidate.id === comboId);
        return (
          <AppText variant="body" key={comboId} testID={`checkout-summary-combo-${comboId}`}>
            {count}× {combo?.name ?? 'Combo'}
          </AppText>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
  },
});
