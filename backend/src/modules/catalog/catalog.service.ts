import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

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

export interface PublicCatalogDto {
  categories: PublicCatalogCategoryDto[];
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
  sizeId: string | null;
  removable: boolean;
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

/**
 * Lecturas públicas (sin JWT) del catálogo.
 *
 * `getPublicCatalog` filtra `deleted_at IS NULL AND active = true` en
 * categorías/productos y `active = true` en `product_sizes`: un producto sin
 * ningún tamaño con precio activo no se lista, porque ofrecerlo llevaría al
 * cliente a una pantalla donde no puede elegir nada que pueda comprar.
 *
 * `getProductForCustomization` NO filtra `deleted_at`: pedidos históricos y
 * links viejos necesitan poder seguir resolviendo un producto borrado
 * lógicamente por id. Sí filtra los tamaños/opciones inactivos de lo que
 * devuelve, para no ofrecer algo que ya no está a la venta.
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

    return { categories: Array.from(categoriesById.values()) };
  }

  async getProductForCustomization(
    id: string,
  ): Promise<ProductCustomizationDto> {
    const [product] = await this.dataSource.query(
      `select id, name, description, image_url, image_thumb_url, allows_halves
       from products
       where id = $1`,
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
   * Ingredientes base de la receta. `size_id` nulo aplica a todos los
   * tamaños; una fila ligada a un tamaño inactivo del producto se excluye.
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
    }> = await this.dataSource.query(
      `select pi.size_id, i.id as ingredient_id, i.name as ingredient_name, pi.removable
       from product_ingredients pi
       join ingredients i on i.id = pi.ingredient_id
       where pi.product_id = $1
         and (pi.size_id is null or pi.size_id = any($2))
       order by i.name asc`,
      [productId, activeSizeIds],
    );
    return rows.map((row) => ({
      id: row.ingredient_id,
      name: row.ingredient_name,
      sizeId: row.size_id,
      removable: row.removable,
    }));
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
}
