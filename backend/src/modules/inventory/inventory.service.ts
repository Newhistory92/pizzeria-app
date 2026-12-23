import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { OrdersGateway, StockAlertPayload } from '../realtime/orders.gateway';
import { PricedItem } from '../pricing/pricing.service';
import { StockMovementType } from './entities/stock-movement.entity';

/** Fila cruda de `product_ingredients` tal como la devuelve Postgres (`quantity` llega como string: ver el comentario de `freezeConsumption`). */
interface ProductIngredientRow {
  product_id: string;
  size_id: string | null;
  ingredient_id: string;
  quantity: string;
}

/**
 * Entrada de `InventoryService.registerMovement` (Task 5) — ya validada a
 * mano por `InventoryAdminController` (número finito, distinto de cero,
 * hasta 3 decimales; `reason` resuelto a `null`/string según el tipo) antes
 * de llegar acá. `unitCostCents` (Task 3 del plan de reportes financieros):
 * `null` cuando el body no lo mandó — `registerMovement` cae en ese caso al
 * costo del insumo (`cost_per_unit_cents`), nunca a `0` (un `0` explícito en
 * el body SÍ es un costo válido: insumo regalado o muestra, un hecho, no un
 * dato faltante).
 */
export interface RegisterMovementInput {
  ingredientId: string;
  type: StockMovementType;
  quantity: number;
  reason: string | null;
  unitCostCents: number | null;
}

/** Fila de `InventoryService.listStock` (Task 5) — nunca incluye `costPerUnitCents` (Global Constraints del plan). */
export interface StockRowDto {
  ingredientId: string;
  name: string;
  unit: string;
  stockQuantity: string;
  minStock: string;
  belowMinimum: boolean;
}

/**
 * Fila de `InventoryService.listIngredientsForStockScreen` (Task 4 del plan
 * de la pantalla de Stock) — a diferencia de `StockRowDto`, ÉSTA SÍ expone
 * el costo (`costPerUnitCents`/`lastPurchaseCostCents`): es el único método
 * de este service que lo hace, detrás de `GET /admin/inventory/ingredients`
 * (admin-only, ver `InventoryAdminController`).
 */
export interface StockScreenRowDto {
  ingredientId: string;
  name: string;
  unit: string;
  stockQuantity: string;
  minStock: string;
  belowMinimum: boolean;
  costPerUnitCents: number;
  /** Precio de la última compra con precio propio. `null` si nunca hubo una. */
  lastPurchaseCostCents: number | null;
  archived: boolean;
  /** Tiene movimientos o está en alguna receta: la unidad ya no se puede cambiar. */
  unitLocked: boolean;
}

/** Fila de `InventoryService.listMovements` (Task 5), más nueva primero. */
export interface MovementDto {
  id: string;
  ingredientId: string;
  type: StockMovementType;
  quantity: string;
  reason: string | null;
  orderId: string | null;
  createdBy: string | null;
  createdAt: Date;
}

/**
 * Fila de `InventoryService.listMovementsDetailed` (Task 5 del plan de la
 * pantalla de Stock) — a diferencia de `MovementDto`, ÉSTA SÍ expone
 * `unitCostCents` (y el nombre del insumo/del pedido/de quien cargó el
 * movimiento): es admin-only, detrás de
 * `GET /admin/inventory/movements/detailed` (ver `InventoryAdminController`),
 * nunca accesible a `staff`.
 */
export interface DetailedMovementDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  type: StockMovementType;
  quantity: string;
  reason: string | null;
  /** El entero legible de `orders.order_number`, nunca el uuid. `null` si no es un consumo. */
  orderNumber: number | null;
  /** `users.name` de quien lo cargó. `null` en los consumos automáticos. */
  createdByName: string | null;
  unitCostCents: number | null;
  createdAt: Date;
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
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly ordersGateway: OrdersGateway,
  ) {}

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
   * Precisión (fix round 1, Important 2; reestructurado en fix round 2 —
   * ver más abajo): `product_ingredients.quantity` y
   * `order_ingredient_consumptions.quantity` son `numeric(10,3)`, que el
   * driver `pg` devuelve/espera como string, nunca como `number`. Toda la
   * aritmética de este método corre en ENTEROS, no en `number` decimal: una
   * cantidad como "0.003" se parsea UNA sola vez a `3` (milésimas) — esa
   * conversión es segura porque el string que devuelve Postgres es un
   * decimal exacto con como mucho 3 decimales. Nunca se opera con decimales
   * de punto flotante hasta el paso final de formateo, por insumo (ver más
   * abajo).
   *
   * Fix round 2 (bug introducido por el round 1): la fracción de mitad
   * (×0.5) NO se redondea mitad por mitad. Si se redondeara ahí ("milésimas
   * enteras por mitad"), dos mitades que comparten el MISMO insumo en una
   * cantidad IMPAR de milésimas (p. ej. 125 ⇒ "0.125") redondearían cada
   * una por separado (`round(125/2) = 63`) y sumarían 126 en vez de 125 —
   * exactamente el caso que el propio plan señala como el que TIENE que
   * salir exacto sin ningún caso especial ("0.5 + 0.5 da exactamente 1").
   * Para evitarlo, la fracción de mitad se acumula en una unidad más fina
   * que la milésima — "media milésima" (milésima × 2) — en vez de
   * redondear ahí: una mitad `full` aporta `recipeThousandths × 2` (×1
   * entero, en esta unidad más fina) y una mitad `left`/`right` aporta
   * `recipeThousandths × 1` (×0.5 exacto en milésimas, SIN redondear,
   * porque en la unidad de medias-milésimas ×0.5 es simplemente ×1, un
   * entero siempre exacto, impar o par). La multiplicación por
   * `item.quantity` y la suma entre mitades e ítems siguen siendo enteras y
   * exactas en esa misma unidad. Sólo al final, por insumo (ya sumado TODO
   * el pedido), se divide por 2 para volver a milésimas — ésa es la ÚNICA
   * división/redondeo de todo el método, y pasa una sola vez por insumo,
   * nunca por mitad ni por ítem.
   *
   * Regla de desempate en esa única división final (milésimas impares de
   * "medias milésimas" totales, que sólo puede pasar si la suma de todo el
   * pedido para ese insumo quedó en un número impar de medias-milésimas):
   * redondeo hacia arriba ("round-half-up", `Math.round`) — el brief no
   * fija una regla exacta; ésta es la elección más simple y predecible, y
   * la única que hace falta documentar (no hay ningún caso de negativos:
   * toda cantidad de receta es ≥ 0). El paso final de formateo (dividir por
   * 1000 para construir el string `numeric(10,3)`) sigue siendo seguro
   * aunque pase por `number`: el error de representación de esa división en
   * punto flotante es muchísimo menor que el medio-milésimo que haría
   * falta para cruzar un borde de redondeo.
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

    // Acumulado en MEDIAS-MILÉSIMAS (milésima × 2), no en milésimas: así la
    // fracción de mitad (×0.5) nunca necesita redondear mitad por mitad (ver
    // el comentario del método, fix round 2). Sumado a través de TODOS los
    // ítems del pedido (bucle externo) y sus mitades (bucle interno) — un
    // mismo insumo compartido por dos ítems distintos del array (no sólo
    // por las dos mitades de un mitad-y-mitad) termina en la misma entrada
    // del `Map`.
    const totalsHalfThousandths = new Map<string, number>();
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
          // 1. La fracción de la mitad, en medias-milésimas: `full` (×1 en
          // milésimas) es ×2 en esta unidad; `left`/`right` (×0.5 en
          // milésimas) es ×1 en esta unidad — ambos casos son una
          // multiplicación entera EXACTA, nunca una división que haya que
          // redondear acá.
          const halfHalfThousandths =
            half.half === 'full' ? recipeThousandths * 2 : recipeThousandths;
          // 3. La cantidad del ítem: multiplicación entera, siempre exacta.
          const amountHalfThousandths = halfHalfThousandths * item.quantity;
          totalsHalfThousandths.set(
            ingredientId,
            (totalsHalfThousandths.get(ingredientId) ?? 0) + amountHalfThousandths,
          );
        }
      }
    }

    for (const [ingredientId, totalHalfThousandths] of totalsHalfThousandths) {
      // Única división (y único redondeo) de todo el método: de
      // medias-milésimas de vuelta a milésimas, ya con TODO el pedido
      // sumado para este insumo — round-half-up (ver el comentario del
      // método).
      const totalThousandths = Math.round(totalHalfThousandths / 2);
      // Un consumo que resolvió a cero (p. ej. el único insumo de un
      // producto se quitó de todas las mitades en las que aparecía) no es
      // un hecho que valga la pena registrar — ver la nota del brief sobre
      // Task 1: la tabla no tiene `CHECK (quantity > 0)`, así que esto es
      // responsabilidad de este código, no de la base.
      if (totalThousandths <= 0) {
        continue;
      }
      // Única conversión de vuelta a decimal: dividir por 1000 y formatear
      // a 3 decimales para el `numeric(10,3)` de destino.
      const quantity = (totalThousandths / 1000).toFixed(3);
      await manager.query(
        `insert into order_ingredient_consumptions (order_id, ingredient_id, quantity)
         values ($1, $2, $3)`,
        [orderId, ingredientId, quantity],
      );
    }
  }

  /**
   * Task 3: aplica, al aceptar el pedido, el consumo que `freezeConsumption`
   * ya congeló en `order_ingredient_consumptions` — no vuelve a resolver la
   * receta, sólo suma lo que Task 2 ya calculó. Por cada fila de ese
   * consumo congelado, inserta un `stock_movements` de tipo `consumption`
   * con `quantity` NEGATIVA (la columna es firmada: positiva suma stock,
   * negativa lo descuenta) y descuenta `ingredients.stock_quantity` en esa
   * misma cantidad.
   *
   * `created_by` no es un parámetro de este método: la firma
   * (`orderId` solo) la fija el plan. Sale de `order_status_history`, la
   * fila que `OrdersService.writeTransition` graba al transicionar a
   * `accepted` — para cuando esta transacción arranca, `transition(...)` ya
   * commiteó esa fila (ver `OrdersAdminController.accept`, que llama a este
   * método recién DESPUÉS de que `transition` resolvió).
   *
   * Idempotente por sí misma, no heredada del 409 de la máquina de estados
   * ante un segundo `accept` (que hoy ya hace este escenario casi
   * imposible en la práctica): antes de escribir nada, dentro de la MISMA
   * transacción, chequea si el pedido ya tiene un movimiento `consumption`
   * — si ya hay uno, sale sin tocar `stock_quantity` ni insertar nada más.
   *
   * Fix round 1 (review): ese chequeo (`select` + decisión de insertar o
   * no) no alcanza por sí solo bajo `READ COMMITTED` (el nivel de
   * aislamiento default) si dos invocaciones de `applyConsumption` para el
   * MISMO pedido corren en paralelo — no hay ningún lock de fila tomado
   * hasta este punto, así que las dos transacciones pueden pasar el
   * `select` (ninguna ve todavía el `insert` de la otra, que no
   * commiteó) y las dos terminan insertando, duplicando el descuento. Para
   * cerrar ese hueco, lo primero que hace la transacción es tomar el lock
   * de fila de `orders` (`select ... for update`, mismo patrón que
   * `OrdersService.lockForTransition`): la segunda invocación concurrente
   * queda bloqueada ahí hasta que la primera hace commit, y cuando por fin
   * toma el lock, su propio `select` de idempotencia (bajo `READ
   * COMMITTED`, que relee tras obtener el lock) ya ve la fila que la
   * primera insertó — y sale sin duplicar nada. Con este lock, la garantía
   * de este método SÍ es propia: no depende de que el 409 de la máquina de
   * estados haga improbable una segunda invocación real.
   *
   * Sin chequeo de no-negatividad y sin abortar si el stock queda negativo:
   * decisión deliberada de las Global Constraints del plan ("el stock nunca
   * bloquea la operación del local").
   *
   * Fix round 2 (final review, Important): el `select` de
   * `order_ingredient_consumptions` lleva `order by ingredient_id` a
   * propósito — sin eso, el orden en que llegan las filas sigue el orden de
   * heap/inserción de `freezeConsumption` (no determinístico entre
   * pedidos), y el bucle de abajo toma el lock de fila de `ingredients` de
   * cada insumo EN ESE ORDEN. Si dos pedidos que comparten insumos se
   * aceptan a la vez y sus consumos quedaron congelados en orden de insumo
   * inverso entre sí (pedido A: queso, cebolla; pedido B: cebolla, queso),
   * Postgres puede detectar un deadlock entre las dos transacciones (cada
   * una espera el lock que tiene la otra) y abortar una de las dos — y
   * como `accept` ya commiteó el cambio de estado ANTES de llamar a este
   * método (ver más arriba), ese pedido queda `accepted` con su stock sin
   * descontar, sin que nada lo reintente. El `order by` fija un orden
   * GLOBAL de adquisición de locks (alfabético por `ingredient_id`), igual
   * para cualquier invocación de `applyConsumption` sobre cualquier
   * pedido: dos transacciones que toman los mismos locks en el mismo orden
   * nunca pueden formar un ciclo.
   */
  async applyConsumption(orderId: string): Promise<void> {
    // Fix round 2 (final review, Minor 2): juntado durante la transacción,
    // emitido recién después de que confirme (ver el comentario de
    // `buildCrossedMinimumAlert`) — así un rollback (el deadlock de arriba
    // incluido) nunca deja una alerta "fantasma" para un descuento que en
    // realidad no se aplicó.
    const alerts: StockAlertPayload[] = [];
    await this.dataSource.transaction(async (manager) => {
      // Lock de fila sobre `orders`: serializa dos invocaciones concurrentes
      // de `applyConsumption` para el mismo pedido (ver el comentario del
      // método). No valida estado ni nada más —a diferencia de
      // `lockForTransition`—, sólo necesita el lock.
      await manager.query(`select 1 from orders where id = $1 for update`, [
        orderId,
      ]);

      const existing: unknown[] = await manager.query(
        `select 1 from stock_movements where order_id = $1 and type = 'consumption' limit 1`,
        [orderId],
      );
      if (existing.length > 0) {
        return;
      }

      // `order by ingredient_id`: ver el comentario del método (fix round 2,
      // prevención de deadlock entre `applyConsumption` de distintos
      // pedidos que comparten insumos).
      const consumptions: Array<{ ingredient_id: string; quantity: string }> =
        await manager.query(
          `select ingredient_id, quantity from order_ingredient_consumptions
           where order_id = $1
           order by ingredient_id`,
          [orderId],
        );
      if (consumptions.length === 0) {
        return;
      }

      const [history]: Array<{ changed_by_user_id: string | null }> =
        await manager.query(
          `select changed_by_user_id from order_status_history
           where order_id = $1 and status = 'accepted'
           order by created_at desc
           limit 1`,
          [orderId],
        );
      const createdBy = history?.changed_by_user_id ?? null;

      for (const { ingredient_id: ingredientId, quantity } of consumptions) {
        // Task 3 del plan de reportes financieros: el `update` va ANTES del
        // `insert` (invertido respecto del orden original de este bucle) a
        // propósito, para poder congelar en `unit_cost_cents` el costo que
        // estaba vigente bajo el LOCK DE FILA que este mismo `update` toma
        // sobre `ingredients` — leer `cost_per_unit_cents` antes de tomar
        // ese lock (como hacía el `insert` cuando corría primero) deja una
        // ventana donde un cambio de costo concurrente podría colarse entre
        // la lectura y el `insert`, y el movimiento congelaría un costo que
        // ya no es el que estaba vigente al momento de aplicar el consumo.
        // Esto NO toca el orden global de locks que previene el deadlock
        // documentado arriba (fix round 2): ese orden lo fija el `order by
        // ingredient_id` del `select` de consumos, que sigue intacto — este
        // cambio sólo reordena, DENTRO de una misma iteración, dos
        // sentencias que ya tocaban la misma fila de `ingredients` (antes
        // `insert` después `update`, ahora `update` después `insert`), sin
        // alterar en qué insumo entra el bucle primero.
        //
        // `RETURNING` (Task 4 del plan de stock por receta): recupera el
        // stock previo ANTES del descuento (`stock_quantity` dentro de
        // `RETURNING` ya es el valor POSTERIOR al update, así que sumarle de
        // vuelta `$1` reconstruye el valor anterior) sin una consulta extra
        // — ver el comentario de `buildCrossedMinimumAlert`. Ahora también
        // trae `cost_per_unit_cents`, leído bajo el mismo lock de fila.
        // TypeORM/pg (fix: la fila no llegaba): para una consulta que NO es
        // un `SELECT` (acá, un `UPDATE ... RETURNING`), `manager.query`
        // devuelve una tupla `[rows, rowCount]`, no directamente `rows` —
        // a diferencia de los `select` de este mismo archivo, que sí
        // devuelven el array de filas pelado. Sin desempacar la tupla
        // primero, destructurar directo daba `undefined` en silencio (el
        // primer elemento de la tupla es el array de filas, no una fila).
        const [[{ stock_before: stockBefore, stock_after: stockAfter, cost_per_unit_cents: unitCostCents }]]: [
          Array<{ stock_before: string; stock_after: string; cost_per_unit_cents: number }>,
          number,
        ] = await manager.query(
          `update ingredients set stock_quantity = stock_quantity - $1 where id = $2
           returning (stock_quantity + $1) as stock_before, stock_quantity as stock_after, cost_per_unit_cents`,
          [quantity, ingredientId],
        );
        await manager.query(
          `insert into stock_movements (ingredient_id, type, quantity, order_id, created_by, unit_cost_cents)
           values ($1, 'consumption', $2, $3, $4, $5)`,
          [ingredientId, `-${quantity}`, orderId, createdBy, unitCostCents],
        );
        const alert = await this.buildCrossedMinimumAlert(
          manager,
          ingredientId,
          stockBefore,
          stockAfter,
        );
        if (alert) {
          alerts.push(alert);
        }
      }
    });

    // Recién DESPUÉS de que la transacción de arriba confirmó: ver el
    // comentario de `buildCrossedMinimumAlert` sobre por qué la emisión no
    // puede correr adentro de la transacción. Cada emisión va en su propio
    // try/catch (mismo criterio de "logueá y no propagues" que antes).
    for (const alert of alerts) {
      try {
        this.ordersGateway.emitStockAlert(alert);
      } catch (error) {
        this.logger.warn(
          `No se pudo emitir la alerta de stock mínimo del insumo ${alert.ingredientId}: ` +
            `${(error as Error).message}. El descuento de stock ya confirmó y no se revierte por esto.`,
        );
      }
    }
  }

  /**
   * Calcula si un insumo CRUZÓ su mínimo al descontarlo/ajustarlo (Task 4
   * del plan de stock por receta) y devuelve el payload listo para
   * `OrdersGateway.emitStockAlert` — o `null` si no cruzó. Ya NO emite nada
   * él mismo (fix round 2, final review, Minor 2: ver más abajo); cruzar
   * significa haber quedado `<= min_stock` DESPUÉS del descuento, y estar
   * por ENCIMA antes — un insumo que ya venía por debajo no vuelve a
   * alertar en cada venta siguiente (si no, la cocina recibiría la misma
   * alerta por cada pizza vendida y dejaría de mirarlas).
   *
   * Comparación como `number` (`Number(...)`), no en milésimas enteras como
   * `freezeConsumption`: esto es un chequeo de umbral puntual, no una
   * acumulación con riesgo de error de redondeo entre pasos — el error de
   * representación de punto flotante de un `numeric(10,3)` parseado una sola
   * vez es muchísimo menor que lo que haría falta para cruzar el umbral por
   * error.
   *
   * Firma fija por el plan (`manager`, `ingredientId`, `stockBefore`,
   * `stockAfter`): no recibe `minStock`/`name`, así que los resuelve con su
   * propia consulta — una sola fila por `id`, el costo mínimo posible dado
   * que esos dos datos no salen del `update` con `RETURNING` de
   * `applyConsumption` (que ya evita una consulta aparte para
   * `stockBefore`/`stockAfter`). Compartido: además de `applyConsumption`
   * (Task 3), Task 5 también lo llama desde `registerMovement`, así la
   * regla del cruce vive en un solo lugar para venta y ajuste manual.
   *
   * Fix round 2 (final review, Minor 2): antes, este método emitía
   * `stock:low` él mismo, DESDE ADENTRO de la misma transacción que
   * `applyConsumption`/`registerMovement` todavía tenían abierta. Si algo
   * más adelante en esa transacción fallaba y hacía rollback (el deadlock
   * de `applyConsumption`, por ejemplo, antes de su propio fix — o
   * cualquier otro motivo futuro), la cocina ya había recibido una alerta
   * de un descuento que en los hechos nunca se aplicó. Ahora este método
   * sólo calcula y devuelve el payload (o `null`): quien lo llama junta los
   * payloads durante la transacción y los emite recién DESPUÉS de que
   * `this.dataSource.transaction(...)` resolvió con éxito, afuera del
   * callback — la emisión (try/catch, logueá y no propagues, igual que
   * antes) vive ahora en cada caller, no acá.
   */
  private async buildCrossedMinimumAlert(
    manager: EntityManager,
    ingredientId: string,
    stockBefore: string,
    stockAfter: string,
  ): Promise<StockAlertPayload | null> {
    const [ingredient]: Array<{ name: string; min_stock: string }> =
      await manager.query(`select name, min_stock from ingredients where id = $1`, [
        ingredientId,
      ]);
    if (!ingredient) {
      return null;
    }

    const minStock = ingredient.min_stock;
    const wasAboveMinimum = Number(stockBefore) > Number(minStock);
    const isAtOrBelowMinimum = Number(stockAfter) <= Number(minStock);
    if (!(wasAboveMinimum && isAtOrBelowMinimum)) {
      return null;
    }

    return {
      ingredientId,
      name: ingredient.name,
      stockQuantity: stockAfter,
      minStock,
    };
  }

  /**
   * Task 5: movimiento manual de stock (compra/desperdicio/ajuste), único
   * punto de entrada para esos tres tipos — `consumption` sólo lo escribe
   * `applyConsumption` (con su propio `order_id`); `InventoryAdminController`
   * ya rechaza con 400 un `type: 'consumption'` antes de llamar acá, así que
   * este método ni siquiera necesita validarlo de nuevo.
   *
   * El signo lo fija el TIPO, no el valor crudo de `quantity` que manda el
   * cliente (ya validado por el controller como número finito, distinto de
   * cero, con hasta 3 decimales, ANTES de llegar acá — ver su comentario):
   * `purchase` siempre suma (`Math.abs`), `waste` siempre resta
   * (`-Math.abs`), y `adjustment` respeta el signo que venga sin tocarlo —
   * es la válvula para corregir hacia arriba o hacia abajo (brief, "Reglas
   * del movimiento manual").
   *
   * Misma estructura transaccional que `applyConsumption` (lock → insert en
   * `stock_movements` → `update ... returning`, mismo patrón de
   * tupla-no-select) para poder pasarle un `manager` a
   * `buildCrossedMinimumAlert`: a diferencia de `applyConsumption` (que
   * loquea la fila de `orders` para serializarse contra sí mismo para el
   * MISMO pedido), acá el lock es sobre la fila de `ingredients` que se está
   * ajustando — no hay ningún "pedido" del que depender, sólo hace falta
   * que dos ajustes concurrentes sobre el MISMO insumo serialicen, para que
   * el `stock_before`/`stock_after` que ve `buildCrossedMinimumAlert` sea
   * siempre el correcto. El mismo `select ... for update` también resuelve
   * el 404 de "insumo que no existe": si no hay fila, no hay nada que
   * loquear.
   *
   * Fix round 2 (final review, Minor 2): el payload de alerta (si lo hay)
   * se calcula DENTRO de la transacción (necesita el `manager`), pero se
   * emite recién DESPUÉS de que `this.dataSource.transaction(...)` resolvió
   * con éxito — mismo motivo que en `applyConsumption` (ver el comentario
   * de `buildCrossedMinimumAlert`): un rollback no puede dejar una alerta
   * fantasma para un ajuste que en los hechos nunca se aplicó.
   */
  async registerMovement(
    input: RegisterMovementInput,
    createdBy: string | null,
  ): Promise<string> {
    const signedQuantity =
      input.type === StockMovementType.WASTE
        ? -Math.abs(input.quantity)
        : input.type === StockMovementType.PURCHASE
          ? Math.abs(input.quantity)
          : input.quantity;
    const quantityParam = signedQuantity.toFixed(3);

    let alert: StockAlertPayload | null = null;
    const stockAfter = await this.dataSource.transaction(async (manager) => {
      // Trae también `cost_per_unit_cents`, bajo el mismo lock de fila: es
      // el fallback cuando el body no mandó `unitCostCents` (ver más abajo).
      const locked: Array<{ cost_per_unit_cents: number }> = await manager.query(
        `select cost_per_unit_cents from ingredients where id = $1 for update`,
        [input.ingredientId],
      );
      if (locked.length === 0) {
        throw new NotFoundException(`Ingrediente ${input.ingredientId} no encontrado`);
      }
      const [{ cost_per_unit_cents: costPerUnitCents }] = locked;

      // Task 3 del plan de reportes financieros: `??`, no `||` — un
      // `unitCostCents` de `0` (insumo regalado/muestra, costo real) NO
      // tiene que caer al costo del insumo; sólo `null`/`undefined` (el
      // body no lo mandó) cae.
      //
      // Deliberadamente NO se actualiza `ingredients.cost_per_unit_cents`
      // acá: cargar una compra/desperdicio/ajuste congela el costo PAGADO
      // en este movimiento puntual, pero no puede cambiar en silencio el
      // costo de catálogo que usará TODO lo que venga después (consumos
      // futuros vía `applyConsumption`, u otra compra sin `unitCostCents`
      // que caiga a este mismo fallback) — eso es responsabilidad del ABM
      // de insumos, fuera de alcance de este método.
      const unitCostCents = input.unitCostCents ?? costPerUnitCents;

      await manager.query(
        `insert into stock_movements (ingredient_id, type, quantity, reason, created_by, unit_cost_cents)
         values ($1, $2, $3, $4, $5, $6)`,
        [input.ingredientId, input.type, quantityParam, input.reason, createdBy, unitCostCents],
      );

      // Mismo patrón de tupla-no-select que `applyConsumption` (ver su
      // comentario): `quantity` ya viene firmada (positiva o negativa), así
      // que el `update` siempre SUMA (`+ $1`) — a diferencia del `- $1` de
      // `applyConsumption`, donde `quantity` siempre llega positiva y el
      // signo del descuento lo fija el propio `update`.
      const [[{ stock_before: stockBefore, stock_after: stockAfter }]]: [
        Array<{ stock_before: string; stock_after: string }>,
        number,
      ] = await manager.query(
        `update ingredients set stock_quantity = stock_quantity + $1 where id = $2
         returning (stock_quantity - $1) as stock_before, stock_quantity as stock_after`,
        [quantityParam, input.ingredientId],
      );

      alert = await this.buildCrossedMinimumAlert(
        manager,
        input.ingredientId,
        stockBefore,
        stockAfter,
      );

      return stockAfter;
    });

    // Recién DESPUÉS de que la transacción de arriba confirmó (ver el
    // comentario del método). Mismo criterio "logueá y no propagues" que
    // antes.
    if (alert) {
      try {
        this.ordersGateway.emitStockAlert(alert);
      } catch (error) {
        this.logger.warn(
          `No se pudo emitir la alerta de stock mínimo del insumo ${input.ingredientId}: ` +
            `${(error as Error).message}. El ajuste de stock ya confirmó y no se revierte por esto.`,
        );
      }
    }

    return stockAfter;
  }

  /**
   * Task 5: existencias de todos los insumos para `GET
   * /admin/inventory/stock` — nunca incluye `cost_per_unit_cents` (Global
   * Constraints del plan: ver también `registerMovement`/`listMovements`,
   * que tampoco lo exponen). `belowMinimum` usa el mismo criterio
   * (`<=`) que `buildCrossedMinimumAlert` para "por debajo del mínimo".
   *
   * Task 1 del plan de Stock: `deleted_at is null` — un insumo archivado no
   * aparece en la pantalla de existencias.
   */
  async listStock(): Promise<StockRowDto[]> {
    const rows: Array<{
      id: string;
      name: string;
      unit: string;
      stock_quantity: string;
      min_stock: string;
    }> = await this.dataSource.query(
      `select id, name, unit, stock_quantity, min_stock
       from ingredients
       where deleted_at is null
       order by name`,
    );
    return rows.map((row) => ({
      ingredientId: row.id,
      name: row.name,
      unit: row.unit,
      stockQuantity: row.stock_quantity,
      minStock: row.min_stock,
      belowMinimum: Number(row.stock_quantity) <= Number(row.min_stock),
    }));
  }

  /**
   * Task 5: log de `stock_movements` para `GET /admin/inventory/movements`,
   * más nuevo primero. `ingredientId` filtra opcionalmente por insumo;
   * `limit` acota la cantidad de filas (default 50, ya validado como entero
   * positivo por el controller).
   *
   * Fix round 2 (final review, Minor 3): `order by created_at desc, id
   * desc` — todas las filas que `applyConsumption` escribe en una sola
   * llamada comparten el mismo `created_at` exacto (`now()`, evaluado una
   * sola vez por transacción), así que sin un desempate determinístico el
   * orden entre esas filas (y en qué lado de un `limit` caen) podía variar
   * entre llamadas. `id` no tiene ningún significado (son UUIDs al azar,
   * no secuenciales) — es sólo para que el orden sea estable.
   */
  async listMovements(filter: {
    ingredientId?: string;
    limit?: number;
  }): Promise<MovementDto[]> {
    const params: unknown[] = [];
    let where = '';
    if (filter.ingredientId) {
      params.push(filter.ingredientId);
      where = `where ingredient_id = $${params.length}`;
    }
    params.push(filter.limit ?? 50);

    const rows: Array<{
      id: string;
      ingredient_id: string;
      type: StockMovementType;
      quantity: string;
      reason: string | null;
      order_id: string | null;
      created_by: string | null;
      created_at: Date;
    }> = await this.dataSource.query(
      `select id, ingredient_id, type, quantity, reason, order_id, created_by, created_at
       from stock_movements
       ${where}
       order by created_at desc, id desc
       limit $${params.length}`,
      params,
    );
    return rows.map((row) => ({
      id: row.id,
      ingredientId: row.ingredient_id,
      type: row.type,
      quantity: row.quantity,
      reason: row.reason,
      orderId: row.order_id,
      createdBy: row.created_by,
      createdAt: row.created_at,
    }));
  }

  /**
   * Task 5 del plan de la pantalla de Stock: mismo log que `listMovements`
   * (más nuevo primero, mismo `ingredientId`/`limit`/default de 50), pero
   * enriquecido para `GET /admin/inventory/movements/detailed` (admin-only,
   * ver `InventoryAdminController`): `join ingredients` para el nombre del
   * insumo, `left join orders` (por `order_id`) para el número de pedido
   * LEGIBLE (`order_number`, nunca el uuid) y `left join users` (por
   * `created_by`) para el nombre de quien cargó el movimiento. `MovementDto`
   * y `listMovements` quedan intactos: este método es nuevo, no los toca, y
   * es el único lugar de este service que expone `unit_cost_cents` fuera de
   * `listIngredientsForStockScreen` (Task 4).
   *
   * `order_id`/`created_by` son nullable (ver el comentario de
   * `StockMovement`): un consumo automático trae `order_id` pero nunca
   * `created_by`; un movimiento manual (compra/desperdicio/ajuste) es al
   * revés. Los dos `left join` (nunca `join`) reflejan eso sin filtrar filas.
   *
   * Mismo desempate (`order by created_at desc, id desc`) que `listMovements`
   * — ver su comentario (fix round 2, Minor 3) sobre por qué hace falta.
   */
  async listMovementsDetailed(filter: {
    ingredientId?: string;
    limit?: number;
  }): Promise<DetailedMovementDto[]> {
    const params: unknown[] = [];
    let where = '';
    if (filter.ingredientId) {
      params.push(filter.ingredientId);
      where = `where sm.ingredient_id = $${params.length}`;
    }
    params.push(filter.limit ?? 50);

    const rows: Array<{
      id: string;
      ingredient_id: string;
      ingredient_name: string;
      type: StockMovementType;
      quantity: string;
      reason: string | null;
      order_number: number | null;
      created_by_name: string | null;
      unit_cost_cents: number | null;
      created_at: Date;
    }> = await this.dataSource.query(
      `select
         sm.id,
         sm.ingredient_id,
         i.name as ingredient_name,
         sm.type,
         sm.quantity,
         sm.reason,
         o.order_number,
         u.name as created_by_name,
         sm.unit_cost_cents,
         sm.created_at
       from stock_movements sm
       join ingredients i on i.id = sm.ingredient_id
       left join orders o on o.id = sm.order_id
       left join users u on u.id = sm.created_by
       ${where}
       order by sm.created_at desc, sm.id desc
       limit $${params.length}`,
      params,
    );
    return rows.map((row) => ({
      id: row.id,
      ingredientId: row.ingredient_id,
      ingredientName: row.ingredient_name,
      type: row.type,
      quantity: row.quantity,
      reason: row.reason,
      orderNumber: row.order_number,
      createdByName: row.created_by_name,
      unitCostCents: row.unit_cost_cents,
      createdAt: row.created_at,
    }));
  }

  /**
   * Task 4 del plan de la pantalla de Stock: listado completo de insumos
   * para `GET /admin/inventory/ingredients` (admin-only) — a diferencia de
   * `listStock`, éste SÍ expone `cost_per_unit_cents` y el precio de la
   * última compra. `belowMinimum` usa el mismo criterio (`<=`) que `listStock`
   * y `buildCrossedMinimumAlert`.
   *
   * `lastPurchaseCostCents`: `left join lateral` a `stock_movements` (sólo
   * `type = 'purchase'`, la más reciente por `created_at desc, id desc` —
   * mismo desempate que `listMovements`), no una subconsulta con `coalesce`.
   * Sin fila de compra, el `left join` deja `unit_cost_cents` en `null`; CON
   * una fila cuyo precio sea `0`, el valor que trae es `0` — el `left join`
   * por sí mismo ya distingue "no hubo compra" (`null`) de "hubo una compra a
   * precio 0" (`0`), sin que haga falta (ni convenga: un `coalesce`/chequeo de
   * truthiness confundiría ambos casos) ningún tratamiento especial en el
   * mapeo de abajo.
   *
   * `unitLocked`: `exists(...)` puro, sin filtro de fecha ni de estado —
   * cualquier fila en `stock_movements` (de cualquier tipo) o en
   * `product_ingredients` (de cualquier producto, activo, desactivado o
   * borrado) alcanza para bloquear el cambio de unidad.
   *
   * `includeArchived` en `false` (default): excluye `deleted_at is not null`
   * enteramente, igual que `listStock`. En `true`: los incluye también, cada
   * uno con `archived: true`.
   */
  async listIngredientsForStockScreen(
    includeArchived: boolean,
  ): Promise<StockScreenRowDto[]> {
    const where = includeArchived ? '' : 'where i.deleted_at is null';
    const rows: Array<{
      id: string;
      name: string;
      unit: string;
      stock_quantity: string;
      min_stock: string;
      cost_per_unit_cents: number;
      deleted_at: Date | null;
      last_purchase_cost_cents: number | null;
      unit_locked: boolean;
    }> = await this.dataSource.query(
      `select
         i.id,
         i.name,
         i.unit,
         i.stock_quantity,
         i.min_stock,
         i.cost_per_unit_cents,
         i.deleted_at,
         lp.unit_cost_cents as last_purchase_cost_cents,
         (
           exists(select 1 from stock_movements sm where sm.ingredient_id = i.id)
           or exists(select 1 from product_ingredients pi where pi.ingredient_id = i.id)
         ) as unit_locked
       from ingredients i
       left join lateral (
         select unit_cost_cents
         from stock_movements
         where ingredient_id = i.id and type = 'purchase'
         order by created_at desc, id desc
         limit 1
       ) lp on true
       ${where}
       order by i.name`,
    );
    return rows.map((row) => ({
      ingredientId: row.id,
      name: row.name,
      unit: row.unit,
      stockQuantity: row.stock_quantity,
      minStock: row.min_stock,
      belowMinimum: Number(row.stock_quantity) <= Number(row.min_stock),
      costPerUnitCents: row.cost_per_unit_cents,
      lastPurchaseCostCents:
        row.last_purchase_cost_cents === null
          ? null
          : Number(row.last_purchase_cost_cents),
      archived: row.deleted_at !== null,
      unitLocked: row.unit_locked,
    }));
  }
}
