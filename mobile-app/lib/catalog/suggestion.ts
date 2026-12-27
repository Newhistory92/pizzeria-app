import { needsCustomization } from '@/lib/catalog/needs-customization';
import type { Cart } from '@/store/cart';
import type {
  ProductCustomizationDto,
  PublicCatalogCategoryDto,
  PublicCatalogDto,
  PublicCatalogProductDto,
} from '@/types/api';

/**
 * Task 16 del plan de `mobile-app-vitrina`: venta cruzada.
 *
 * Decisión de diseño (el brief no la resuelve, ver `task-16-brief.md`):
 * `suggestFor` sólo recibe el catálogo LIVIANO (`PublicCatalogProductDto`),
 * que no tiene `sizes`/`crusts`/`modifierGroups` — no hay forma de llamar a
 * `needsCustomization` (Task 13) para confirmar en código que la sugerencia
 * "no necesita personalización", porque esa función necesita el
 * `ProductCustomizationDto` completo de cada candidato (un pedido de red por
 * candidato, antes de poder descartarlo).
 *
 * En vez de eso, usamos una señal disponible en el catálogo liviano: la
 * categoría. Por convención real del negocio (seed del backend), las
 * categorías "Bebidas" y "Postres" son siempre de un toque (sin
 * personalización), mientras que "Pizzas" casi siempre la necesita. Esta
 * función:
 *
 *   1. Nunca sugiere un producto que ya está en el carrito.
 *   2. Nunca sugiere un producto de la(s) misma(s) categoría(s) que ya hay
 *      en el carrito (si el cliente agregó una pizza, no le sugerimos otra
 *      pizza — probablemente necesite personalización igual que la primera).
 *   3. Entre las categorías restantes, prioriza "Bebidas"/"Postres" por
 *      nombre si existen en el catálogo — son la convención real de
 *      productos "de un toque". Si el catálogo no tiene ninguna de esas dos
 *      (p. ej. un catálogo de test más chico), cae a cualquier otra
 *      categoría distinta a las del carrito.
 *
 * Esto es una aproximación razonable, no una garantía absoluta: si un
 * catálogo real violara la convención (una "Bebida" con tamaños), esta
 * función igual la sugeriría. Quien necesita certeza usa
 * `findOneTapSuggestion` (abajo), que confirma contra el detalle real.
 */
const SIMPLE_CATEGORY_NAMES = new Set(['Bebidas', 'Postres']);

function collectCartProductIds(cart: Cart): Set<string> {
  const ids = new Set<string>();
  for (const item of cart.items) {
    for (const half of item.halves) {
      ids.add(half.productId);
    }
  }
  return ids;
}

function collectCartCategoryIds(categories: PublicCatalogCategoryDto[], cartProductIds: Set<string>): Set<string> {
  const ids = new Set<string>();
  for (const category of categories) {
    if (category.products.some((product) => cartProductIds.has(product.id))) {
      ids.add(category.id);
    }
  }
  return ids;
}

export function suggestFor(
  cart: Cart,
  catalog: PublicCatalogDto,
  excludedProductIds: ReadonlySet<string> = new Set(),
): PublicCatalogProductDto | null {
  const cartProductIds = collectCartProductIds(cart);
  if (cartProductIds.size === 0) {
    // Carrito vacío: no hay ningún producto a partir del cual sugerir algo
    // "complementario" todavía.
    return null;
  }

  const cartCategoryIds = collectCartCategoryIds(catalog.categories, cartProductIds);
  const otherCategories = catalog.categories.filter((category) => !cartCategoryIds.has(category.id));

  const simpleCategories = otherCategories.filter((category) => SIMPLE_CATEGORY_NAMES.has(category.name));
  const candidateCategories = simpleCategories.length > 0 ? simpleCategories : otherCategories;

  for (const category of candidateCategories) {
    const candidate = category.products.find(
      (product) => !cartProductIds.has(product.id) && !excludedProductIds.has(product.id),
    );
    if (candidate) {
      return candidate;
    }
  }

  return null;
}

/** Cada intento cuesta un pedido de red: pasados éstos, mejor no sugerir nada. */
const MAX_SUGGESTION_LOOKUPS = 3;

/**
 * La sugerencia de `suggestFor`, confirmada: pide el detalle del candidato y
 * lo descarta si `needsCustomization`, porque la hoja lo agrega de un toque.
 * Es un extra: si algo falla, no hay sugerencia y nada más se entera.
 */
export async function findOneTapSuggestion(
  cart: Cart,
  catalog: PublicCatalogDto,
  loadProduct: (id: string) => Promise<ProductCustomizationDto>,
): Promise<{ product: PublicCatalogProductDto; detail: ProductCustomizationDto } | null> {
  const rejected = new Set<string>();
  while (rejected.size < MAX_SUGGESTION_LOOKUPS) {
    const product = suggestFor(cart, catalog, rejected);
    if (!product) {
      return null;
    }
    try {
      const detail = await loadProduct(product.id);
      if (!needsCustomization(detail)) {
        return { product, detail };
      }
    } catch {
      return null;
    }
    rejected.add(product.id);
  }
  return null;
}
