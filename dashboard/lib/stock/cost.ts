/**
 * Parseo de un costo-en-centavos para el dominio de Stock (Finding 2 de la
 * ronda final de revisión del plan de la pantalla de Stock).
 *
 * `parsePriceToCents` (`lib/products/price.ts`) rechaza `"0"` a propósito —
 * en el dominio de precios de producto un precio de $0 no tiene sentido. En
 * Stock sí: una compra a precio 0 (insumo donado/muestra) es un escenario
 * explícito que el backend y la API ya soportan (Tasks 4 y 9), y el costo de
 * referencia de un insumo (`costPerUnitCents`) también puede legítimamente
 * ser 0 — un insumo cuyo costo de referencia YA es 0 tiene que poder
 * guardarse de nuevo (aunque sólo se esté cambiando el nombre), porque el
 * costo viaja siempre en el payload de `ingredient-editor.tsx`.
 *
 * Esta función vive acá, separada de `lib/products/price.ts`, a propósito:
 * esa función es correcta para SU dominio (precios de producto) y no hay que
 * tocarla — otro código puede depender de que siga rechazando `0`.
 *
 * Misma lógica de parseo es-AR (punto de miles, coma decimal) que
 * `parsePriceToCents`, la única diferencia es el chequeo final: acá
 * `totalCents >= 0` en vez de `> 0`.
 */

const COST_PATTERN = /^(\d+|\d{1,3}(\.\d{3})+)$/;

/**
 * Convierte lo que el usuario tipeó en un input de costo (dominio Stock) a
 * centavos enteros, o `null` si no es un costo válido.
 *
 * Reglas (idénticas a `parsePriceToCents`, salvo la última):
 * - El punto es separador de miles y se ignora al componer el número.
 * - La coma separa los decimales; admite uno o dos dígitos (`,5` vale como
 *   `,50`), pero más de dos NO se redondea en silencio — se rechaza.
 * - El resultado tiene que ser mayor o igual a cero: `0` es válido, los
 *   negativos no.
 */
export function parseCostToCents(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.includes('-')) {
    return null;
  }

  const [integerPart, decimalPart, ...rest] = trimmed.split(',');
  if (rest.length > 0) {
    // más de una coma
    return null;
  }

  if (!COST_PATTERN.test(integerPart)) {
    return null;
  }
  const integerDigits = integerPart.replace(/\./g, '');

  let decimalDigits = '00';
  if (decimalPart !== undefined) {
    if (!/^\d{1,2}$/.test(decimalPart)) {
      return null;
    }
    decimalDigits = decimalPart.padEnd(2, '0');
  }

  const pesos = parseInt(integerDigits, 10);
  const centavos = parseInt(decimalDigits, 10);
  const totalCents = pesos * 100 + centavos;

  return totalCents >= 0 ? totalCents : null;
}
