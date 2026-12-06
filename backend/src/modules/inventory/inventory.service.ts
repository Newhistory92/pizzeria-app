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
   * y agrupa por insumo, sumando TODOS los ítems del pedido (ítems distintos
   * del `items[]`, no sólo las mitades de un mismo ítem mitad-y-mitad),
   * antes de insertar una fila por insumo en `order_ingredient_consumptions`.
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
   * Precisión (fix round 1, Important 2): `product_ingredients.quantity` y
   * `order_ingredient_consumptions.quantity` son `numeric(10,3)`, que el
   * driver `pg` devuelve/espera como string, nunca como `number`. Toda la
   * aritmética de este método corre en MILÉSIMAS ENTERAS (`number`, pero
   * siempre un entero), no en `number` decimal: una cantidad como "0.003"
   * se parsea UNA sola vez a `3` (milésimas) — esa conversión es segura
   * porque el string que devuelve Postgres es un decimal exacto con como
   * mucho 3 decimales — y a partir de ahí la fracción de la mitad, la
   * exclusión de quitados y la multiplicación por `item.quantity` son todas
   * operaciones sobre enteros (suma y multiplicación por un entero, exactas
   * siempre; la única división es la fracción de la mitad, ver más abajo).
   * Esto elimina estructuralmente el riesgo de que un error de redondeo de
   * punto flotante (p. ej. al multiplicar por 0.5 una cantidad "rara" como
   * 0.003 o 0.005 y después formatear con `toFixed(3)`) empuje el resultado
   * para el lado equivocado de un empate de redondeo — nunca se opera con
   * decimales de punto flotante hasta el paso final de formateo, que sólo
   * divide por 1000 para construir el string `numeric(10,3)` a insertar (un
   * entero de milésimas dividido por 1000 cae, en la práctica, siempre del
   * lado correcto de `toFixed(3)`: el error de representación de un
   * `number` de JS en esa división es muchísimo menor que el medio-milésimo
   * que haría falta para cruzar el borde de redondeo).
   *
   * Regla de desempate al partir una cantidad IMPAR de milésimas por la
   * mitad (fracción de mitad, `left`/`right`): redondeo hacia arriba
   * ("round-half-up", `Math.round`) — el brief no fija una regla exacta;
   * ésta es la elección más simple y predecible, y la única que hace falta
   * documentar (no hay ningún caso de negativos: toda cantidad de receta es
   * ≥ 0).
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

    /** Única conversión de string decimal a número: milésimas enteras. */
    const toThousandths = (quantity: string): number =>
      Math.round(Number(quantity) * 1000);

    // Receta resuelta por (productId, sizeId), en milésimas enteras: la
    // fila con `size_id` puntual SOBREESCRIBE entera a la de `size_id is
    // null` del mismo insumo — nunca se suman ni se promedian (ver el
    // comentario del brief). Primero se carga la general y después se pisa
    // con la específica, así el `Map` final ya queda con la cantidad
    // correcta por insumo.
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
          recipe.set(row.ingredient_id, toThousandths(row.quantity));
        }
      }
      for (const row of rows) {
        if (row.product_id === productId && row.size_id === sizeId) {
          recipe.set(row.ingredient_id, toThousandths(row.quantity));
        }
      }
      recipeCache.set(cacheKey, recipe);
      return recipe;
    };

    // Milésimas enteras, sumadas a través de TODOS los ítems del pedido
    // (bucle externo) y sus mitades (bucle interno) — un mismo insumo
    // compartido por dos ítems distintos del array (no sólo por las dos
    // mitades de un mitad-y-mitad) termina en la misma entrada del `Map`.
    const totalsThousandths = new Map<string, number>();
    for (const item of items) {
      for (const half of item.halves) {
        // 2. Los ingredientes quitados de ESTA mitad únicamente.
        const removedIngredientIds = new Set(
          half.modifiers
            .filter((modifier) => modifier.kind === 'remove' && modifier.ingredientId !== null)
            .map((modifier) => modifier.ingredientId as string),
        );

        const recipe = recipeFor(half.productId, item.sizeId);
        for (const [ingredientId, recipeThousandths] of recipe) {
          if (removedIngredientIds.has(ingredientId)) {
            continue;
          }
          // 1. La fracción de la mitad: una pizza física, no dos — "sin
          // cebolla en la izquierda" y la receta de la derecha son
          // independientes entre sí. `full` cuenta la receta entera (sin
          // redondeo: ya es un entero); `left`/`right` la parten al medio
          // con round-half-up (ver el comentario del método).
          const halfThousandths =
            half.half === 'full'
              ? recipeThousandths
              : Math.round(recipeThousandths / 2);
          // 3. La cantidad del ítem: multiplicación entera, siempre exacta.
          const amountThousandths = halfThousandths * item.quantity;
          totalsThousandths.set(
            ingredientId,
            (totalsThousandths.get(ingredientId) ?? 0) + amountThousandths,
          );
        }
      }
    }

    for (const [ingredientId, totalThousandths] of totalsThousandths) {
      // Un consumo que resolvió a cero (p. ej. el único insumo de un
      // producto se quitó de todas las mitades en las que aparecía) no es
      // un hecho que valga la pena registrar — ver la nota del brief sobre
      // Task 1: la tabla no tiene `CHECK (quantity > 0)`, así que esto es
      // responsabilidad de este código, no de la base.
      if (totalThousandths <= 0) {
        continue;
      }
      // Único punto de conversión de vuelta a decimal: dividir por 1000 y
      // formatear a 3 decimales para el `numeric(10,3)` de destino.
      const quantity = (totalThousandths / 1000).toFixed(3);
      await manager.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, $3)`,
        [orderId, ingredientId, quantity],
      );
    }
  }
}
