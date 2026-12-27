import type {
  ProductCustomizationCrustDto,
  ProductCustomizationDto,
  ProductCustomizationModifierGroupDto,
  ProductCustomizationOptionDto,
  ProductCustomizationSizeDto,
} from '@/types/api';

/**
 * Qué se puede elegir de verdad para un tamaño. Única fuente de esa regla
 * para la app: los selectores, `needsCustomization`, la descripción de la
 * línea del carrito y la validación del ítem preguntan acá, así ninguno
 * puede ofrecer (o callar) algo que otro considera distinto.
 *
 * Una masa o un extra sin precio para un tamaño no existe en ese tamaño: el
 * servidor rechaza el pedido que lo incluya.
 */

/** Tamaños que tienen TODOS los productos: las dos mitades comparten tamaño. */
export function sharedSizes(products: ProductCustomizationDto[]): ProductCustomizationSizeDto[] {
  const [first, ...rest] = products;
  if (!first) {
    return [];
  }
  return first.sizes.filter((size) => rest.every((product) => product.sizes.some((other) => other.id === size.id)));
}

export function crustsForSize(
  crusts: ProductCustomizationCrustDto[],
  sizeId: string,
): ProductCustomizationCrustDto[] {
  return crusts.filter((crust) => crust.prices.some((price) => price.sizeId === sizeId));
}

export function optionsForSize(
  group: ProductCustomizationModifierGroupDto,
  sizeId: string,
): ProductCustomizationOptionDto[] {
  return group.options.filter((option) => option.prices.some((price) => price.sizeId === sizeId));
}

/**
 * Un selector obligatorio (tamaño, masa) con una sola opción no se dibuja:
 * no hay nada que elegir. No aplica a los grupos de extras, que son casillas:
 * con una sola opción todavía se elige entre llevarla o no.
 */
export function isSelectorDrawn(options: unknown[]): boolean {
  return options.length > 1;
}

/** La masa de menor recargo para ese tamaño, o `null` si no hay ninguna. */
export function cheapestCrustForSize(
  crusts: ProductCustomizationCrustDto[],
  sizeId: string,
): ProductCustomizationCrustDto | null {
  const extraCents = (crust: ProductCustomizationCrustDto) =>
    crust.prices.find((price) => price.sizeId === sizeId)?.extraPriceCents ?? 0;
  return crustsForSize(crusts, sizeId).reduce<ProductCustomizationCrustDto | null>(
    (best, crust) => (best === null || extraCents(crust) < extraCents(best) ? crust : best),
    null,
  );
}
