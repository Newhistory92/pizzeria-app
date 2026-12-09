import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

/** Respuesta de `GET /loyalty/me`. */
export interface LoyaltyBalanceDto {
  stamps: number;
  rewards: Array<{
    id: string;
    name: string;
    description: string;
    stampsRequired: number;
    affordable: boolean;
  }>;
}

/**
 * Fila de `loyalty_rewards` ya validada (activa y con producto/tamaño/masa
 * completos) — lo que devuelve `findRedeemableReward`, y lo que
 * `OrdersService.resolvePricing`/`createOrder` usan tanto para armar la
 * línea de precio del premio como para el canje real (Task 6).
 */
export interface RewardLineRow {
  id: string;
  name: string;
  stampsRequired: number;
  productId: string;
  sizeId: string;
  crustId: string;
}

/** Fila cruda de `loyalty_rewards`, tal como vuelve de `dataSource.query`. */
interface LoyaltyRewardRow {
  id: string;
  name: string;
  stamps_required: number;
  description: string;
  active: boolean;
  product_id: string | null;
  size_id: string | null;
  crust_id: string | null;
}

/** Fila de `loyalty_rewards` activa, para el catálogo de `balanceDto`. */
interface ActiveRewardRow {
  id: string;
  name: string;
  description: string;
  stamps_required: number;
}

/**
 * Programa de sellos de fidelidad (Task 6 del plan de marketing): saldo
 * (suma del ledger `loyalty_stamp_events`, nunca una columna de saldo
 * propia — así nunca puede desincronizarse del historial real), lookup del
 * premio canjeable (centraliza la validación que `OrdersService.resolvePricing`
 * tenía inline desde Task 4), el candado de `users` para el canje atómico, y
 * el canje/otorgamiento en sí.
 *
 * SQL crudo parametrizado vía `@InjectDataSource()`/el `manager` de la
 * transacción del caller (nunca un `Repository<...>`), misma convención que
 * `DiscountEvaluatorService`/`OrderDiscountsService`.
 */
@Injectable()
export class LoyaltyService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Suma de los `delta` del ledger para este usuario. Sin lock — una
   * lectura de sólo consulta (`GET /loyalty/me`) o, dentro de `redeem`, una
   * lectura que ya corre DESPUÉS de que el caller tomó el lock de `users`
   * (`lockUserForStamps`), así que acá no hace falta lockear de nuevo.
   */
  async balanceFor(userId: string, manager?: EntityManager): Promise<number> {
    const runner = manager ?? this.dataSource;
    const [row]: Array<{ balance: string }> = await runner.query(
      `select coalesce(sum(delta), 0)::int as balance
         from loyalty_stamp_events
        where user_id = $1`,
      [userId],
    );
    return Number(row.balance);
  }

  /**
   * `GET /loyalty/me`: saldo + catálogo de premios activos, cada uno
   * marcado con `affordable` según ESE saldo. Sin transacción ni lock: es
   * una lectura informativa, no el momento del canje (eso es `redeem`,
   * dentro de la transacción de `createOrder`).
   */
  async balanceDto(userId: string): Promise<LoyaltyBalanceDto> {
    const stamps = await this.balanceFor(userId);
    const rewardRows: ActiveRewardRow[] = await this.dataSource.query(
      `select id, name, description, stamps_required
         from loyalty_rewards
        where active = true
        order by stamps_required asc`,
    );
    return {
      stamps,
      rewards: rewardRows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        stampsRequired: row.stamps_required,
        affordable: stamps >= row.stamps_required,
      })),
    };
  }

  /**
   * Premio activo y completamente determinado (producto/tamaño/masa, los
   * tres no nulos) — exactamente la validación que `OrdersService.resolvePricing`
   * hacía inline desde Task 4 (antes de que este servicio existiera),
   * centralizada acá y ahora la única copia en todo el código.
   */
  async findRedeemableReward(
    rewardId: string,
    manager?: EntityManager,
  ): Promise<RewardLineRow> {
    const runner = manager ?? this.dataSource;
    const [row]: LoyaltyRewardRow[] = await runner.query(
      `select id, name, stamps_required, description, active, product_id, size_id, crust_id
         from loyalty_rewards
        where id = $1`,
      [rewardId],
    );
    if (
      !row ||
      !row.active ||
      row.product_id === null ||
      row.size_id === null ||
      row.crust_id === null
    ) {
      throw new NotFoundException(
        `Premio ${rewardId} no encontrado o no canjeable`,
      );
    }
    return {
      id: row.id,
      name: row.name,
      stampsRequired: row.stamps_required,
      productId: row.product_id,
      sizeId: row.size_id,
      crustId: row.crust_id,
    };
  }

  /**
   * Row lock sobre `users` para serializar el canje (dos pedidos del mismo
   * cliente, en paralelo, redimiendo el mismo premio con saldo justo para
   * uno solo). Llamar SIEMPRE después del lock de `coupons`, nunca antes —
   * orden fijo del plan (ver el comentario de `createOrder` en
   * `OrdersService`): entre `coupons` y `users`, `coupons` va primero.
   *
   * Final review, Important 1: también hay que llamarlo ANTES de cualquier
   * insert de esa misma transacción que referencie `users` por FK (el de
   * `orders` incluido) — un insert así toma, implícitamente, un `FOR KEY
   * SHARE` sobre la fila de `users`, que choca con el `FOR UPDATE` de este
   * lock y deadlockea (Postgres: `40P01`) si se pide después. `createOrder`
   * en `OrdersService` lo toma, por eso, inmediatamente después del lock de
   * `coupons` y antes de `resolvePricing`/cualquier insert — nunca recién
   * antes del canje.
   */
  async lockUserForStamps(manager: EntityManager, userId: string): Promise<void> {
    await manager.query(`select id from users where id = $1 for update`, [
      userId,
    ]);
  }

  /**
   * Canje de verdad: evento negativo (`-stampsRequired`) + fila de
   * `loyalty_redemptions`, dentro de la transacción de `createOrder` y
   * DESPUÉS de que el caller ya tomó `lockUserForStamps` — esa fila lockeada
   * es lo que hace que el chequeo de saldo de acá sea seguro ante dos
   * pedidos concurrentes del mismo usuario: el segundo espera el lock, y
   * para cuando lo consigue ya ve el evento negativo que escribió el
   * primero.
   */
  async redeem(
    manager: EntityManager,
    userId: string,
    orderId: string,
    reward: RewardLineRow,
  ): Promise<void> {
    const balance = await this.balanceFor(userId, manager);
    if (balance < reward.stampsRequired) {
      throw new ConflictException(
        'El saldo de sellos no alcanza para canjear este premio',
      );
    }
    await manager.query(
      `insert into loyalty_stamp_events (user_id, delta, order_id)
       values ($1, $2, $3)`,
      [userId, -reward.stampsRequired, orderId],
    );
    await manager.query(
      `insert into loyalty_redemptions (user_id, reward_id, order_id)
       values ($1, $2, $3)`,
      [userId, reward.id, orderId],
    );
  }

  /** +1 sello por pedido entregado, enganchado desde `writeTransition`. */
  async grantForDelivered(
    manager: EntityManager,
    orderId: string,
    userId: string,
  ): Promise<void> {
    await manager.query(
      `insert into loyalty_stamp_events (user_id, delta, order_id)
       values ($1, 1, $2)`,
      [userId, orderId],
    );
  }

  /**
   * Task 7: devuelve los sellos de un pedido que murió sin completar la
   * venta (cancelado/rechazado/expirado — nunca `delivered`, donde el
   * sello se OTORGA en vez de devolverse, ver `grantForDelivered`).
   *
   * Primero lee las redenciones TODAVÍA vivas del pedido (`released_at is
   * null`) bajo lock — si no hay ninguna, no hace nada: ni el pedido
   * canjeó un premio, ni queda algo pendiente de liberar. Esa misma
   * lectura es la guardia de idempotencia: una segunda llamada sobre el
   * mismo pedido (dentro de la misma transacción o en una corrida
   * posterior) ya no encuentra filas vivas, así que no inserta un segundo
   * evento compensatorio — nunca se basa en qué eventos ya existen en el
   * ledger, que quedan intactos como historial.
   *
   * El evento compensatorio es UNO solo por pedido, igual a la suma de los
   * `delta` negativos que el/los canje(s) de ESTE pedido escribieron
   * (`redeem`) — no un evento por redención — para que el ledger quede
   * balanceado (saldo devuelto == saldo gastado) sin inflar la cantidad de
   * filas si alguna vez un pedido canjea más de un premio.
   */
  async releaseForOrder(manager: EntityManager, orderId: string): Promise<void> {
    const liveRedemptions: Array<{ user_id: string }> = await manager.query(
      `select user_id from loyalty_redemptions
        where order_id = $1 and released_at is null
        for update`,
      [orderId],
    );
    if (liveRedemptions.length === 0) {
      return;
    }
    const userId = liveRedemptions[0].user_id;

    const [{ negative_total }]: Array<{ negative_total: string }> =
      await manager.query(
        `select coalesce(sum(delta), 0)::int as negative_total
           from loyalty_stamp_events
          where order_id = $1 and delta < 0`,
        [orderId],
      );
    const compensation = -Number(negative_total);

    await manager.query(
      `update loyalty_redemptions set released_at = now()
        where order_id = $1 and released_at is null`,
      [orderId],
    );
    await manager.query(
      `insert into loyalty_stamp_events (user_id, delta, order_id)
       values ($1, $2, $3)`,
      [userId, compensation, orderId],
    );
  }
}
