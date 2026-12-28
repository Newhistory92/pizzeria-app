import type { CouponRejectionReason } from '@/types/api';

/**
 * Task 12 de la rebanada 2 (identidad y checkout): un texto propio por cada
 * uno de los ocho motivos de rechazo de cupón que puede devolver el backend
 * (`OrderQuoteDto.couponRejectionReason`, `discount-evaluator.service.ts`).
 * Nunca un genérico tipo "no se pudo aplicar el cupón" — cada motivo dice
 * algo distinto y accionable para el cliente.
 */
const COUPON_REJECTION_TEXTS: Record<CouponRejectionReason, string> = {
  not_found: 'No encontramos ese cupón.',
  inactive: 'Ese cupón ya no está activo.',
  not_yet_valid: 'Ese cupón todavía no es válido.',
  expired: 'Ese cupón ya venció.',
  min_order_not_met: 'Tu pedido no llega al mínimo para usar ese cupón.',
  usage_limit_total_reached: 'Ese cupón ya alcanzó su límite de usos.',
  usage_limit_per_user_reached: 'Ya usaste ese cupón el máximo de veces permitido.',
  no_discount: 'Ese cupón no aplica ningún descuento a tu pedido.',
};

export function couponRejectionText(reason: CouponRejectionReason): string {
  return COUPON_REJECTION_TEXTS[reason];
}
