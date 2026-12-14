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
