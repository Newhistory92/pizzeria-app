/**
 * Formatea un monto en centavos enteros como pesos argentinos.
 *
 * La plata siempre viaja en centavos enteros — este formateador nunca hace
 * aritmética de punto flotante, solo división entera para separar pesos de
 * centavos antes de delegarle el formato a `Intl.NumberFormat('es-AR')`.
 *
 * Ejemplos:
 *   formatMoneyFromCents(1840000) -> "$ 18.400"     (sin decimales en .00)
 *   formatMoneyFromCents(1840050) -> "$ 18.400,50"  (decimales si no son cero)
 *   formatMoneyFromCents(0)       -> "$ 0"
 */
export function formatMoneyFromCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absCents = Math.abs(cents);

  // Partimos los centavos enteros en pesos y centavos, los dos enteros:
  // nunca se arma un valor fraccionario (cents / 100) para formatear.
  const pesos = Math.trunc(absCents / 100);
  const centavos = absCents % 100;

  const pesosFormateados = new Intl.NumberFormat('es-AR').format(pesos);

  if (centavos === 0) {
    return `$ ${sign}${pesosFormateados}`;
  }

  const centavosFormateados = String(centavos).padStart(2, '0');
  return `$ ${sign}${pesosFormateados},${centavosFormateados}`;
}

/**
 * Separador de miles (punto) y coma decimal, como se escribe en es-AR.
 *
 * Misma forma que `PRICE_PATTERN` de `lib/products/price.ts`: un número sin
 * puntos, o con puntos donde cada grupo después del primero mide
 * EXACTAMENTE 3 dígitos (la misma forma que escribe `Intl.NumberFormat`).
 * "1250.50", "12.5" y "4.5" quedan afuera porque ningún grupo de miles real
 * mide 1 o 2 dígitos — un punto decimal tipeado por error no se confunde
 * con un separador de miles real.
 */
const AMOUNT_PATTERN = /^(\d+|\d{1,3}(\.\d{3})+)$/;

/**
 * Convierte lo que el usuario tipeó en el input de monto mínimo de pedido a
 * centavos enteros, o `null` si no es un monto válido.
 *
 * Sibling deliberado de `parsePriceToCents` (`lib/products/price.ts`), NO
 * una variante suya: ese parser existe para precios de producto, donde `0`
 * no tiene sentido (un producto no puede costar nada) y por eso lo rechaza.
 * Acá, en cambio, `minOrderAmountCents: 0` es un valor válido y con
 * significado propio — "sin mínimo" — así que este parser lo acepta. Nunca
 * se reusa ni se modifica `parsePriceToCents` para esto: son dos funciones
 * separadas con reglas de validez distintas, aunque compartan la misma
 * gramática es-AR (punto de miles, coma decimal, hasta dos decimales sin
 * redondeo silencioso).
 *
 * Reglas (idénticas a `parsePriceToCents` salvo el piso):
 * - El punto es separador de miles y se ignora al componer el número.
 * - La coma separa los decimales; admite uno o dos dígitos (`,5` vale como
 *   `,50`), pero más de dos NO se redondea en silencio — se rechaza.
 * - El resultado tiene que ser mayor o igual a cero: los negativos siguen
 *   siendo inválidos, pero `0` ahora sí es válido.
 */
export function parseAmountToCents(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.includes('-')) {
    return null;
  }

  const [integerPart, decimalPart, ...rest] = trimmed.split(',');
  if (rest.length > 0) {
    // más de una coma
    return null;
  }

  if (!AMOUNT_PATTERN.test(integerPart)) {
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
  return pesos * 100 + centavos;
}

/**
 * Inversa de `parseAmountToCents`, para precargar el input editable del
 * monto mínimo de pedido. A diferencia de `formatCentsForInput`
 * (`lib/products/price.ts`), siempre muestra los dos decimales — incluso en
 * `,00` — para que el campo muestre exactamente la misma forma que
 * `parseAmountToCents` sabe reparsear sin ambigüedad (ver Task 11). No
 * incluye el "$": eso es cosa de `formatMoneyFromCents`, para mostrar en
 * lugares de solo lectura.
 */
export function formatAmountForInput(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absCents = Math.abs(cents);

  const pesos = Math.trunc(absCents / 100);
  const centavos = absCents % 100;

  const pesosFormateados = new Intl.NumberFormat('es-AR').format(pesos);
  const centavosFormateados = String(centavos).padStart(2, '0');
  return `${sign}${pesosFormateados},${centavosFormateados}`;
}
