import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PricedItem } from '../pricing/pricing.service';

/** Fila cruda de `product_ingredients` tal como la devuelve Postgres (`quantity` llega como string: ver el comentario de `freezeConsumption`). */
interface ProductIngredientRow {
  product_id: string;
  size_id: string | null;
  ingredient_id: string;
  quantity: string;
}

/**
 * Congela, al crear el pedido (Task 2 del plan de stock por receta), cuánto
 * va a consumir de cada insumo — Task 3 (no de este service) va a sumar y
 * aplicar esas filas recién al aceptarlo, sin volver a resolver la receta
 * (que para entonces ya no se puede: `order_items`/`order_item_halves` sólo
 * guardan nombres, nunca ids de catálogo).
 *
 * `freezeConsumption` corre DENTRO de la transacción de `createOrder`
 * (mismo `manager`, ver `OrdersService`): si el pedido no se crea, tampoco
 * queda ninguna fila de consumo colgada.
 */
@Injectable()
export class InventoryService {
  /**
   * Resuelve la receta de cada mitad de cada ítem contra `product_ingredients`
   * y agrupa por insumo, sumando todos los ítems del pedido, antes de
   * insertar una fila por insumo en `order_ingredient_consumptions`.
   *
   * Las tres multiplicaciones (en este orden, ver el comentario de cada
   * paso):
   * 1. La fracción de la mitad (`full` ⇒ ×1, `left`/`right` ⇒ ×0.5).
   * 2. Los ingredientes quitados de ESA mitad (un `remove` en sus propios
   *    `modifiers`, nunca el de la otra mitad).
   * 3. La cantidad del ítem (`item.quantity`), aplicada al subtotal de la
   *    pizza entera (ya sumadas sus mitades).
   *
   * Un producto sin ninguna fila en `product_ingredients` (ni general ni
   * por tamaño) no es un error: simplemente no aporta nada al mapa de
   * consumo.
   *
   * Precisión: `product_ingredients.quantity` y `order_ingredient_consumptions.quantity`
   * son `numeric(10,3)`, que el driver `pg` devuelve como string, nunca como
   * `number`. Se parsea con `Number(...)` para la aritmética (mismo patrón
   * que `PricingService`/`OrdersService` usan para sus columnas `numeric`) y
   * se vuelve a formatear a 3 decimales con `toFixed(3)` antes de insertar —
   * suficiente para estas cantidades de receta, que nunca acumulan un saldo
   * corrido (a diferencia de `Ingredient.stockQuantity`).
   */
  async freezeConsumption(
    manager: EntityManager,
    orderId: string,
    items: PricedItem[],
  ): Promise<void> {
    const productIds = [
      ...new Set(
        items.flatMap((item) => item.halves.map((half) => half.productId)),
      ),
    ];
    if (productIds.length === 0) {
      return;
    }

    const rows: ProductIngredientRow[] = await manager.query(
      `select product_id, size_id, ingredient_id, quantity
       from product_ingredients
       where product_id = any($1)`,
      [productIds],
    );

    // Receta resuelta por (productId, sizeId): la fila con `size_id` puntual
    // SOBREESCRIBE entera a la de `size_id is null` del mismo insumo — nunca
    // se suman ni se promedian (ver el comentario del brief). Primero se
    // carga la general y después se pisa con la específica, así el `Map`
    // final ya queda con la cantidad correcta por insumo.
    const recipeCache = new Map<string, Map<string, number>>();
    const recipeFor = (productId: string, sizeId: string): Map<string, number> => {
      const cacheKey = `${productId}:${sizeId}`;
      const cached = recipeCache.get(cacheKey);
      if (cached) {
        return cached;
      }
      const recipe = new Map<string, number>();
      for (const row of rows) {
        if (row.product_id === productId && row.size_id === null) {
          recipe.set(row.ingredient_id, Number(row.quantity));
        }
      }
      for (const row of rows) {
        if (row.product_id === productId && row.size_id === sizeId) {
          recipe.set(row.ingredient_id, Number(row.quantity));
        }
      }
      recipeCache.set(cacheKey, recipe);
      return recipe;
    };

    const totals = new Map<string, number>();
    for (const item of items) {
      for (const half of item.halves) {
        // 1. La fracción de la mitad: una pizza física, no dos — "sin
        // cebolla en la izquierda" y la receta de la derecha son
        // independientes entre sí.
        const halfFraction = half.half === 'full' ? 1 : 0.5;

        // 2. Los ingredientes quitados de ESTA mitad únicamente.
        const removedIngredientIds = new Set(
          half.modifiers
            .filter((modifier) => modifier.kind === 'remove' && modifier.ingredientId !== null)
            .map((modifier) => modifier.ingredientId as string),
        );

        const recipe = recipeFor(half.productId, item.sizeId);
        for (const [ingredientId, quantity] of recipe) {
          if (removedIngredientIds.has(ingredientId)) {
            continue;
          }
          // 3. La cantidad del ítem, aplicada junto con la fracción de la mitad.
          const amount = quantity * halfFraction * item.quantity;
          totals.set(ingredientId, (totals.get(ingredientId) ?? 0) + amount);
        }
      }
    }

    for (const [ingredientId, total] of totals) {
      const rounded = Number(total.toFixed(3));
      // Un consumo que resolvió a cero (p. ej. el único insumo de un
      // producto se quitó de todas las mitades en las que aparecía) no es
      // un hecho que valga la pena registrar — ver la nota del brief sobre
      // Task 1: la tabla no tiene `CHECK (quantity > 0)`, así que esto es
      // responsabilidad de este código, no de la base.
      if (rounded <= 0) {
        continue;
      }
      await manager.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, $3)`,
        [orderId, ingredientId, rounded.toFixed(3)],
      );
    }
  }
}
