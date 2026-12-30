import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

/** Código de error de Postgres para violación de foreign key (ON DELETE sin CASCADE). */
const FK_VIOLATION = '23503';
/** Código de error de Postgres para violación de unique constraint. */
const UNIQUE_VIOLATION = '23505';

/**
 * Revisión de la ronda final (Minor 6): `product_ingredients.quantity` es
 * `numeric(10,3)`, así que el valor máximo representable es 9.999.999,999
 * (kg/unidades) → 9_999_999_999 en milésimas enteras. Sin este tope, una
 * cantidad fuera de rango llegaba a la base y el overflow salía como 500
 * crudo a mitad de la transacción, en vez de un 400 limpio desde la
 * validación.
 */
const MAX_RECIPE_QUANTITY_THOUSANDTHS = 9_999_999_999;

export interface PublicCatalogProductDto {
  id: string;
  name: string;
  description: string | null;
  imageThumbUrl: string | null;
  allowsHalves: boolean;
  fromPriceCents: number;
}

export interface PublicCatalogCategoryDto {
  id: string;
  name: string;
  products: PublicCatalogProductDto[];
}

export interface PublicComboItemDto {
  productName: string;
  sizeName: string;
  crustName: string;
  quantity: number;
}

export interface PublicComboDto {
  id: string;
  name: string;
  priceCents: number;
  items: PublicComboItemDto[];
}

export interface PublicCatalogDto {
  categories: PublicCatalogCategoryDto[];
  combos: PublicComboDto[];
}

export interface ProductCustomizationSizeDto {
  id: string;
  name: string;
  priceCents: number;
}

export interface SizePriceDto {
  sizeId: string;
  sizeName: string;
  priceCents: number;
}

export interface ProductCustomizationCrustDto {
  id: string;
  name: string;
  prices: Array<{ sizeId: string; sizeName: string; extraPriceCents: number }>;
}

export interface ProductCustomizationIngredientDto {
  id: string;
  name: string;
  perSize: Array<{ sizeId: string; removable: boolean }>;
}

export interface ProductCustomizationOptionRuleDto {
  conflictsWithOptionId: string | null;
  requiresOptionId: string | null;
}

export interface ProductCustomizationOptionDto {
  id: string;
  name: string;
  prices: SizePriceDto[];
  rules: ProductCustomizationOptionRuleDto[];
}

export interface ProductCustomizationModifierGroupDto {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: ProductCustomizationOptionDto[];
}

export interface ProductCustomizationDto {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  imageThumbUrl: string | null;
  allowsHalves: boolean;
  sizes: ProductCustomizationSizeDto[];
  crusts: ProductCustomizationCrustDto[];
  ingredients: ProductCustomizationIngredientDto[];
  modifierGroups: ProductCustomizationModifierGroupDto[];
}

// --- ABM de admin (Task 9) ---------------------------------------------

export interface AdminProductSizeInput {
  sizeId: string;
  basePriceCents: number;
  active?: boolean;
}

export interface CreateProductInput {
  categoryId: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  imageThumbUrl?: string | null;
  allowsHalves?: boolean;
  active?: boolean;
  sizes?: AdminProductSizeInput[];
  /**
   * Revisión de la ronda final (Critical 1): el dashboard ya manda
   * `ingredients` en el `POST` de alta (el editor muestra la sección de
   * receta también al crear), pero este campo faltaba en el DTO y el
   * backend lo ignoraba en silencio — el admin cargaba la receta, guardaba
   * sin error, y al reabrir el producto la receta no estaba. Misma forma
   * que en `UpdateProductInput`.
   */
  ingredients?: AdminProductIngredientInput[];
}

/**
 * Receta de un ingrediente en el body de `PATCH /admin/products/:id` (Task 4
 * del plan de receta de producto): una cantidad por cada tamaño donde
 * aplica. A diferencia de `AdminProductIngredientDto` (lectura) nunca trae
 * una fila `size_id is null` — ese atajo "genérico" sólo se puede cargar
 * hoy por seed/migración, nunca por este endpoint.
 */
export interface AdminProductIngredientInput {
  ingredientId: string;
  visibleToCustomer: boolean;
  quantities: Array<{ sizeId: string; quantityThousandths: number }>;
}

export interface UpdateProductInput {
  categoryId?: string;
  name?: string;
  description?: string | null;
  imageUrl?: string | null;
  imageThumbUrl?: string | null;
  allowsHalves?: boolean;
  active?: boolean;
  sizes?: AdminProductSizeInput[];
  ingredients?: AdminProductIngredientInput[];
}

export interface AdminProductDto {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  imageThumbUrl: string | null;
  allowsHalves: boolean;
  active: boolean;
  deletedAt: Date | null;
}

export interface ListProductsForAdminOptions {
  includeDeleted: boolean;
}

/**
 * Fila de `GET /admin/products` (Task 3 del plan de fundaciones del
 * dashboard). A diferencia de `PublicCatalogProductDto`, `active` y
 * `deletedAt` viajan explícitos: el admin necesita ver un producto pausado
 * o borrado, no sólo los vendibles — por eso `fromPriceCents` es `null`
 * (nunca `0`) cuando el producto no tiene ningún tamaño activo con precio,
 * en vez de excluirlo como hace el catálogo público.
 */
export interface AdminProductListItem {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  imageThumbUrl: string | null;
  active: boolean;
  deletedAt: string | null;
  fromPriceCents: number | null;
  activeSizeCount: number;
}

/**
 * Tamaño de `GET /admin/products/:id`. A diferencia del catálogo público,
 * `active` viaja explícito: el admin necesita ver un tamaño pausado para
 * poder reactivarlo.
 */
export interface AdminProductSizeDto {
  sizeId: string;
  sizeName: string;
  basePriceCents: number;
  active: boolean;
}

/**
 * Cantidad de un ingrediente para un tamaño activo puntual, ya resuelta
 * (genérica vs. puntual — ver `getProductForAdmin`). En milésimas enteras,
 * igual que `recipeFor` en `inventory.service.ts`.
 */
export interface AdminProductIngredientQuantityDto {
  sizeId: string;
  quantityThousandths: number;
}

/**
 * Receta de un ingrediente en `GET /admin/products/:id`: una entrada por
 * ingrediente, con una cantidad por cada tamaño activo del producto donde
 * se pudo resolver (puntual o genérica expandida).
 */
export interface AdminProductIngredientDto {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  visibleToCustomer: boolean;
  quantities: AdminProductIngredientQuantityDto[];
}

export interface AdminProductDetailDto extends AdminProductDto {
  sizes: AdminProductSizeDto[];
  ingredients: AdminProductIngredientDto[];
}

export interface CreateSizeInput {
  name: string;
  sortOrder?: number;
}

export interface UpdateSizeInput {
  name?: string;
  sortOrder?: number;
}

export interface AdminSizeDto {
  id: string;
  name: string;
  sortOrder: number;
}

export interface AdminCategoryDto {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface CreateCategoryInput {
  name: string;
  sortOrder?: number;
}

export interface UpdateCategoryInput {
  name?: string;
  sortOrder?: number;
  active?: boolean;
}

export interface CreateCrustInput {
  name: string;
}

export interface UpdateCrustInput {
  name?: string;
}

export interface AdminCrustDto {
  id: string;
  name: string;
}

export interface AdminCrustWithPricesDto {
  id: string;
  name: string;
  prices: Array<{ sizeId: string; extraPriceCents: number }>;
}

export interface CreateIngredientInput {
  name: string;
  unit: string;
  stockQuantity?: string;
  minStock?: string;
  costPerUnitCents: number;
}

export interface UpdateIngredientInput {
  name?: string;
  unit?: string;
  stockQuantity?: string;
  minStock?: string;
  costPerUnitCents?: number;
}

export interface AdminIngredientDto {
  id: string;
  name: string;
  unit: string;
  stockQuantity: string;
  minStock: string;
  costPerUnitCents: number;
}

/**
 * Forma liviana de un insumo para el selector de recetas del editor de
 * productos (Task 2 del plan de receta de producto). A diferencia de
 * `AdminIngredientDto` no expone stock/costo: el picker solo necesita
 * nombre y unidad.
 */
export interface AdminIngredientOptionDto {
  id: string;
  name: string;
  unit: string;
}

export interface CreateModifierGroupInput {
  productId?: string | null;
  name: string;
  minSelect: number;
  maxSelect: number;
}

export interface UpdateModifierGroupInput {
  productId?: string | null;
  name?: string;
  minSelect?: number;
  maxSelect?: number;
}

export interface AdminModifierGroupDto {
  id: string;
  productId: string | null;
  name: string;
  minSelect: number;
  maxSelect: number;
}

export interface CreateModifierOptionInput {
  modifierGroupId: string;
  name: string;
}

export interface UpdateModifierOptionInput {
  name?: string;
}

export interface AdminModifierOptionDto {
  id: string;
  modifierGroupId: string;
  name: string;
}

/**
 * Lecturas públicas (sin JWT) del catálogo.
 *
 * `getPublicCatalog` filtra `deleted_at IS NULL AND active = true` en
 * categorías/productos y `active = true` en `product_sizes`: un producto sin
 * ningún tamaño con precio activo no se lista, porque ofrecerlo llevaría al
 * cliente a una pantalla donde no puede elegir nada que pueda comprar.
 *
 * `getProductForCustomization` aplica el mismo filtro al producto: uno
 * borrado o inactivo responde 404, igual que uno que no existe. Es la
 * pantalla de compra, y `PricingService` rechaza esos productos de todos
 * modos; devolverlos acá dejaba al carrito de la app ofreciendo algo que el
 * pedido después no iba a aceptar. También filtra los tamaños inactivos.
 * Los pedidos históricos no dependen de esta lectura: guardan su propio
 * snapshot de nombres y precios.
 */
@Injectable()
export class CatalogService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getPublicCatalog(): Promise<PublicCatalogDto> {
    const rows: Array<{
      category_id: string;
      category_name: string;
      product_id: string;
      product_name: string;
      product_description: string | null;
      product_image_thumb_url: string | null;
      product_allows_halves: boolean;
      from_price_cents: number;
    }> = await this.dataSource.query(`
      select
        c.id as category_id,
        c.name as category_name,
        p.id as product_id,
        p.name as product_name,
        p.description as product_description,
        p.image_thumb_url as product_image_thumb_url,
        p.allows_halves as product_allows_halves,
        min(ps.base_price_cents) as from_price_cents
      from categories c
      join products p
        on p.category_id = c.id
        and p.deleted_at is null
        and p.active = true
      join product_sizes ps
        on ps.product_id = p.id
        and ps.active = true
      where c.active = true
      group by
        c.id, c.name, c.sort_order,
        p.id, p.name, p.description, p.image_thumb_url, p.allows_halves
      order by c.sort_order asc, c.name asc, p.name asc
    `);

    const categoriesById = new Map<string, PublicCatalogCategoryDto>();
    for (const row of rows) {
      let category = categoriesById.get(row.category_id);
      if (!category) {
        category = {
          id: row.category_id,
          name: row.category_name,
          products: [],
        };
        categoriesById.set(row.category_id, category);
      }
      category.products.push({
        id: row.product_id,
        name: row.product_name,
        description: row.product_description,
        imageThumbUrl: row.product_image_thumb_url,
        allowsHalves: row.product_allows_halves,
        fromPriceCents: Number(row.from_price_cents),
      });
    }

    const combos = await this.getPublicCombos();

    return { categories: Array.from(categoriesById.values()), combos };
  }

  /**
   * `GET /admin/products` (Task 3 del plan de fundaciones del dashboard,
   * `@Roles(ADMIN, STAFF)`): a diferencia de `getPublicCatalog`, acá NO se
   * filtra por `active` — un producto pausado sigue en la lista, con
   * `active: false`, porque si no quedaría invisible en toda interfaz
   * posible y nadie podría reactivarlo. `deleted_at` sí se filtra por
   * default (`includeDeleted: false`): un borrado lógico no es algo que el
   * admin quiera ver en el día a día, pero cuando lo pide explícitamente
   * (`includeDeleted: true`) viaja con `deletedAt` seteado, nunca como si
   * estuviera vivo — de ahí el `left join` contra `product_sizes` en vez
   * del `join` del catálogo público: un producto sin ningún tamaño activo
   * no debe desaparecer de este listado, debe aparecer con
   * `fromPriceCents: null` para que el admin lo note y lo arregle.
   */
  async listProductsForAdmin(
    options: ListProductsForAdminOptions,
  ): Promise<AdminProductListItem[]> {
    const rows: Array<{
      id: string;
      category_id: string;
      category_name: string;
      name: string;
      image_thumb_url: string | null;
      active: boolean;
      deleted_at: Date | null;
      from_price_cents: string | null;
      active_size_count: string;
    }> = await this.dataSource.query(
      `
      select
        p.id,
        p.category_id,
        c.name as category_name,
        p.name,
        p.image_thumb_url,
        p.active,
        p.deleted_at,
        prices.from_price_cents,
        coalesce(prices.active_size_count, 0) as active_size_count
      from products p
      join categories c on c.id = p.category_id
      left join (
        select product_id,
          min(base_price_cents) as from_price_cents,
          count(*) as active_size_count
        from product_sizes
        where active = true
        group by product_id
      ) prices on prices.product_id = p.id
      where ($1::boolean or p.deleted_at is null)
      order by c.sort_order asc, c.name asc, p.name asc
      `,
      [options.includeDeleted],
    );

    return rows.map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      categoryName: row.category_name,
      name: row.name,
      imageThumbUrl: row.image_thumb_url,
      active: row.active,
      deletedAt: row.deleted_at ? row.deleted_at.toISOString() : null,
      fromPriceCents:
        row.from_price_cents === null ? null : Number(row.from_price_cents),
      activeSizeCount: Number(row.active_size_count),
    }));
  }

  /**
   * Detalle de `GET /admin/products/:id`: el producto con TODOS sus
   * tamaños, incluidos los inactivos (`active: false`), que el catálogo
   * público esconde. No filtra por `ps.active` a propósito.
   */
  async getProductForAdmin(id: string): Promise<AdminProductDetailDto> {
    const product = await this.findProductRow(id);
    if (!product) {
      throw new NotFoundException(`Producto ${id} no encontrado`);
    }

    const sizeRows: Array<{
      size_id: string;
      size_name: string;
      base_price_cents: number;
      active: boolean;
    }> = await this.dataSource.query(
      `select s.id as size_id, s.name as size_name,
              ps.base_price_cents, ps.active
       from product_sizes ps
       join sizes s on s.id = ps.size_id
       where ps.product_id = $1
       order by s.sort_order asc`,
      [id],
    );

    const activeSizeIds = sizeRows
      .filter((row) => row.active)
      .map((row) => row.size_id);

    return {
      ...product,
      sizes: sizeRows.map((row) => ({
        sizeId: row.size_id,
        sizeName: row.size_name,
        basePriceCents: Number(row.base_price_cents),
        active: row.active,
      })),
      ingredients: await this.loadRecipeForAdmin(id, activeSizeIds),
    };
  }

  /**
   * Receta de `GET /admin/products/:id`: una entrada por ingrediente,
   * ordenada por `ingredientName asc` (orden que ya trae la query), con una
   * cantidad por cada tamaño ACTIVO del producto.
   *
   * La resolución genérica-vs-puntual es la misma que `recipeFor` en
   * `inventory.service.ts`: primero se cargan las filas con `size_id is
   * null` (aplican a todos los tamaños activos), después se pisan con las
   * filas puntuales de ese tamaño. Si ninguna de las dos existe para un
   * tamaño, ese tamaño se omite de `quantities` (no se inventa un 0).
   *
   * `visibleToCustomer` sale de cualquiera de las filas del ingrediente (la
   * UI las mantiene iguales entre sí); si filas legacy discrepan, gana
   * `true` sólo si lo es en TODAS (AND, no OR).
   */
  private async loadRecipeForAdmin(
    productId: string,
    activeSizeIds: string[],
  ): Promise<AdminProductIngredientDto[]> {
    const rows: Array<{
      size_id: string | null;
      ingredient_id: string;
      ingredient_name: string;
      unit: string;
      quantity: string;
      visible_to_customer: boolean;
    }> = await this.dataSource.query(
      `select pi.size_id, pi.ingredient_id, i.name as ingredient_name,
              i.unit, pi.quantity, pi.visible_to_customer
       from product_ingredients pi
       join ingredients i on i.id = pi.ingredient_id
       where pi.product_id = $1
       order by i.name asc`,
      [productId],
    );

    /** Única conversión de string decimal a número: milésimas enteras. */
    const toThousandths = (quantity: string): number =>
      Math.round(Number(quantity) * 1000);

    interface IngredientMeta {
      ingredientName: string;
      unit: string;
      visibleToCustomer: boolean;
    }
    // El orden de inserción de este Map sigue el de `rows` (ya viene
    // `order by i.name asc`), así que recorrerlo alcanza para cumplir el
    // orden pedido sin un sort adicional en JS.
    const metaByIngredient = new Map<string, IngredientMeta>();
    for (const row of rows) {
      const existing = metaByIngredient.get(row.ingredient_id);
      if (existing) {
        existing.visibleToCustomer =
          existing.visibleToCustomer && row.visible_to_customer;
      } else {
        metaByIngredient.set(row.ingredient_id, {
          ingredientName: row.ingredient_name,
          unit: row.unit,
          visibleToCustomer: row.visible_to_customer,
        });
      }
    }

    const quantitiesByIngredient = new Map<string, Map<string, number>>();
    const setQuantity = (
      ingredientId: string,
      sizeId: string,
      quantityThousandths: number,
    ): void => {
      let bySize = quantitiesByIngredient.get(ingredientId);
      if (!bySize) {
        bySize = new Map<string, number>();
        quantitiesByIngredient.set(ingredientId, bySize);
      }
      bySize.set(sizeId, quantityThousandths);
    };

    // 1º paso: las genéricas (`size_id is null`) expandidas a cada tamaño activo.
    for (const row of rows) {
      if (row.size_id !== null) {
        continue;
      }
      for (const sizeId of activeSizeIds) {
        setQuantity(row.ingredient_id, sizeId, toThousandths(row.quantity));
      }
    }
    // 2º paso: las puntuales pisan la genérica para ese tamaño puntual.
    for (const row of rows) {
      if (row.size_id === null || !activeSizeIds.includes(row.size_id)) {
        continue;
      }
      setQuantity(row.ingredient_id, row.size_id, toThousandths(row.quantity));
    }

    // Revisión de la ronda final (Important 3): un ingrediente cuyas filas
    // sólo aplican a un tamaño inactivo (o a una fila `size_id is null` que,
    // tras el 1er paso de arriba, no tenía ningún tamaño activo al cual
    // expandirse) llega hasta acá con `quantities: []`. Devolverlo así es una
    // fila "fantasma": el editor la muestra editable pero sin ninguna celda
    // que llenar, y `validateIngredientRows` la marca "obligatoria" para
    // cada tamaño activo — bloqueando CUALQUIER guardado futuro (incluso uno
    // que no toca la receta) hasta que el admin la vuelva a sacar a mano. Se
    // descarta acá, nunca en la base: las filas subyacentes (inactivas o
    // `size_id is null`) quedan intactas, igual que exige la Decisión 3;
    // sólo se las deja de ofrecer como fila editable cuando no hay ningún
    // tamaño activo al que aplicarían. Si el producto no tiene NINGÚN
    // tamaño activo (`activeSizeIds` vacío), no hay nada que bloquear —
    // ninguna celda es exigible — así que no se filtra nada en ese caso.
    return Array.from(metaByIngredient.entries())
      .map(([ingredientId, meta]) => {
        const bySize = quantitiesByIngredient.get(ingredientId);
        return {
          ingredientId,
          ingredientName: meta.ingredientName,
          unit: meta.unit,
          visibleToCustomer: meta.visibleToCustomer,
          quantities: activeSizeIds
            .filter((sizeId) => bySize?.has(sizeId))
            .map((sizeId) => ({
              sizeId,
              quantityThousandths: bySize!.get(sizeId)!,
            })),
        };
      })
      .filter(
        (entry) => activeSizeIds.length === 0 || entry.quantities.length > 0,
      );
  }

  /**
   * Combos activos con todos sus ítems resolubles (ningún producto borrado
   * o inactivo). A diferencia del `join` de categorías/productos de arriba
   * (que puede listar un producto con menos tamaños si alguno no está
   * activo), un combo con UN SOLO producto no disponible se excluye
   * COMPLETO: no tiene sentido ofrecer "2 pizzas + bebida" sin la bebida.
   * Por eso se compara la cantidad de ítems que sobrevivieron el `join`
   * contra el total real de `combo_items` de ese combo, en vez de confiar en
   * que el `join` ya filtró "lo que corresponde".
   */
  private async getPublicCombos(): Promise<PublicComboDto[]> {
    const totalRows: Array<{ combo_id: string; total: string }> =
      await this.dataSource.query(
        `select combo_id, count(*) as total from combo_items group by combo_id`,
      );
    const totalItemsByCombo = new Map(
      totalRows.map((row) => [row.combo_id, Number(row.total)]),
    );

    const rows: Array<{
      combo_id: string;
      combo_name: string;
      price_cents: number;
      product_name: string;
      size_name: string;
      crust_name: string;
      quantity: number;
    }> = await this.dataSource.query(`
      select
        c.id as combo_id, c.name as combo_name, c.price_cents,
        p.name as product_name, s.name as size_name, cr.name as crust_name,
        ci.quantity
      from combos c
      join combo_items ci on ci.combo_id = c.id
      join products p
        on p.id = ci.product_id
        and p.deleted_at is null
        and p.active = true
      join sizes s on s.id = ci.size_id
      join crusts cr on cr.id = ci.crust_id
      where c.active = true
      order by c.name asc, p.name asc, s.name asc
    `);

    const combosById = new Map<string, PublicComboDto>();
    for (const row of rows) {
      let combo = combosById.get(row.combo_id);
      if (!combo) {
        combo = {
          id: row.combo_id,
          name: row.combo_name,
          priceCents: Number(row.price_cents),
          items: [],
        };
        combosById.set(row.combo_id, combo);
      }
      combo.items.push({
        productName: row.product_name,
        sizeName: row.size_name,
        crustName: row.crust_name,
        quantity: Number(row.quantity),
      });
    }

    return Array.from(combosById.values()).filter(
      (combo) => combo.items.length === (totalItemsByCombo.get(combo.id) ?? 0),
    );
  }

  async getProductForCustomization(
    id: string,
  ): Promise<ProductCustomizationDto> {
    const [product] = await this.dataSource.query(
      `select id, name, description, image_url, image_thumb_url, allows_halves
       from products
       where id = $1 and active = true and deleted_at is null`,
      [id],
    );
    if (!product) {
      throw new NotFoundException(`Producto ${id} no encontrado`);
    }

    const sizeRows: Array<{
      size_id: string;
      size_name: string;
      base_price_cents: number;
    }> = await this.dataSource.query(
      `select s.id as size_id, s.name as size_name, ps.base_price_cents
       from product_sizes ps
       join sizes s on s.id = ps.size_id
       where ps.product_id = $1 and ps.active = true
       order by s.sort_order asc, s.name asc`,
      [id],
    );
    const activeSizeIds = sizeRows.map((row) => row.size_id);
    const sizes: ProductCustomizationSizeDto[] = sizeRows.map((row) => ({
      id: row.size_id,
      name: row.size_name,
      priceCents: Number(row.base_price_cents),
    }));

    const [crusts, ingredients, modifierGroups] = await Promise.all([
      this.loadCrusts(activeSizeIds),
      this.loadIngredients(id, activeSizeIds),
      this.loadModifierGroups(id, activeSizeIds),
    ]);

    return {
      id: product.id,
      name: product.name,
      description: product.description,
      imageUrl: product.image_url,
      imageThumbUrl: product.image_thumb_url,
      allowsHalves: product.allows_halves,
      sizes,
      crusts,
      ingredients,
      modifierGroups,
    };
  }

  /**
   * Masas con su recargo por tamaño. Solo se devuelven precios para los
   * tamaños activos del producto: una masa sin precio cargado para un
   * tamaño dado no se ofrece en ese tamaño.
   */
  private async loadCrusts(
    activeSizeIds: string[],
  ): Promise<ProductCustomizationCrustDto[]> {
    if (activeSizeIds.length === 0) {
      return [];
    }

    const rows: Array<{
      crust_id: string;
      crust_name: string;
      size_id: string;
      size_name: string;
      extra_price_cents: number;
    }> = await this.dataSource.query(
      `select
         cr.id as crust_id, cr.name as crust_name,
         s.id as size_id, s.name as size_name,
         cp.extra_price_cents
       from crust_prices cp
       join crusts cr on cr.id = cp.crust_id
       join sizes s on s.id = cp.size_id
       where cp.size_id = any($1)
       order by cr.name asc, s.sort_order asc`,
      [activeSizeIds],
    );

    const crustsById = new Map<string, ProductCustomizationCrustDto>();
    for (const row of rows) {
      let crust = crustsById.get(row.crust_id);
      if (!crust) {
        crust = { id: row.crust_id, name: row.crust_name, prices: [] };
        crustsById.set(row.crust_id, crust);
      }
      crust.prices.push({
        sizeId: row.size_id,
        sizeName: row.size_name,
        extraPriceCents: Number(row.extra_price_cents),
      });
    }
    return Array.from(crustsById.values());
  }

  /**
   * Ingredientes visibles de la receta, uno por ingrediente, con `perSize`
   * resuelto por tamaño activo (Task 4 de la rebanada de la app móvil).
   *
   * Revisión de la ronda final (Important 2): ANTES de aplicar el filtro de
   * visibilidad, cada fila se resuelve por el mismo patrón de OVERRIDE que
   * `recipeFor` (`inventory.service.ts`) y `loadRecipeForAdmin` usan: las
   * filas genéricas (`size_id is null`) expanden primero a cada tamaño
   * ACTIVO del producto, y después las filas puntuales de ese tamaño pisan
   * esa expansión. Filtrar `visible_to_customer = true` directamente sobre
   * las filas crudas (como hacía esta función antes) ignoraba ese override:
   * una fila activa recién escrita por `writeRecipe` con `visible_to_customer
   * = false` convivía con una fila legacy `size_id is null` del MISMO
   * insumo que había quedado en `true`, y esta función encontraba esa fila
   * vieja y seguía mostrando el insumo al cliente.
   *
   * Después de resolver, se agrupa por ingrediente (una entrada por
   * ingrediente) pero YA NO se colapsa a un solo `removable`: cada entrada
   * de `perSize` lleva el `removable` real resuelto para ese tamaño, sin
   * combinar por AND ni por OR. Un ingrediente sólo tiene entrada en
   * `perSize` para los tamaños activos donde, resuelto el override, quedó
   * visible al cliente.
   */
  private async loadIngredients(
    productId: string,
    activeSizeIds: string[],
  ): Promise<ProductCustomizationIngredientDto[]> {
    const rows: Array<{
      size_id: string | null;
      ingredient_id: string;
      ingredient_name: string;
      removable: boolean;
      visible_to_customer: boolean;
    }> = await this.dataSource.query(
      `select pi.size_id, i.id as ingredient_id, i.name as ingredient_name,
              pi.removable, pi.visible_to_customer
       from product_ingredients pi
       join ingredients i on i.id = pi.ingredient_id
       where pi.product_id = $1
       order by i.name asc`,
      [productId],
    );

    interface ResolvedRow {
      ingredientId: string;
      ingredientName: string;
      sizeId: string;
      removable: boolean;
      visibleToCustomer: boolean;
    }
    // Clave `${ingredientId}:${sizeId}` — una entrada por (ingrediente,
    // tamaño activo) resuelta por override, igual que `loadRecipeForAdmin`.
    const resolvedBySizeKey = new Map<string, ResolvedRow>();
    const setResolved = (row: (typeof rows)[number], sizeId: string): void => {
      resolvedBySizeKey.set(`${row.ingredient_id}:${sizeId}`, {
        ingredientId: row.ingredient_id,
        ingredientName: row.ingredient_name,
        sizeId,
        removable: row.removable,
        visibleToCustomer: row.visible_to_customer,
      });
    };

    // 1º paso: las genéricas (`size_id is null`) expandidas a cada tamaño activo.
    for (const row of rows) {
      if (row.size_id !== null) {
        continue;
      }
      for (const sizeId of activeSizeIds) {
        setResolved(row, sizeId);
      }
    }
    // 2º paso: las puntuales pisan la genérica para ese tamaño puntual.
    for (const row of rows) {
      if (row.size_id === null || !activeSizeIds.includes(row.size_id)) {
        continue;
      }
      setResolved(row, row.size_id);
    }

    const ingredientsById = new Map<string, ProductCustomizationIngredientDto>();
    for (const resolved of resolvedBySizeKey.values()) {
      if (!resolved.visibleToCustomer) {
        continue;
      }
      const existing = ingredientsById.get(resolved.ingredientId);
      if (existing) {
        existing.perSize.push({
          sizeId: resolved.sizeId,
          removable: resolved.removable,
        });
      } else {
        ingredientsById.set(resolved.ingredientId, {
          id: resolved.ingredientId,
          name: resolved.ingredientName,
          perSize: [{ sizeId: resolved.sizeId, removable: resolved.removable }],
        });
      }
    }
    return Array.from(ingredientsById.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  /**
   * Grupos de modificadores que aplican al producto: los propios
   * (`product_id` = este producto) y los globales (`product_id` nulo).
   * Los precios de cada opción se limitan a los tamaños activos del
   * producto por la misma razón que en `loadCrusts`.
   */
  private async loadModifierGroups(
    productId: string,
    activeSizeIds: string[],
  ): Promise<ProductCustomizationModifierGroupDto[]> {
    const groupRows: Array<{
      id: string;
      name: string;
      min_select: number;
      max_select: number;
    }> = await this.dataSource.query(
      `select id, name, min_select, max_select
       from modifier_groups
       where product_id = $1 or product_id is null
       order by name asc`,
      [productId],
    );
    if (groupRows.length === 0) {
      return [];
    }
    const groupIds = groupRows.map((row) => row.id);

    const optionRows: Array<{
      option_id: string;
      modifier_group_id: string;
      option_name: string;
    }> = await this.dataSource.query(
      `select mo.id as option_id, mo.modifier_group_id, mo.name as option_name
       from modifier_options mo
       where mo.modifier_group_id = any($1)
       order by mo.name asc`,
      [groupIds],
    );
    const optionIds = optionRows.map((row) => row.option_id);

    const [priceRows, ruleRows] = await Promise.all([
      optionIds.length === 0 || activeSizeIds.length === 0
        ? Promise.resolve<
            Array<{
              modifier_option_id: string;
              size_id: string;
              size_name: string;
              price_cents: number;
            }>
          >([])
        : this.dataSource.query(
            `select
               mop.modifier_option_id,
               s.id as size_id, s.name as size_name,
               mop.price_cents
             from modifier_option_prices mop
             join sizes s on s.id = mop.size_id
             where mop.modifier_option_id = any($1) and mop.size_id = any($2)
             order by s.sort_order asc`,
            [optionIds, activeSizeIds],
          ),
      optionIds.length === 0
        ? Promise.resolve<
            Array<{
              modifier_option_id: string;
              conflicts_with_option_id: string | null;
              requires_option_id: string | null;
            }>
          >([])
        : this.dataSource.query(
            `select modifier_option_id, conflicts_with_option_id, requires_option_id
             from option_rules
             where modifier_option_id = any($1)`,
            [optionIds],
          ),
    ]);

    const pricesByOption = new Map<string, SizePriceDto[]>();
    for (const row of priceRows) {
      const list = pricesByOption.get(row.modifier_option_id) ?? [];
      list.push({
        sizeId: row.size_id,
        sizeName: row.size_name,
        priceCents: Number(row.price_cents),
      });
      pricesByOption.set(row.modifier_option_id, list);
    }

    const rulesByOption = new Map<string, ProductCustomizationOptionRuleDto[]>();
    for (const row of ruleRows) {
      const list = rulesByOption.get(row.modifier_option_id) ?? [];
      list.push({
        conflictsWithOptionId: row.conflicts_with_option_id,
        requiresOptionId: row.requires_option_id,
      });
      rulesByOption.set(row.modifier_option_id, list);
    }

    const optionsByGroup = new Map<string, ProductCustomizationOptionDto[]>();
    for (const row of optionRows) {
      const list = optionsByGroup.get(row.modifier_group_id) ?? [];
      list.push({
        id: row.option_id,
        name: row.option_name,
        prices: pricesByOption.get(row.option_id) ?? [],
        rules: rulesByOption.get(row.option_id) ?? [],
      });
      optionsByGroup.set(row.modifier_group_id, list);
    }

    return groupRows.map((group) => ({
      id: group.id,
      name: group.name,
      minSelect: group.min_select,
      maxSelect: group.max_select,
      options: optionsByGroup.get(group.id) ?? [],
    }));
  }

  // --- ABM de admin (Task 9) ---------------------------------------------
  //
  // Reglas de autorización por rol (quién puede llamar cada método) viven
  // en `CatalogAdminController` vía `RolesGuard`/`@Roles`, no acá: el
  // servicio no conoce roles, solo ejecuta la operación una vez que el
  // controller ya decidió que el request puede pasar.
  //
  // `products.deleted_at` es borrado lógico (ver comentario en
  // `Product`); el resto de las entidades de este bloque (sizes, crusts,
  // ingredients, modifier groups/options) no tienen columna `deleted_at`
  // en el esquema de Task 7 — a diferencia de `products`, nada referencia
  // sus filas por snapshot histórico, así que un alta/baja acá es un
  // `DELETE` real, protegido por las FK (`ON DELETE` sin `CASCADE` en las
  // tablas que lo necesitan) en vez de un flag.

  private assertCents(value: unknown, field: string): void {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new BadRequestException(
        `${field} debe ser un entero en centavos`,
      );
    }
  }

  private async findProductRow(id: string): Promise<AdminProductDto | null> {
    const [row] = await this.dataSource.query(
      `select id, category_id, name, description, image_url, image_thumb_url,
              allows_halves, active, deleted_at
       from products
       where id = $1`,
      [id],
    );
    return row ? this.mapProductRow(row) : null;
  }

  private mapProductRow(row: {
    id: string;
    category_id: string;
    name: string;
    description: string | null;
    image_url: string | null;
    image_thumb_url: string | null;
    allows_halves: boolean;
    active: boolean;
    deleted_at: Date | null;
  }): AdminProductDto {
    return {
      id: row.id,
      categoryId: row.category_id,
      name: row.name,
      description: row.description,
      imageUrl: row.image_url,
      imageThumbUrl: row.image_thumb_url,
      allowsHalves: row.allows_halves,
      active: row.active,
      deletedAt: row.deleted_at,
    };
  }

  private async upsertProductSize(
    manager: EntityManager,
    productId: string,
    size: AdminProductSizeInput,
  ): Promise<void> {
    await manager.query(
      `insert into product_sizes (product_id, size_id, base_price_cents, active)
       values ($1, $2, $3, $4)
       on conflict (product_id, size_id) do update
         set base_price_cents = excluded.base_price_cents,
             active = excluded.active`,
      [productId, size.sizeId, size.basePriceCents, size.active ?? true],
    );
  }

  /**
   * Valida todos los precios por tamaño ANTES de escribir nada. Validar
   * recién al insertar cada fila dejaba, con un precio inválido a mitad de
   * la lista, un producto ya insertado en la base pero una respuesta 400 —
   * un reintento del cliente creía que no había pasado nada cuando en
   * realidad quedaba una fila huérfana.
   */
  private assertSizesCents(sizes: AdminProductSizeInput[] | undefined): void {
    for (const size of sizes ?? []) {
      this.assertCents(size.basePriceCents, 'sizes[].basePriceCents');
    }
  }

  /**
   * Valida la FORMA de cada cantidad (sin tocar la base) antes de abrir la
   * transacción, misma razón que `assertSizesCents`.
   *
   * Revisión de la ronda final (Minor 5 y 6): el spec ("Validación de
   * cantidad") pide mayor a 0, no sólo no negativo — `0` ya se rechaza del
   * lado del dashboard (`parseQuantityToThousandths`) pero el backend lo
   * dejaba pasar. También se acota el máximo representable por
   * `numeric(10,3)` (ver `MAX_RECIPE_QUANTITY_THOUSANDTHS`), para que un
   * valor fuera de rango dé 400 acá en vez de un overflow 500 en el INSERT.
   */
  private assertRecipeQuantities(
    ingredients: AdminProductIngredientInput[] | undefined,
  ): void {
    for (const ingredient of ingredients ?? []) {
      for (const quantity of ingredient.quantities) {
        if (
          typeof quantity.quantityThousandths !== 'number' ||
          !Number.isInteger(quantity.quantityThousandths) ||
          quantity.quantityThousandths <= 0 ||
          quantity.quantityThousandths > MAX_RECIPE_QUANTITY_THOUSANDTHS
        ) {
          throw new BadRequestException(
            `ingredients[].quantities[].quantityThousandths debe ser un entero mayor a 0 y hasta ${MAX_RECIPE_QUANTITY_THOUSANDTHS}`,
          );
        }
      }
    }
  }

  /**
   * Tamaños activos del producto DESPUÉS de aplicar los cambios de
   * `sizes` de este mismo PATCH (que puede llegar en el mismo body que
   * `ingredients`): un tamaño nuevo o reactivado en `sizes` ya cuenta como
   * activo acá, y uno desactivado deja de contar, aunque todavía no se haya
   * escrito nada en la base.
   */
  private async resolveActiveSizeIdsAfterPatch(
    productId: string,
    sizesInput: AdminProductSizeInput[] | undefined,
  ): Promise<string[]> {
    const currentRows: Array<{ size_id: string; active: boolean }> =
      await this.dataSource.query(
        `select size_id, active from product_sizes where product_id = $1`,
        [productId],
      );

    const activeById = new Map<string, boolean>();
    for (const row of currentRows) {
      activeById.set(row.size_id, row.active);
    }
    for (const size of sizesInput ?? []) {
      activeById.set(size.sizeId, size.active ?? true);
    }

    return Array.from(activeById.entries())
      .filter(([, active]) => active)
      .map(([sizeId]) => sizeId);
  }

  /**
   * Validación contra catálogo (Task 4): corre ANTES de abrir la
   * transacción, así un `ingredientId`/`sizeId` inválido o un par
   * duplicado da `BadRequestException` en vez de reventar el `INSERT` con
   * un 500 de FK/unique a mitad de la escritura.
   *
   * Fix de la ronda final (Finding 5): un insumo archivado es, en general,
   * id inexistente a los fines de esta validación (Task 1) — nunca se
   * puede agregar a una receta nueva. Pero un producto PAUSADO puede tener
   * un insumo de su receta archivado mientras seguía ahí (`archiveIngredient`
   * sólo bloquea si el producto está activo) y `ProductEditor` manda
   * SIEMPRE la receta completa, aunque el PATCH sólo cambie nombre/precio.
   * Sin esta excepción, ese PATCH quedaría bloqueado para siempre. `context`
   * deja pasar un insumo archivado puntual cuando YA estaba, sin cambios,
   * en la receta persistida de ESE producto, y el request no lo está
   * reactivando a la vez (eso lo frena `assertNoArchivedIngredientsInRecipe`,
   * que no se toca acá). Un insumo archivado que no estaba antes en la
   * receta (alta nueva) siempre se rechaza, pausado o no.
   */
  private async assertRecipeAgainstCatalog(
    ingredients: AdminProductIngredientInput[],
    activeSizeIds: string[],
    context?: { productId: string; allowPersistedArchived: boolean },
  ): Promise<void> {
    const ingredientIds = [...new Set(ingredients.map((i) => i.ingredientId))];
    if (ingredientIds.length > 0) {
      // Task 1 del plan de Stock: `deleted_at is null` acá hace que un
      // insumo archivado caiga, en principio, como id inexistente (400).
      const rows: Array<{ id: string }> = await this.dataSource.query(
        `select id from ingredients where id = any($1) and deleted_at is null`,
        [ingredientIds],
      );
      const existingIds = new Set(rows.map((row) => row.id));
      const missingIds = ingredientIds.filter((id) => !existingIds.has(id));

      if (missingIds.length > 0) {
        // De los faltantes, ¿cuáles existen mas están archivados? Esos se
        // distinguen de un id que no existe en absoluto (mensaje claro,
        // Finding 5) y, bajo `context`, pueden estar permitidos.
        const archivedRows: Array<{ id: string; name: string }> =
          await this.dataSource.query(
            `select id, name from ingredients where id = any($1) and deleted_at is not null`,
            [missingIds],
          );
        const archivedNameById = new Map(
          archivedRows.map((row) => [row.id, row.name]),
        );

        let persistedIngredientIds: Set<string> | null = null;
        if (context?.allowPersistedArchived) {
          const persistedRows: Array<{ ingredient_id: string }> =
            await this.dataSource.query(
              `select distinct ingredient_id from product_ingredients where product_id = $1`,
              [context.productId],
            );
          persistedIngredientIds = new Set(
            persistedRows.map((row) => row.ingredient_id),
          );
        }

        for (const ingredientId of missingIds) {
          const archivedName = archivedNameById.get(ingredientId);
          if (archivedName === undefined) {
            throw new BadRequestException(
              `El insumo ${ingredientId} no existe`,
            );
          }
          if (persistedIngredientIds?.has(ingredientId)) {
            continue;
          }
          throw new BadRequestException(
            `El insumo "${archivedName}" está archivado y no se puede agregar a la receta`,
          );
        }
      }
    }

    const seenPairs = new Set<string>();
    for (const ingredient of ingredients) {
      for (const quantity of ingredient.quantities) {
        if (!activeSizeIds.includes(quantity.sizeId)) {
          throw new BadRequestException(
            `El tamaño ${quantity.sizeId} no es un tamaño activo de este producto`,
          );
        }
        const pairKey = `${ingredient.ingredientId}:${quantity.sizeId}`;
        if (seenPairs.has(pairKey)) {
          throw new BadRequestException(
            `El insumo ${ingredient.ingredientId} está repetido para el tamaño ${quantity.sizeId}`,
          );
        }
        seenPairs.add(pairKey);
      }
    }
  }

  /**
   * Inversa de `toThousandths` (`loadRecipeForAdmin`/`inventory.service.ts`):
   * milésimas enteras a string `numeric(10,3)`, armada por slicing de
   * dígitos — nunca `/ 1000` en punto flotante, que para algunas milésimas
   * (p.ej. 29999) redondearía mal el string final.
   */
  private thousandthsToNumeric(quantityThousandths: number): string {
    const sign = quantityThousandths < 0 ? '-' : '';
    const digits = Math.abs(quantityThousandths).toString().padStart(4, '0');
    const integerPart = digits.slice(0, -3);
    const fractionalPart = digits.slice(-3);
    return `${sign}${integerPart}.${fractionalPart}`;
  }

  /**
   * Escritura de la receta (Task 4), dentro de la transacción de
   * `updateProduct`, después de que el bucle de `upsertProductSize` ya
   * aplicó los cambios de `sizes` de este mismo PATCH. Reemplaza la receta
   * de los tamaños ACTIVOS (post-PATCH): el `DELETE` sólo alcanza esas
   * filas — las de tamaños inactivos y las de `size_id is null` sobreviven
   * intactas porque nunca matchean `size_id = any(<activos>)`.
   *
   * `removable` de cada fila nueva se copia de la fila previa del mismo
   * `(ingredientId, sizeId)`; si no existía, de la fila `size_id is null`
   * de ese insumo; si tampoco, `false`. Por eso las filas existentes se
   * leen ANTES del `DELETE`, en la misma transacción.
   */
  private async writeRecipe(
    manager: EntityManager,
    productId: string,
    ingredients: AdminProductIngredientInput[],
  ): Promise<void> {
    const activeSizeRows: Array<{ size_id: string }> = await manager.query(
      `select size_id from product_sizes where product_id = $1 and active = true`,
      [productId],
    );
    const activeSizeIds = activeSizeRows.map((row) => row.size_id);

    const existingRows: Array<{
      size_id: string | null;
      ingredient_id: string;
      removable: boolean;
    }> = await manager.query(
      `select size_id, ingredient_id, removable
       from product_ingredients
       where product_id = $1`,
      [productId],
    );

    const removableByPair = new Map<string, boolean>();
    const removableByIngredientGeneric = new Map<string, boolean>();
    for (const row of existingRows) {
      if (row.size_id === null) {
        removableByIngredientGeneric.set(row.ingredient_id, row.removable);
      } else {
        removableByPair.set(`${row.ingredient_id}:${row.size_id}`, row.removable);
      }
    }

    if (activeSizeIds.length > 0) {
      await manager.query(
        `delete from product_ingredients where product_id = $1 and size_id = any($2)`,
        [productId, activeSizeIds],
      );
    }

    for (const ingredient of ingredients) {
      for (const quantity of ingredient.quantities) {
        const removable =
          removableByPair.get(`${ingredient.ingredientId}:${quantity.sizeId}`) ??
          removableByIngredientGeneric.get(ingredient.ingredientId) ??
          false;
        await manager.query(
          `insert into product_ingredients
             (product_id, size_id, ingredient_id, quantity, removable, visible_to_customer)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            productId,
            quantity.sizeId,
            ingredient.ingredientId,
            this.thousandthsToNumeric(quantity.quantityThousandths),
            removable,
            ingredient.visibleToCustomer,
          ],
        );
      }
    }

    // Revisión de la ronda final (Important 2): `visibleToCustomer` es una
    // propiedad del INGREDIENTE (spec Decisión 5), no de cada fila — pero el
    // DELETE+INSERT de arriba, a propósito (Decisión 3), sólo toca las filas
    // de los tamaños ACTIVOS. Sin este UPDATE, una fila legacy `size_id is
    // null` o de un tamaño inactivo del mismo insumo se quedaba con el
    // `visible_to_customer` viejo (`true` por default) aunque el admin
    // destildara "visible para el cliente" y guardara: `loadIngredients`
    // encontraba esa fila vieja en `true` y seguía mostrando el insumo al
    // cliente. Este UPDATE es intencionalmente incondicional en `size_id`
    // (toca null e inactivos también) porque sólo pisa el flag booleano —
    // nunca `quantity`/`removable`, y nunca borra ni inserta filas — así que
    // no entra en conflicto con el acotamiento del DELETE de la Decisión 3.
    for (const ingredient of ingredients) {
      await manager.query(
        `update product_ingredients
            set visible_to_customer = $1
          where product_id = $2 and ingredient_id = $3`,
        [ingredient.visibleToCustomer, productId, ingredient.ingredientId],
      );
    }
  }

  /**
   * `POST /admin/products` (sólo admin): alta de producto, con sus tamaños y
   * (Revisión Critical 1) su receta inicial. La validación de la receta corre
   * ANTES de abrir la transacción, misma razón que `updateProduct`: un
   * `ingredientId`/`sizeId` inválido tiene que dar 400 sin dejar un producto
   * huérfano insertado.
   *
   * A diferencia de `updateProduct` (que reemplaza una receta que puede ya
   * existir, preservando `removable` de filas previas), acá no hay nada
   * previo que preservar — es un alta. Por eso `assertRecipeAgainstCatalog`
   * valida contra los tamaños que EL MISMO body va a dejar activos
   * (`input.sizes`, no una consulta a la base: el producto todavía no existe)
   * y la escritura reusa `writeRecipe` tal cual: dentro de la transacción,
   * después de insertar los tamaños, su `DELETE` acotado a tamaños activos no
   * borra nada (no hay filas previas) y su `INSERT` carga la receta nueva.
   */
  async createProduct(input: CreateProductInput): Promise<AdminProductDto> {
    this.assertSizesCents(input.sizes);
    this.assertRecipeQuantities(input.ingredients);

    if (input.ingredients !== undefined) {
      const activeSizeIds = (input.sizes ?? [])
        .filter((size) => size.active ?? true)
        .map((size) => size.sizeId);
      await this.assertRecipeAgainstCatalog(input.ingredients, activeSizeIds);
    }

    return this.dataSource.transaction(async (manager) => {
      const [row] = await manager.query(
        `insert into products
           (category_id, name, description, image_url, image_thumb_url, allows_halves, active)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning id, category_id, name, description, image_url, image_thumb_url,
                   allows_halves, active, deleted_at`,
        [
          input.categoryId,
          input.name,
          input.description ?? null,
          input.imageUrl ?? null,
          input.imageThumbUrl ?? null,
          input.allowsHalves ?? false,
          input.active ?? true,
        ],
      );

      for (const size of input.sizes ?? []) {
        await this.upsertProductSize(manager, row.id, size);
      }

      if (input.ingredients !== undefined) {
        await this.writeRecipe(manager, row.id, input.ingredients);
      }

      return this.mapProductRow(row);
    });
  }

  /**
   * `PATCH /admin/products/:id` (solo admin): actualiza campos del producto
   * y/o sus precios por tamaño. No toca `active` vía este método para nada
   * relacionado a disponibilidad — eso es `setProductAvailability`, el único
   * camino admin+staff.
   */
  async updateProduct(
    id: string,
    input: UpdateProductInput,
  ): Promise<AdminProductDto> {
    this.assertSizesCents(input.sizes);
    this.assertRecipeQuantities(input.ingredients);

    const existing = await this.findProductRow(id);
    if (!existing) {
      throw new NotFoundException(`Producto ${id} no encontrado`);
    }

    // La guarda mira las filas persistidas de la receta, no la `ingredients`
    // entrante: un PATCH con `active: true` + una receta sin el insumo
    // archivado igual devuelve 409. Es intencional: hay que quitar el insumo
    // archivado en una request previa, antes de reactivar.
    if (input.active === true) {
      await this.assertNoArchivedIngredientsInRecipe(id);
    }

    if (input.ingredients !== undefined) {
      const activeSizeIds = await this.resolveActiveSizeIdsAfterPatch(
        id,
        input.sizes,
      );
      // Finding 5: sólo se perdona un insumo archivado ya persistido en la
      // receta cuando este mismo PATCH no está reactivando el producto —
      // reactivar con un insumo archivado en la receta ya lo frena arriba
      // `assertNoArchivedIngredientsInRecipe`, sin pasar por acá.
      await this.assertRecipeAgainstCatalog(input.ingredients, activeSizeIds, {
        productId: id,
        allowPersistedArchived: input.active !== true,
      });
    }

    await this.dataSource.transaction(async (manager) => {
      const sets: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      const set = (column: string, value: unknown): void => {
        sets.push(`${column} = $${idx++}`);
        values.push(value);
      };

      if (input.categoryId !== undefined) set('category_id', input.categoryId);
      if (input.name !== undefined) set('name', input.name);
      if (input.description !== undefined)
        set('description', input.description);
      if (input.imageUrl !== undefined) set('image_url', input.imageUrl);
      if (input.imageThumbUrl !== undefined)
        set('image_thumb_url', input.imageThumbUrl);
      if (input.allowsHalves !== undefined)
        set('allows_halves', input.allowsHalves);
      if (input.active !== undefined) set('active', input.active);

      if (sets.length > 0) {
        values.push(id);
        await manager.query(
          `update products set ${sets.join(', ')} where id = $${idx}`,
          values,
        );
      }

      for (const size of input.sizes ?? []) {
        await this.upsertProductSize(manager, id, size);
      }

      if (input.ingredients !== undefined) {
        await this.writeRecipe(manager, id, input.ingredients);
      }
    });

    const updated = await this.findProductRow(id);
    return updated!;
  }

  /**
   * `DELETE /admin/products/:id` (solo admin): borrado lógico. Nunca borra
   * la fila: los pedidos pasados la siguen referenciando.
   * Idempotente: si ya estaba borrado, no es un error.
   */
  async softDeleteProduct(id: string): Promise<void> {
    const existing = await this.findProductRow(id);
    if (!existing) {
      throw new NotFoundException(`Producto ${id} no encontrado`);
    }
    if (existing.deletedAt) {
      return;
    }
    await this.dataSource.query(
      `update products set deleted_at = now() where id = $1`,
      [id],
    );
  }

  /**
   * `PATCH /admin/products/:id/availability` (admin + staff): el único
   * endpoint de este archivo que staff puede llamar. Cocina puede marcar
   * "se acabó la mozzarella" (`active = false`) sin poder tocar precio ni
   * el resto del catálogo.
   */
  async setProductAvailability(id: string, active: boolean): Promise<void> {
    if (active) {
      await this.assertNoArchivedIngredientsInRecipe(id);
    }
    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
    // `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`). Hay que
    // desestructurar esa tupla; tomar `result.length` directamente siempre
    // da 2 (el tamaño de la tupla), nunca 0.
    const [rows]: [Array<{ id: string }>, number] = await this.dataSource.query(
      `update products set active = $2 where id = $1 returning id`,
      [id, active],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Producto ${id} no encontrado`);
    }
  }

  /**
   * Espejo de la guarda de `archiveIngredient`, desde el lado del producto:
   * reactivar un producto no puede volver a consumir un insumo archivado
   * sin que nadie lo decida. Llamar sólo cuando `active` pasa a `true`.
   */
  private async assertNoArchivedIngredientsInRecipe(
    productId: string,
  ): Promise<void> {
    const archivedRows: Array<{ name: string }> = await this.dataSource.query(
      `select distinct i.name
       from product_ingredients pi
       join ingredients i on i.id = pi.ingredient_id
       where pi.product_id = $1
         and i.deleted_at is not null
       order by i.name asc`,
      [productId],
    );
    if (archivedRows.length > 0) {
      const ingredientNames = archivedRows.map((row) => row.name).join(', ');
      throw new ConflictException(
        `El producto ${productId} tiene insumos archivados en su receta: ${ingredientNames}`,
      );
    }
  }

  // --- Sizes ---------------------------------------------------------

  /**
   * `GET /admin/categories`: TODAS las categorías, incluidas las inactivas,
   * para los selectores del editor de productos. Sin filtro de `active`.
   */
  async listCategoriesForAdmin(): Promise<AdminCategoryDto[]> {
    const rows: Array<{
      id: string;
      name: string;
      sort_order: number;
      active: boolean;
    }> = await this.dataSource.query(
      `select id, name, sort_order, active
       from categories
       order by sort_order asc, name asc`,
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: Number(row.sort_order),
      active: row.active,
    }));
  }

  async createCategory(input: CreateCategoryInput): Promise<AdminCategoryDto> {
    const [row] = await this.dataSource.query(
      `insert into categories (name, sort_order) values ($1, $2)
       returning id, name, sort_order, active`,
      [input.name, input.sortOrder ?? 0],
    );
    return {
      id: row.id,
      name: row.name,
      sortOrder: row.sort_order,
      active: row.active,
    };
  }

  async updateCategory(
    id: string,
    input: UpdateCategoryInput,
  ): Promise<AdminCategoryDto> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    if (input.name !== undefined) {
      sets.push(`name = $${idx++}`);
      values.push(input.name);
    }
    if (input.sortOrder !== undefined) {
      sets.push(`sort_order = $${idx++}`);
      values.push(input.sortOrder);
    }
    if (input.active !== undefined) {
      sets.push(`active = $${idx++}`);
      values.push(input.active);
    }
    if (sets.length === 0) {
      const [row] = await this.dataSource.query(
        `select id, name, sort_order, active from categories where id = $1`,
        [id],
      );
      if (!row) throw new NotFoundException(`Categoría ${id} no encontrada`);
      return {
        id: row.id,
        name: row.name,
        sortOrder: row.sort_order,
        active: row.active,
      };
    }
    values.push(id);
    // Misma salvedad que `updateSize`: `dataSource.query()` crudo envuelve
    // el resultado de `UPDATE` en `[rows, rowCount]`.
    const [rows]: [
      Array<{ id: string; name: string; sort_order: number; active: boolean }>,
      number,
    ] = await this.dataSource.query(
      `update categories set ${sets.join(', ')} where id = $${idx}
       returning id, name, sort_order, active`,
      values,
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Categoría ${id} no encontrada`);
    }
    return {
      id: rows[0].id,
      name: rows[0].name,
      sortOrder: rows[0].sort_order,
      active: rows[0].active,
    };
  }

  /**
   * Borrado real (sin `deleted_at` en `categories`): si la categoría está en
   * uso (`products.category_id`, sin `ON DELETE CASCADE`), Postgres rechaza
   * el `DELETE` con `23503` y `deleteById` lo traduce a 409. Por eso el
   * dashboard ofrece desactivar (`active: false`) como alternativa a borrar.
   */
  async deleteCategory(id: string): Promise<void> {
    await this.deleteById('categories', id, 'Categoría');
  }

  /**
   * `GET /admin/sizes`: TODOS los tamaños, para los selectores del editor
   * de productos. Sin filtro de ningún tipo.
   */
  async listSizesForAdmin(): Promise<AdminSizeDto[]> {
    const rows: Array<{ id: string; name: string; sort_order: number }> =
      await this.dataSource.query(
        `select id, name, sort_order
         from sizes
         order by sort_order asc, name asc`,
      );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      sortOrder: Number(row.sort_order),
    }));
  }

  /**
   * `GET /admin/ingredients`: TODOS los insumos vivos (Task 1 del plan de
   * Stock: `deleted_at is null`), para el selector de recetas del editor de
   * productos. Un insumo archivado no debe poder elegirse en una receta
   * nueva — ver `assertRecipeAgainstCatalog`, que también filtra.
   */
  async listIngredientsForAdmin(): Promise<AdminIngredientOptionDto[]> {
    const rows: Array<{ id: string; name: string; unit: string }> =
      await this.dataSource.query(
        `select id, name, unit
         from ingredients
         where deleted_at is null
         order by name asc`,
      );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      unit: row.unit,
    }));
  }

  async createSize(input: CreateSizeInput): Promise<AdminSizeDto> {
    const [row] = await this.dataSource.query(
      `insert into sizes (name, sort_order) values ($1, $2)
       returning id, name, sort_order`,
      [input.name, input.sortOrder ?? 0],
    );
    return { id: row.id, name: row.name, sortOrder: row.sort_order };
  }

  async updateSize(id: string, input: UpdateSizeInput): Promise<AdminSizeDto> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    if (input.name !== undefined) {
      sets.push(`name = $${idx++}`);
      values.push(input.name);
    }
    if (input.sortOrder !== undefined) {
      sets.push(`sort_order = $${idx++}`);
      values.push(input.sortOrder);
    }
    if (sets.length === 0) {
      const [row] = await this.dataSource.query(
        `select id, name, sort_order from sizes where id = $1`,
        [id],
      );
      if (!row) throw new NotFoundException(`Tamaño ${id} no encontrado`);
      return { id: row.id, name: row.name, sortOrder: row.sort_order };
    }
    values.push(id);
    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
    // `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`). Hay que
    // desestructurar esa tupla; tomar `rows[0]` sobre el resultado crudo da
    // la sub-lista de filas, no la primera fila.
    const [rows]: [
      Array<{ id: string; name: string; sort_order: number }>,
      number,
    ] = await this.dataSource.query(
      `update sizes set ${sets.join(', ')} where id = $${idx}
       returning id, name, sort_order`,
      values,
    );
    if (rows.length === 0) throw new NotFoundException(`Tamaño ${id} no encontrado`);
    return { id: rows[0].id, name: rows[0].name, sortOrder: rows[0].sort_order };
  }

  /**
   * Borrado real (sin `deleted_at` en `sizes`): si el tamaño está en uso
   * (`product_sizes`, `crust_prices`, etc., todas sin `ON DELETE CASCADE`
   * hacia `sizes`), Postgres rechaza el `DELETE` con `23503` y lo
   * traducimos a 409 en vez de dejar pasar un 500 crudo.
   */
  async deleteSize(id: string): Promise<void> {
    await this.deleteById('sizes', id, 'Tamaño');
  }

  // --- Crusts ----------------------------------------------------------

  /**
   * Todas las masas con su recargo por tamaño, para el admin. A diferencia de
   * `loadCrusts` (público, sólo tamaños activos del producto), acá entran
   * todas las masas: una sin filas en `crust_prices` sale con `prices: []`.
   */
  async listCrustsWithPrices(): Promise<AdminCrustWithPricesDto[]> {
    const rows: Array<{
      crust_id: string;
      crust_name: string;
      size_id: string | null;
      extra_price_cents: number | null;
    }> = await this.dataSource.query(
      `select cr.id as crust_id, cr.name as crust_name,
              cp.size_id, cp.extra_price_cents
       from crusts cr
       left join crust_prices cp on cp.crust_id = cr.id
       left join sizes s on s.id = cp.size_id
       order by cr.name asc, s.sort_order asc`,
    );

    const crustsById = new Map<string, AdminCrustWithPricesDto>();
    for (const row of rows) {
      let crust = crustsById.get(row.crust_id);
      if (!crust) {
        crust = { id: row.crust_id, name: row.crust_name, prices: [] };
        crustsById.set(row.crust_id, crust);
      }
      if (row.size_id !== null && row.extra_price_cents !== null) {
        crust.prices.push({
          sizeId: row.size_id,
          extraPriceCents: Number(row.extra_price_cents),
        });
      }
    }
    return Array.from(crustsById.values());
  }

  async createCrust(input: CreateCrustInput): Promise<AdminCrustDto> {
    const [row] = await this.dataSource.query(
      `insert into crusts (name) values ($1) returning id, name`,
      [input.name],
    );
    return { id: row.id, name: row.name };
  }

  async updateCrust(id: string, input: UpdateCrustInput): Promise<AdminCrustDto> {
    if (input.name === undefined) {
      const [row] = await this.dataSource.query(
        `select id, name from crusts where id = $1`,
        [id],
      );
      if (!row) throw new NotFoundException(`Masa ${id} no encontrada`);
      return row;
    }
    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
    // `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`). Hay que
    // desestructurar esa tupla; `const [row] = ...` sobre el resultado crudo
    // asigna la sub-lista de filas a `row`, no la primera fila.
    const [rows]: [Array<{ id: string; name: string }>, number] =
      await this.dataSource.query(
        `update crusts set name = $2 where id = $1 returning id, name`,
        [id, input.name],
      );
    if (rows.length === 0) throw new NotFoundException(`Masa ${id} no encontrada`);
    return rows[0];
  }

  async deleteCrust(id: string): Promise<void> {
    await this.deleteById('crusts', id, 'Masa');
  }

  /** `PUT /admin/crusts/:id/prices/:sizeId`: alta o reemplazo del extra por tamaño. */
  async setCrustPrice(
    crustId: string,
    sizeId: string,
    extraPriceCents: number,
  ): Promise<void> {
    this.assertCents(extraPriceCents, 'extraPriceCents');
    await this.dataSource.query(
      `insert into crust_prices (crust_id, size_id, extra_price_cents)
       values ($1, $2, $3)
       on conflict (crust_id, size_id) do update
         set extra_price_cents = excluded.extra_price_cents`,
      [crustId, sizeId, extraPriceCents],
    );
  }

  async deleteCrustPrice(crustId: string, sizeId: string): Promise<void> {
    await this.dataSource.query(
      `delete from crust_prices where crust_id = $1 and size_id = $2`,
      [crustId, sizeId],
    );
  }

  // --- Ingredients -------------------------------------------------------

  async createIngredient(
    input: CreateIngredientInput,
  ): Promise<AdminIngredientDto> {
    this.assertCents(input.costPerUnitCents, 'costPerUnitCents');
    const [row] = await this.dataSource.query(
      `insert into ingredients (name, unit, stock_quantity, min_stock, cost_per_unit_cents)
       values ($1, $2, $3, $4, $5)
       returning id, name, unit, stock_quantity, min_stock, cost_per_unit_cents`,
      [
        input.name,
        input.unit,
        input.stockQuantity ?? '0',
        input.minStock ?? '0',
        input.costPerUnitCents,
      ],
    );
    return this.mapIngredientRow(row);
  }

  /**
   * Fix de la ronda final (Finding 1): el candado de unidad del diseño
   * ("la unidad queda fija en la interfaz y en el backend" apenas el
   * insumo tiene movimientos o aparece en una receta) sólo vivía en el
   * `<select>` deshabilitado del dashboard — un PATCH crudo (o una sesión
   * del dashboard con datos desactualizados) podía reinterpretar todas las
   * cantidades guardadas bajo otra unidad sin que nada lo frenara acá.
   *
   * Mismo shape de consulta que `unitLocked` en
   * `inventory.service.ts#listIngredientsForStockScreen` (exists puro,
   * sin filtro de fecha/estado) — sólo corre cuando el PATCH manda una
   * unidad DISTINTA a la ya guardada: el editor del dashboard manda `unit`
   * en TODOS los PATCH, incluso sin cambios, así que bloquear el valor sin
   * cambios rompería cualquier edición de un insumo con la unidad
   * bloqueada.
   */
  private async assertUnitNotLocked(
    id: string,
    newUnit: string,
  ): Promise<void> {
    const [current]: Array<{ unit: string }> = await this.dataSource.query(
      `select unit from ingredients where id = $1`,
      [id],
    );
    if (!current || current.unit === newUnit) {
      return;
    }
    const [lockRow]: Array<{ locked: boolean }> = await this.dataSource.query(
      `select (
         exists(select 1 from stock_movements sm where sm.ingredient_id = $1)
         or exists(select 1 from product_ingredients pi where pi.ingredient_id = $1)
       ) as locked`,
      [id],
    );
    if (lockRow?.locked) {
      throw new ConflictException(
        `El insumo ${id} ya tiene movimientos o está en una receta: no se puede cambiar su unidad`,
      );
    }
  }

  async updateIngredient(
    id: string,
    input: UpdateIngredientInput,
  ): Promise<AdminIngredientDto> {
    if (input.costPerUnitCents !== undefined) {
      this.assertCents(input.costPerUnitCents, 'costPerUnitCents');
    }
    if (input.unit !== undefined) {
      await this.assertUnitNotLocked(id, input.unit);
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    const set = (column: string, value: unknown): void => {
      sets.push(`${column} = $${idx++}`);
      values.push(value);
    };
    if (input.name !== undefined) set('name', input.name);
    if (input.unit !== undefined) set('unit', input.unit);
    if (input.stockQuantity !== undefined)
      set('stock_quantity', input.stockQuantity);
    if (input.minStock !== undefined) set('min_stock', input.minStock);
    if (input.costPerUnitCents !== undefined)
      set('cost_per_unit_cents', input.costPerUnitCents);

    if (sets.length === 0) {
      const [row] = await this.dataSource.query(
        `select id, name, unit, stock_quantity, min_stock, cost_per_unit_cents
         from ingredients where id = $1`,
        [id],
      );
      if (!row) throw new NotFoundException(`Ingrediente ${id} no encontrado`);
      return this.mapIngredientRow(row);
    }
    values.push(id);
    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
    // `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`). Hay que
    // desestructurar esa tupla; tomar `rows[0]` sobre el resultado crudo da
    // la sub-lista de filas, no la primera fila.
    const [rows]: [
      Array<{
        id: string;
        name: string;
        unit: string;
        stock_quantity: string;
        min_stock: string;
        cost_per_unit_cents: number;
      }>,
      number,
    ] = await this.dataSource.query(
      `update ingredients set ${sets.join(', ')} where id = $${idx}
       returning id, name, unit, stock_quantity, min_stock, cost_per_unit_cents`,
      values,
    );
    if (rows.length === 0)
      throw new NotFoundException(`Ingrediente ${id} no encontrado`);
    return this.mapIngredientRow(rows[0]);
  }

  async deleteIngredient(id: string): Promise<void> {
    await this.deleteById('ingredients', id, 'Ingrediente');
  }

  /**
   * `POST /admin/ingredients/:id/archive` (Task 2 del plan de Stock): a
   * diferencia de `deleteIngredient` (borrado real, bloqueado por la FK de
   * `product_ingredients` apenas el insumo esté en CUALQUIER receta, viva o
   * no), este es el borrado lógico que el plan pide para el día a día del
   * dashboard de Stock — bloquea sólo si el insumo sigue en la receta de un
   * producto que de verdad se puede vender hoy.
   *
   * "Producto activo" es exactamente `active = true and deleted_at is
   * null` (Decisión del diseño): un producto meramente pausado
   * (`active = false`, p.ej. "se acabó la mozzarella") o borrado no bloquea
   * el archivado — ese es justo el caso que el plan quiere permitir, porque
   * ya no hay forma de que ese producto se cobre con este insumo adentro.
   * El 404 de "no encontrado" / "ya estaba archivado" sigue el mismo patrón
   * que `deleteById`: el `UPDATE ... where deleted_at is null` sólo afecta
   * filas vivas, así que 0 filas afectadas cubre ambos casos.
   */
  async archiveIngredient(id: string): Promise<void> {
    const activeProductRows: Array<{ name: string }> =
      await this.dataSource.query(
        `select distinct p.name
         from product_ingredients pi
         join products p on p.id = pi.product_id
         where pi.ingredient_id = $1
           and p.active = true
           and p.deleted_at is null
         order by p.name asc`,
        [id],
      );
    if (activeProductRows.length > 0) {
      const productNames = activeProductRows.map((row) => row.name).join(', ');
      throw new ConflictException(
        `El insumo ${id} está en la receta de productos activos: ${productNames}`,
      );
    }

    const [rows]: [Array<{ id: string }>, number] = await this.dataSource.query(
      `update ingredients set deleted_at = now()
       where id = $1 and deleted_at is null
       returning id`,
      [id],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Ingrediente ${id} no encontrado`);
    }
  }

  /**
   * `POST /admin/ingredients/:id/restore`: inversa de `archiveIngredient`.
   * Sin chequeo de conflicto propio — re-habilitar el consumo de este
   * insumo en recetas que lo tenían es responsabilidad del lado del
   * producto (Task 3 del plan de Stock), no de este endpoint.
   */
  async restoreIngredient(id: string): Promise<void> {
    const [rows]: [Array<{ id: string }>, number] = await this.dataSource.query(
      `update ingredients set deleted_at = null
       where id = $1 and deleted_at is not null
       returning id`,
      [id],
    );
    if (rows.length === 0) {
      throw new NotFoundException(`Ingrediente ${id} no encontrado`);
    }
  }

  private mapIngredientRow(row: {
    id: string;
    name: string;
    unit: string;
    stock_quantity: string;
    min_stock: string;
    cost_per_unit_cents: number;
  }): AdminIngredientDto {
    return {
      id: row.id,
      name: row.name,
      unit: row.unit,
      stockQuantity: row.stock_quantity,
      minStock: row.min_stock,
      costPerUnitCents: Number(row.cost_per_unit_cents),
    };
  }

  // --- Modifier groups / options ------------------------------------------

  async createModifierGroup(
    input: CreateModifierGroupInput,
  ): Promise<AdminModifierGroupDto> {
    const [row] = await this.dataSource.query(
      `insert into modifier_groups (product_id, name, min_select, max_select)
       values ($1, $2, $3, $4)
       returning id, product_id, name, min_select, max_select`,
      [input.productId ?? null, input.name, input.minSelect, input.maxSelect],
    );
    return this.mapModifierGroupRow(row);
  }

  async updateModifierGroup(
    id: string,
    input: UpdateModifierGroupInput,
  ): Promise<AdminModifierGroupDto> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    const set = (column: string, value: unknown): void => {
      sets.push(`${column} = $${idx++}`);
      values.push(value);
    };
    if (input.productId !== undefined) set('product_id', input.productId);
    if (input.name !== undefined) set('name', input.name);
    if (input.minSelect !== undefined) set('min_select', input.minSelect);
    if (input.maxSelect !== undefined) set('max_select', input.maxSelect);

    if (sets.length === 0) {
      const [row] = await this.dataSource.query(
        `select id, product_id, name, min_select, max_select
         from modifier_groups where id = $1`,
        [id],
      );
      if (!row) throw new NotFoundException(`Grupo ${id} no encontrado`);
      return this.mapModifierGroupRow(row);
    }
    values.push(id);
    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
    // `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`). Hay que
    // desestructurar esa tupla; tomar `rows[0]` sobre el resultado crudo da
    // la sub-lista de filas, no la primera fila.
    const [rows]: [
      Array<{
        id: string;
        product_id: string | null;
        name: string;
        min_select: number;
        max_select: number;
      }>,
      number,
    ] = await this.dataSource.query(
      `update modifier_groups set ${sets.join(', ')} where id = $${idx}
       returning id, product_id, name, min_select, max_select`,
      values,
    );
    if (rows.length === 0) throw new NotFoundException(`Grupo ${id} no encontrado`);
    return this.mapModifierGroupRow(rows[0]);
  }

  async deleteModifierGroup(id: string): Promise<void> {
    await this.deleteById('modifier_groups', id, 'Grupo de modificadores');
  }

  private mapModifierGroupRow(row: {
    id: string;
    product_id: string | null;
    name: string;
    min_select: number;
    max_select: number;
  }): AdminModifierGroupDto {
    return {
      id: row.id,
      productId: row.product_id,
      name: row.name,
      minSelect: row.min_select,
      maxSelect: row.max_select,
    };
  }

  async createModifierOption(
    input: CreateModifierOptionInput,
  ): Promise<AdminModifierOptionDto> {
    const [row] = await this.dataSource.query(
      `insert into modifier_options (modifier_group_id, name)
       values ($1, $2)
       returning id, modifier_group_id, name`,
      [input.modifierGroupId, input.name],
    );
    return {
      id: row.id,
      modifierGroupId: row.modifier_group_id,
      name: row.name,
    };
  }

  async updateModifierOption(
    id: string,
    input: UpdateModifierOptionInput,
  ): Promise<AdminModifierOptionDto> {
    if (input.name === undefined) {
      const [row] = await this.dataSource.query(
        `select id, modifier_group_id, name from modifier_options where id = $1`,
        [id],
      );
      if (!row) throw new NotFoundException(`Opción ${id} no encontrada`);
      return {
        id: row.id,
        modifierGroupId: row.modifier_group_id,
        name: row.name,
      };
    }
    // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
    // filas directamente), el driver de Postgres de TypeORM envuelve el
    // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
    // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
    // `case "UPDATE": result.raw = [raw.rows, raw.rowCount]`). Hay que
    // desestructurar esa tupla; `const [row] = ...` sobre el resultado crudo
    // asigna la sub-lista de filas (siempre truthy, aunque esté vacía) a
    // `row`, por lo que `!row` nunca detecta el caso "no encontrado".
    const [rows]: [
      Array<{ id: string; modifier_group_id: string; name: string }>,
      number,
    ] = await this.dataSource.query(
      `update modifier_options set name = $2 where id = $1
       returning id, modifier_group_id, name`,
      [id, input.name],
    );
    if (rows.length === 0)
      throw new NotFoundException(`Opción ${id} no encontrada`);
    return {
      id: rows[0].id,
      modifierGroupId: rows[0].modifier_group_id,
      name: rows[0].name,
    };
  }

  async deleteModifierOption(id: string): Promise<void> {
    await this.deleteById('modifier_options', id, 'Opción de modificador');
  }

  /** `PUT /admin/modifier-options/:id/prices/:sizeId`: alta o reemplazo del precio por tamaño. */
  async setModifierOptionPrice(
    modifierOptionId: string,
    sizeId: string,
    priceCents: number,
  ): Promise<void> {
    this.assertCents(priceCents, 'priceCents');
    await this.dataSource.query(
      `insert into modifier_option_prices (modifier_option_id, size_id, price_cents)
       values ($1, $2, $3)
       on conflict (modifier_option_id, size_id) do update
         set price_cents = excluded.price_cents`,
      [modifierOptionId, sizeId, priceCents],
    );
  }

  async deleteModifierOptionPrice(
    modifierOptionId: string,
    sizeId: string,
  ): Promise<void> {
    await this.dataSource.query(
      `delete from modifier_option_prices where modifier_option_id = $1 and size_id = $2`,
      [modifierOptionId, sizeId],
    );
  }

  /**
   * `DELETE` genérico para las entidades de este bloque que no tienen
   * borrado lógico. Traduce una violación de FK (`23503`, la fila está en
   * uso por otra tabla) a 409 en vez de un 500 crudo, y un id inexistente a
   * 404.
   */
  private async deleteById(
    table: string,
    id: string,
    label: string,
  ): Promise<void> {
    try {
      // IMPORTANTE: a diferencia de `INSERT ... RETURNING` (que devuelve las
      // filas directamente), el driver de Postgres de TypeORM envuelve el
      // resultado de `UPDATE`/`DELETE` en una tupla `[rows, rowCount]` cuando
      // se llama `dataSource.query()` crudo (ver `PostgresQueryRunner.query()`:
      // `case "DELETE": result.raw = [raw.rows, raw.rowCount]`). Hay que
      // desestructurar esa tupla; `result.length` sobre el resultado crudo
      // siempre da 2 (el tamaño de la tupla), nunca 0, así que un id
      // inexistente nunca tiraba 404.
      const [rows]: [Array<{ id: string }>, number] = await this.dataSource.query(
        `delete from ${table} where id = $1 returning id`,
        [id],
      );
      if (rows.length === 0) {
        throw new NotFoundException(`${label} ${id} no encontrado`);
      }
    } catch (error) {
      const code =
        (error as { code?: string; driverError?: { code?: string } })
          ?.driverError?.code ??
        (error as { code?: string })?.code;
      if (code === FK_VIOLATION) {
        throw new ConflictException(
          `${label} ${id} está en uso y no se puede borrar`,
        );
      }
      if (code === UNIQUE_VIOLATION) {
        throw new ConflictException(`${label} ${id} ya existe`);
      }
      throw error;
    }
  }
}
