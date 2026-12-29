import { formatPriceARS } from '@/components/ui/price';
import type { ActivePromotionDto } from '@/types/api';

/**
 * Texto corto para el "sello" del banner de promoción. `ActivePromotionDto`
 * no trae copy de marketing (nombre pensado como aviso de texto, Task 7) —
 * esto arma el titular corto a partir del descuento, para la franja de
 * banners de la pantalla de elegir zona.
 */
export function promoBadge(promo: ActivePromotionDto): string {
  switch (promo.discountType) {
    case 'percent':
      return `${promo.discountPercent}% OFF`;
    case 'fixed':
      return `${formatPriceARS(promo.discountAmountCents ?? 0)} OFF`;
    case 'free_delivery':
      return 'ENVÍO GRATIS';
  }
}
