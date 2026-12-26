import type { ActivePromotionDto, ProductCustomizationDto, PublicComboDto } from '@/types/api';
import { estimateLineTotalCents, type EstimateItem } from '@/lib/pricing/item';

/**
 * Motor de precio estimado del lado del cliente — segunda mitad (Task 9 del
 * plan de `mobile-app-vitrina`). Suma el carrito completo (ítems + combos) y
 * aplica la misma promoción ganadora que
 * `backend/src/modules/promotions/discount-evaluator.service.ts` elegiría
 * para ese carrito.
 *
 * Replica (no aproxima) `DiscountEvaluatorService.evaluate` para el caso
 * "sólo promociones" (este motor no conoce cupones, Task 9 no los pide):
 *
 *   nonComboSubtotalCents = Σ estimateLineTotalCents(ítem)   (combos AFUERA)
 *   subtotalCents         = nonComboSubtotalCents + Σ priceCents de los combos
 *
 *   monto de una promo:
 *     - free_delivery  → deliveryFeeCents completo (sin mínimo)
 *     - percent        → floor(nonComboSubtotalCents * percent / 100),
 *                         topeado por maxDiscountAmountCents si no es null
 *     - fixed          → discountAmountCents
 *     - (percent/fixed) topeado además por nonComboSubtotalCents (nunca
 *       negativo, nunca mayor al subtotal sin combos)
 *
 *   Gana la de monto más alto. En caso de empate, el backend desempata por
 *   `name` ascendente — tanto en `evaluate()` (empate entre promociones)
 *   como en el `.sort()` de `activePromotions()`, que es el que ordena el
 *   `ActivePromotionDto[]` que consume esta app — así que este motor repite
 *   la misma segunda clave explícitamente, en vez de confiar en que
 *   `input.promotions` siempre llegue pre-ordenado. (Esto no incluye el
 *   desempate promo-vs-cupón de la Regla 6: este motor no conoce cupones,
 *   Task 9 no los pide.) Un monto 0 nunca gana (se descarta antes de
 *   competir).
 */
export interface EstimateInput {
  items: EstimateItem[];
  comboIds: string[];
  catalog: ProductCustomizationDto[];
  combos: PublicComboDto[];
  deliveryFeeCents: number;
  promotions: ActivePromotionDto[];
}

export interface Estimate {
  subtotalCents: number;
  deliveryFeeCents: number; // 0 si hay una promo de envío gratis vigente
  discountCents: number;
  discountLabel: string | null; // el nombre de la promoción que ganó
  totalCents: number;
}

interface PromotionCandidate {
  promotion: ActivePromotionDto;
  amountCents: number;
}

function findCombo(combos: PublicComboDto[], comboId: string): PublicComboDto {
  const combo = combos.find((c) => c.id === comboId);
  if (!combo) {
    throw new Error(`Combo no encontrado en el catálogo: ${comboId}`);
  }
  return combo;
}

/** Igual que `computeAmountCents` en discount-evaluator.service.ts. */
function computeAmountCents(
  promotion: ActivePromotionDto,
  nonComboSubtotalCents: number,
  deliveryFeeCents: number,
): number {
  if (promotion.discountType === 'free_delivery') {
    return deliveryFeeCents;
  }

  let amount: number;
  if (promotion.discountType === 'percent') {
    amount = Math.floor((nonComboSubtotalCents * (promotion.discountPercent ?? 0)) / 100);
    if (promotion.maxDiscountAmountCents != null) {
      amount = Math.min(amount, promotion.maxDiscountAmountCents);
    }
  } else {
    amount = promotion.discountAmountCents ?? 0;
  }
  return Math.min(amount, nonComboSubtotalCents);
}

export function estimateOrder(input: EstimateInput): Estimate {
  const nonComboSubtotalCents = input.items.reduce(
    (sum, item) => sum + estimateLineTotalCents(item, input.catalog),
    0,
  );
  const combosSubtotalCents = input.comboIds.reduce(
    (sum, comboId) => sum + findCombo(input.combos, comboId).priceCents,
    0,
  );
  const subtotalCents = nonComboSubtotalCents + combosSubtotalCents;

  const candidates: PromotionCandidate[] = input.promotions
    .map((promotion) => ({
      promotion,
      amountCents: computeAmountCents(promotion, nonComboSubtotalCents, input.deliveryFeeCents),
    }))
    .filter((candidate) => candidate.amountCents > 0)
    // Empate de monto → gana la de `name` ascendente, igual que el
    // `.sort()` de `evaluate()` en discount-evaluator.service.ts. Segunda
    // clave explícita a propósito: no alcanza con que `input.promotions`
    // venga pre-ordenado por nombre (como hoy lo entrega el backend) más
    // la estabilidad de `Array.prototype.sort` — este archivo tiene que
    // quedar autocontenido y replicar el algoritmo real, no sólo su
    // resultado bajo un orden de entrada particular.
    .sort((a, b) => {
      if (b.amountCents !== a.amountCents) {
        return b.amountCents - a.amountCents;
      }
      return a.promotion.name.localeCompare(b.promotion.name);
    });

  const winner = candidates[0] ?? null;
  const isFreeDelivery = winner?.promotion.discountType === 'free_delivery';

  const deliveryFeeCents = isFreeDelivery ? 0 : input.deliveryFeeCents;
  const discountCents = winner?.amountCents ?? 0;
  const discountLabel = winner?.promotion.name ?? null;

  // El descuento de subtotal (percent/fixed) ya resta del subtotal; el de
  // free_delivery resta del envío (que ya quedó en 0 arriba) — nunca de
  // ambos a la vez, igual que el backend.
  const totalCents = isFreeDelivery
    ? subtotalCents
    : subtotalCents + deliveryFeeCents - discountCents;

  return {
    subtotalCents,
    deliveryFeeCents,
    discountCents,
    discountLabel,
    totalCents,
  };
}
