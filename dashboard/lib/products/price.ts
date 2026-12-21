/**
 * Parseo y formato de precios para el editor de productos del dashboard.
 *
 * Igual que `lib/format/money.ts`, la plata siempre viaja en centavos
 * enteros — acá nunca se usa `parseFloat` ni aritmética de punto flotante,
 * que puede misredondear los centavos (ej. `4500.1 * 100` no siempre da
 * exactamente `450010` en IEEE 754). En cambio, la parte entera y los
 * decimales se separan como strings y los centavos se componen con enteros.
 */

/**
 * Separador de miles (punto) y coma decimal, como se escribe en es-AR.
 *
 * Revisión (Important 2): el patrón viejo (`/^\d+(\.\d+)*$/`) aceptaba
 * CUALQUIER grupo de dígitos después de un punto, así que un punto decimal
 * tipeado por error (`inputMode="decimal"` tienta a tipear "." en vez de
 * ",") terminaba interpretado como separador de miles — "4500.50" pasaba
 * como 45005000 centavos ($450.050) en vez de rechazarse. El patrón nuevo
 * sólo acepta la MISMA forma que ya escribe `formatCentsForInput` más abajo
 * (grupos de miles de EXACTAMENTE 3 dígitos vía `Intl.NumberFormat`): un
 * número sin puntos, o con puntos donde cada grupo después del primero mide
 * exactamente 3 dígitos. "4500.50", "12.5" y "4.5" quedan afuera porque
 * ningún grupo de miles real mide 1 o 2 dígitos.
 */
const PRICE_PATTERN = /^(\d+|\d{1,3}(\.\d{3})+)$/;

/**
 * Convierte lo que el usuario tipeó en el input de precio a centavos
 * enteros, o `null` si no es un precio válido.
 *
 * Reglas:
 * - El punto es separador de miles y se ignora al componer el número.
 * - La coma separa los decimales; admite uno o dos dígitos (`,5` vale como
 *   `,50`), pero más de dos NO se redondea en silencio — se rechaza.
 * - El resultado tiene que ser mayor a cero: `0` y los negativos son inválidos.
 */
export function parsePriceToCents(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.includes('-')) {
    return null;
  }

  const [integerPart, decimalPart, ...rest] = trimmed.split(',');
  if (rest.length > 0) {
    // más de una coma
    return null;
  }

  if (!PRICE_PATTERN.test(integerPart)) {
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

  return totalCents > 0 ? totalCents : null;
}

/**
 * Inversa de `parsePriceToCents`, para precargar el input al editar un
 * precio existente. No incluye el "$" — eso es cosa de `formatMoneyFromCents`
 * para mostrar, no de este input editable.
 */
export function formatCentsForInput(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absCents = Math.abs(cents);

  const pesos = Math.trunc(absCents / 100);
  const centavos = absCents % 100;

  const pesosFormateados = new Intl.NumberFormat('es-AR').format(pesos);

  if (centavos === 0) {
    return `${sign}${pesosFormateados}`;
  }

  const centavosFormateados = String(centavos).padStart(2, '0');
  return `${sign}${pesosFormateados},${centavosFormateados}`;
}
