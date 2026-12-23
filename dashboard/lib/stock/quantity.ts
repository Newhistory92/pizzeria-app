/**
 * Formato de cantidades de stock para mostrar en pantalla.
 *
 * Extraído de `components/stock/ingredient-table.tsx` (Task 7) al aparecer un
 * segundo consumidor (`IngredientPanel`, Task 8: formatea la cantidad firmada
 * de cada movimiento del historial) — el Task 7 reviewer ya había marcado
 * esto como candidato a compartir en cuanto hiciera falta.
 */

/**
 * `stockQuantity`/`minStock`/`StockMovement.quantity` llegan como string
 * `numeric(10,3)` de Postgres (punto decimal, p. ej. "12.500"), nunca con el
 * formato es-AR que se muestra en pantalla. Igual que
 * `formatThousandthsForInput` (`lib/products/quantity.ts`), separa entero y
 * milésimas como strings y compone el resultado con enteros — nunca
 * `parseFloat`. A diferencia de esa función, acá la entrada YA es un string
 * decimal (no milésimas enteras) y puede venir negativa (existencia
 * negativa, o un movimiento de merma/ajuste que resta).
 */
export function formatStockQuantity(raw: string): string {
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [enteros, milesimas = ''] = unsigned.split('.');

  const enterosFormateados = new Intl.NumberFormat('es-AR').format(Number(enteros));
  const sign = negative ? '-' : '';

  const milesimasSinCerosFinales = milesimas.replace(/0+$/, '');
  if (milesimasSinCerosFinales === '') {
    return `${sign}${enterosFormateados}`;
  }
  return `${sign}${enterosFormateados},${milesimasSinCerosFinales}`;
}
