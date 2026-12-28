/**
 * Envío declarado al backend (§7.12 del plan de `mobile-app-checkout`).
 *
 * El local absorbe hasta ABSORPTION_CAP_CENTS por pedido de la diferencia
 * entre el envío que vio el cliente y el envío real de la zona. Más allá del
 * tope, el cliente paga el excedente.
 *
 *   envío declarado = max(visto por el cliente, real − tope)
 *
 * Montos siempre en centavos enteros.
 */

/** Tope de absorción del local por pedido: $500 (50000 centavos). */
export const ABSORPTION_CAP_CENTS = 50000;

export function quotedDeliveryFeeCents(seenByCustomerCents: number, realZoneFeeCents: number): number {
  return Math.max(seenByCustomerCents, realZoneFeeCents - ABSORPTION_CAP_CENTS);
}
