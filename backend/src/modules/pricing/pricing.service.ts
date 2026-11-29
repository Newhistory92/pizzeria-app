import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface PriceHalfInput {
  productId: string;
  removedIngredientIds?: string[];
  addedOptionIds?: string[];
}

export interface PriceItemInput {
  sizeId: string;
  crustId: string;
  quantity: number;
  halves: PriceHalfInput[]; // 1 = pizza entera, 2 = mitad y mitad
}

export interface PriceOrderInput {
  items: PriceItemInput[];
  deliveryFeeCents: number;
  discountTotalCents?: number; // MVP: siempre 0
}

export interface PricedModifier {
  kind: 'add' | 'remove';
  optionId: string | null; // null en un 'remove'
  ingredientId: string | null; // null en un 'add'
  nameSnapshot: string;
  priceCents: number; // 0 en un 'remove'
}

export interface PricedHalf {
  half: 'full' | 'left' | 'right';
  productId: string;
  productNameSnapshot: string;
  priceCents: number; // base del tamaño para ESE producto
  modifiers: PricedModifier[];
}

export interface PricedItem {
  sizeId: string;
  sizeNameSnapshot: string;
  crustId: string;
  crustNameSnapshot: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  halves: PricedHalf[];
}

export interface PricedOrder {
  items: PricedItem[];
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
}

interface ProductRow {
  id: string;
  name: string;
  allows_halves: boolean;
  active: boolean;
  deleted_at: Date | null;
}

interface ProductSizeRow {
  product_id: string;
  base_price_cents: number;
}

interface ProductIngredientRow {
  product_id: string;
  ingredient_id: string;
  ingredient_name: string;
  size_id: string | null;
  removable: boolean;
}

interface ModifierGroupRow {
  id: string;
  product_id: string | null;
  min_select: number;
  max_select: number;
}

interface ModifierOptionRow {
  option_id: string;
  modifier_group_id: string;
  option_name: string;
}

interface ModifierOptionPriceRow {
  modifier_option_id: string;
  price_cents: number;
}

interface OptionRuleRow {
  modifier_option_id: string;
  conflicts_with_option_id: string | null;
  requires_option_id: string | null;
}

/** Mapea el número de mitades de un ítem a las etiquetas que usa `PricedHalf`. */
const HALF_LABELS: Record<number, Array<'full' | 'left' | 'right'>> = {
  1: ['full'],
  2: ['left', 'right'],
};

/**
 * Motor de precios: una de las tres áreas de test "no negociables" del
 * diseño (junto con idempotencia de webhook y reembolsos — Tasks
 * posteriores) porque un bug acá se traduce directo en plata perdida o
 * cobrada de más.
 *
 * `priceOrder` nunca confía en un precio mandado por el cliente: todo precio
 * sale de una consulta fresca al catálogo en el momento de cotizar. Por
 * ítem (no por mitad) se hace una sola tanda de consultas agrupadas —mismo
 * patrón que `CatalogService.loadCrusts/loadIngredients/loadModifierGroups`
 * (SQL crudo vía `dataSource.query`, filas snake_case mapeadas a DTOs
 * camelCase)— y la validación de cada mitad se resuelve en memoria contra
 * esos resultados ya cargados.
 *
 * Fórmula (fijada por el diseño: "se cobra el precio de la mitad más cara,
 * no el promedio"; "los extras de cada mitad se suman por separado"):
 *
 *   unitPriceCents = max(halves.priceCents)
 *                  + crust_prices.extra_price_cents(crustId, sizeId)
 *                  + Σ todas las mitades Σ sus addedOptionIds → precio por tamaño
 *   lineTotalCents = unitPriceCents * quantity
 *   subtotalCents  = Σ lineTotalCents
 *   totalCents     = subtotalCents + deliveryFeeCents - discountTotalCents
 */
@Injectable()
export class PricingService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async priceOrder(input: PriceOrderInput): Promise<PricedOrder> {
    // Final review, Critical 1 (defensa en profundidad): el controller ya
    // rechaza un `quotedDeliveryFeeCents` negativo, pero este motor no confía
    // en que todo caller haya validado — un envío o un descuento negativo
    // alteraría el total en contra del local sin que nada más lo note.
    const isNonNegativeInteger = (value: number): boolean =>
      Number.isInteger(value) && value >= 0;
    if (!isNonNegativeInteger(input.deliveryFeeCents)) {
      throw new BadRequestException(
        'El costo de envío debe ser un entero no negativo en centavos',
      );
    }
    if (
      input.discountTotalCents !== undefined &&
      !isNonNegativeInteger(input.discountTotalCents)
    ) {
      throw new BadRequestException(
        'El descuento debe ser un entero no negativo en centavos',
      );
    }

    const items: PricedItem[] = [];
    let subtotalCents = 0;
    for (const item of input.items) {
      const priced = await this.priceItem(item);
      items.push(priced);
      subtotalCents += priced.lineTotalCents;
    }

    const deliveryFeeCents = input.deliveryFeeCents;
    const discountTotalCents = input.discountTotalCents ?? 0;
    const totalCents = subtotalCents + deliveryFeeCents - discountTotalCents;
    if (totalCents < 0) {
      throw new BadRequestException('El total del pedido no puede ser negativo');
    }

    return {
      items,
      subtotalCents,
      deliveryFeeCents,
      discountTotalCents,
      totalCents,
    };
  }

  private async priceItem(item: PriceItemInput): Promise<PricedItem> {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new BadRequestException(
        'La cantidad debe ser un número entero mayor a cero',
      );
    }

    const labels = HALF_LABELS[item.halves.length];
    if (!labels) {
      throw new BadRequestException(
        'Cada ítem del pedido debe tener una o dos mitades',
      );
    }

    // --- Productos: una sola consulta para todos los productos del ítem ---
    const productIds = [...new Set(item.halves.map((h) => h.productId))];
    const productRows: ProductRow[] = await this.dataSource.query(
      `select id, name, allows_halves, active, deleted_at
       from products
       where id = any($1)`,
      [productIds],
    );
    const productById = new Map(productRows.map((row) => [row.id, row]));

    for (const half of item.halves) {
      const product = productById.get(half.productId);
      if (!product || product.deleted_at !== null || !product.active) {
        throw new BadRequestException(
          `Producto no disponible (id ${half.productId})`,
        );
      }
    }

    if (item.halves.length === 2) {
      for (const half of item.halves) {
        const product = productById.get(half.productId)!;
        if (!product.allows_halves) {
          throw new BadRequestException(
            `${product.name} no admite pedirse por mitades`,
          );
        }
      }
    }

    // --- Precio base por tamaño, para todos los productos del ítem ---
    const sizeRows: ProductSizeRow[] = await this.dataSource.query(
      `select product_id, base_price_cents
       from product_sizes
       where size_id = $1 and product_id = any($2) and active = true`,
      [item.sizeId, productIds],
    );
    const basePriceByProduct = new Map(
      sizeRows.map((row) => [row.product_id, Number(row.base_price_cents)]),
    );
    for (const productId of productIds) {
      if (!basePriceByProduct.has(productId)) {
        throw new BadRequestException(
          'No hay precio activo para el tamaño elegido en uno de los productos',
        );
      }
    }

    const [sizeRow] = await this.dataSource.query(
      `select name from sizes where id = $1`,
      [item.sizeId],
    );
    if (!sizeRow) {
      throw new BadRequestException('Tamaño no encontrado');
    }

    // --- Recargo de la masa para este tamaño ---
    const [crustPriceRow]: Array<{ extra_price_cents: number }> =
      await this.dataSource.query(
        `select extra_price_cents
         from crust_prices
         where crust_id = $1 and size_id = $2`,
        [item.crustId, item.sizeId],
      );
    if (!crustPriceRow) {
      throw new BadRequestException(
        'No hay precio de la masa elegida para este tamaño',
      );
    }
    const crustExtraCents = Number(crustPriceRow.extra_price_cents);

    const [crustRow] = await this.dataSource.query(
      `select name from crusts where id = $1`,
      [item.crustId],
    );

    // --- Ingredientes y grupos/opciones de modificadores: agrupados por ítem ---
    const [ingredientRows, groupRows]: [
      ProductIngredientRow[],
      ModifierGroupRow[],
    ] = await Promise.all([
      this.dataSource.query(
        `select pi.product_id, pi.ingredient_id, i.name as ingredient_name,
                pi.size_id, pi.removable
         from product_ingredients pi
         join ingredients i on i.id = pi.ingredient_id
         where pi.product_id = any($1)`,
        [productIds],
      ),
      this.dataSource.query(
        `select id, product_id, min_select, max_select
         from modifier_groups
         where product_id = any($1) or product_id is null`,
        [productIds],
      ),
    ]);

    const groupIds = groupRows.map((g) => g.id);
    const optionRows: ModifierOptionRow[] =
      groupIds.length === 0
        ? []
        : await this.dataSource.query(
            `select mo.id as option_id, mo.modifier_group_id, mo.name as option_name
             from modifier_options mo
             where mo.modifier_group_id = any($1)`,
            [groupIds],
          );
    const optionById = new Map(
      optionRows.map((row) => [
        row.option_id,
        { groupId: row.modifier_group_id, name: row.option_name },
      ]),
    );
    const optionIds = optionRows.map((row) => row.option_id);

    const [priceRows, ruleRows]: [ModifierOptionPriceRow[], OptionRuleRow[]] =
      optionIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.dataSource.query(
              `select modifier_option_id, price_cents
               from modifier_option_prices
               where size_id = $1 and modifier_option_id = any($2)`,
              [item.sizeId, optionIds],
            ),
            this.dataSource.query(
              `select modifier_option_id, conflicts_with_option_id, requires_option_id
               from option_rules
               where modifier_option_id = any($1)`,
              [optionIds],
            ),
          ]);
    const priceByOption = new Map(
      priceRows.map((row) => [
        row.modifier_option_id,
        Number(row.price_cents),
      ]),
    );
    const rulesByOption = new Map<string, OptionRuleRow[]>();
    for (const rule of ruleRows) {
      const list = rulesByOption.get(rule.modifier_option_id) ?? [];
      list.push(rule);
      rulesByOption.set(rule.modifier_option_id, list);
    }

    /** Grupos aplicables a un producto: los propios + los globales (product_id null). */
    const applicableGroupsFor = (productId: string): ModifierGroupRow[] =>
      groupRows.filter(
        (g) => g.product_id === productId || g.product_id === null,
      );

    const halves: PricedHalf[] = [];
    let addedOptionsTotalCents = 0;

    item.halves.forEach((half, index) => {
      const product = productById.get(half.productId)!;
      const priceCents = basePriceByProduct.get(half.productId)!;
      const modifiers: PricedModifier[] = [];

      // Ingredientes removidos: se validan ANTES de los modificadores, para
      // que "un ingrediente no removable" nunca quede enmascarado por un
      // error de min_select de otro grupo del mismo producto.
      for (const ingredientId of half.removedIngredientIds ?? []) {
        const match = ingredientRows.find(
          (row) =>
            row.product_id === half.productId &&
            row.ingredient_id === ingredientId &&
            (row.size_id === null || row.size_id === item.sizeId),
        );
        if (!match || !match.removable) {
          throw new BadRequestException(
            `El ingrediente ${ingredientId} no se puede quitar de este producto`,
          );
        }
        modifiers.push({
          kind: 'remove',
          optionId: null,
          ingredientId,
          // El "Sin " lo agrega la UI de cocina, no la base: acá va el
          // nombre pelado del ingrediente.
          nameSnapshot: match.ingredient_name,
          priceCents: 0,
        });
      }

      const applicableGroups = applicableGroupsFor(half.productId);
      const applicableGroupIds = new Set(applicableGroups.map((g) => g.id));
      const addedOptionIds = half.addedOptionIds ?? [];

      // Cada opción agregada tiene que pertenecer a un grupo aplicable a
      // ESTE producto (propio o global) antes de contar nada por grupo.
      for (const optionId of addedOptionIds) {
        const option = optionById.get(optionId);
        if (!option || !applicableGroupIds.has(option.groupId)) {
          throw new BadRequestException(
            `La opción ${optionId} no aplica a este producto`,
          );
        }
      }

      // min_select / max_select: contados por mitad y por grupo.
      for (const group of applicableGroups) {
        const count = addedOptionIds.filter(
          (optionId) => optionById.get(optionId)?.groupId === group.id,
        ).length;
        if (count < group.min_select) {
          throw new BadRequestException(
            `Tenés que elegir al menos ${group.min_select} opción(es) de este grupo`,
          );
        }
        if (count > group.max_select) {
          throw new BadRequestException(
            `Podés elegir como máximo ${group.max_select} opción(es) de este grupo`,
          );
        }
      }

      // Reglas de compatibilidad, evaluadas dentro de la misma mitad.
      const selectedSet = new Set(addedOptionIds);
      for (const optionId of addedOptionIds) {
        const rules = rulesByOption.get(optionId) ?? [];
        for (const rule of rules) {
          if (
            rule.conflicts_with_option_id &&
            selectedSet.has(rule.conflicts_with_option_id)
          ) {
            throw new BadRequestException(
              'Estas opciones no se pueden combinar entre sí',
            );
          }
          if (
            rule.requires_option_id &&
            !selectedSet.has(rule.requires_option_id)
          ) {
            throw new BadRequestException(
              'Esta opción requiere otra que no fue elegida',
            );
          }
        }
      }

      for (const optionId of addedOptionIds) {
        const option = optionById.get(optionId)!;
        const optionPriceCents = priceByOption.get(optionId);
        if (optionPriceCents === undefined) {
          throw new BadRequestException(
            'No hay precio para la opción elegida en este tamaño',
          );
        }
        addedOptionsTotalCents += optionPriceCents;
        modifiers.push({
          kind: 'add',
          optionId,
          ingredientId: null,
          nameSnapshot: option.name,
          priceCents: optionPriceCents,
        });
      }

      halves.push({
        half: labels[index],
        productId: half.productId,
        productNameSnapshot: product.name,
        priceCents,
        modifiers,
      });
    });

    const unitPriceCents =
      Math.max(...halves.map((h) => h.priceCents)) +
      crustExtraCents +
      addedOptionsTotalCents;

    return {
      sizeId: item.sizeId,
      sizeNameSnapshot: sizeRow.name,
      crustId: item.crustId,
      crustNameSnapshot: crustRow?.name ?? '',
      quantity: item.quantity,
      unitPriceCents,
      lineTotalCents: unitPriceCents * item.quantity,
      halves,
    };
  }
}
