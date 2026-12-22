/**
 * Parseo y formato de cantidades de receta para el editor de productos del
 * dashboard. Las cantidades se guardan en milésimas enteras: 1 unidad = 1000,
 * así "0,2" unidades son 200 y "200" unidades son 200000.
 *
 * Igual que `price.ts`, las cantidades nunca usan `parseFloat` ni aritmética
 * de punto flotante: la parte entera y los decimales se separan como strings
 * y las milésimas se componen con enteros.
 *
 * El separador decimal es la COMA (es-AR). El PUNTO es separador de MILES:
 * "1.200" vale 1200 unidades, no 1,2. Un punto tipeado como decimal ("1.5")
 * se rechaza en vez de interpretarse en silencio como miles.
 */

/**
 * Parte entera: un número sin puntos, o con grupos de miles de exactamente
 * 3 dígitos. El primer grupo no puede empezar en cero, así "0.200" se
 * rechaza (ambiguo: no es un grupo de miles real).
 */
const QUANTITY_INTEGER_PATTERN = /^(\d+|[1-9]\d{0,2}(\.\d{3})+)$/;

/**
 * Convierte lo que el usuario tipeó en el input de cantidad a milésimas
 * enteras, o `null` si no es una cantidad válida.
 *
 * Reglas:
 * - El punto es separador de miles y se ignora al componer el número.
 * - La coma separa los decimales; admite de uno a tres dígitos (`,5` vale
 *   `,500`), pero más de tres NO se redondea en silencio — se rechaza.
 * - El resultado tiene que ser mayor a cero: `0` y los negativos son inválidos.
 */
export function parseQuantityToThousandths(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.includes('-')) {
    return null;
  }

  const [integerPart, decimalPart, ...rest] = trimmed.split(',');
  if (rest.length > 0) {
    // más de una coma
    return null;
  }

  if (!QUANTITY_INTEGER_PATTERN.test(integerPart)) {
    return null;
  }
  const integerDigits = integerPart.replace(/\./g, '');

  let thousandthDigits = '000';
  if (decimalPart !== undefined) {
    if (!/^\d{1,3}$/.test(decimalPart)) {
      return null;
    }
    thousandthDigits = decimalPart.padEnd(3, '0');
  }

  const unidades = parseInt(integerDigits, 10);
  const milesimas = parseInt(thousandthDigits, 10);
  const totalThousandths = unidades * 1000 + milesimas;

  return totalThousandths > 0 ? totalThousandths : null;
}

/**
 * Inversa de `parseQuantityToThousandths`, para precargar el input al editar
 * una cantidad existente. Quita los ceros finales de los decimales
 * (`200` milésimas → "0,2") y usa el mismo separador de miles que `price.ts`.
 */
export function formatThousandthsForInput(thousandths: number): string {
  const unidades = Math.trunc(thousandths / 1000);
  const milesimas = thousandths % 1000;

  const unidadesFormateadas = new Intl.NumberFormat('es-AR').format(unidades);

  if (milesimas === 0) {
    return unidadesFormateadas;
  }

  const milesimasFormateadas = String(milesimas).padStart(3, '0').replace(/0+$/, '');
  return `${unidadesFormateadas},${milesimasFormateadas}`;
}
