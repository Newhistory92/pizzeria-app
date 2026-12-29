import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  PriceItemInput,
  PricedHalf,
  PricedItem,
  PricedModifier,
  PricingService,
} from '../pricing/pricing.service';
import { STORE_SETTINGS_ID, StoreHoursService } from '../store/store-hours.service';
import { StoreSettings } from '../store/entities/store-settings.entity';
import { FinanceService } from '../finance/finance.service';
import { PaymentStatus } from '../payments/entities/payment.entity';
import {
  MERCADO_PAGO_CLIENT,
  MercadoPagoClient,
} from '../payments/mercado-pago.client';
import { InventoryService } from '../inventory/inventory.service';
import { OrderStatus, PaymentMethod } from './entities/order.entity';
import { UserRole } from '../auth/entities/user.entity';
import { AccessTokenPayload } from '../../common/roles.guard';
import { canTransition } from './order-state-machine';
import { ZoneResolverService } from '../delivery/zone-resolver.service';
import { OrderEventsService } from '../realtime/order-events.service';
import { OrdersGateway } from '../realtime/orders.gateway';
import { CombosService } from '../catalog/combos.service';
import {
  CouponRejectionReason,
  DiscountEvaluatorService,
  EvaluatedDiscount,
} from '../promotions/discount-evaluator.service';
import { DiscountOrigin } from '../promotions/entities/order-discount.entity';
import { QuoteTokenService } from '../promotions/quote-token.service';
import {
  AppliedDiscount,
  OrderDiscountsService,
} from '../promotions/order-discounts.service';
import { LoyaltyService, RewardLineRow } from '../promotions/loyalty.service';

/**
 * Señal interna para distinguir, en el `catch` de `createOrder`, un fallo de
 * `MercadoPagoClient.createPreference` (⇒ 502) de cualquier otro error que
 * burbujee desde la transacción. No se exporta: es un detalle de
 * implementación de este archivo.
 */
class MercadoPagoPreferenceError extends Error {}

/** Código de error de Postgres para violación de unique constraint. */
const UNIQUE_VIOLATION = '23505';

export interface CreateOrderInput {
  idempotencyKey: string;
  addressId: string;
  paymentMethod: PaymentMethod;
  /** Sólo aplica con `paymentMethod = cash`. */
  cashChangeForCents?: number;
  /** Lo que el cliente vio en el paso 2 del checkout. */
  quotedDeliveryFeeCents?: number;
  items: PriceItemInput[];
  /** Cuatro campos nuevos de Task 5 — combos, cupón, premio, y el token de `POST /orders/quote` a honrar si todavía no venció. */
  comboIds?: string[];
  couponCode?: string;
  loyaltyRewardId?: string;
  quoteToken?: string;
}

export interface OrderDto {
  id: string;
  /** Número correlativo legible (Task 1 del plan de dashboard de cocina), p. ej. "#1043" — nunca se asigna acá, sale de `orders.order_number`. */
  orderNumber: number;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  address: { formattedAddress: string; referenceNote: string | null };
  items: PricedItem[]; // reconstruido desde el snapshot al leer con GET
  /** Descuentos aplicados (Task 5), aditivo: sin `sourceId`, el cliente sólo necesita el nombre con el que se le aplicó cada uno. */
  discounts: AppliedDiscountDto[];
  createdAt: string;
  checkoutUrl?: string; // sólo Mercado Pago (Task 8)
  /** Código de 4 caracteres que el cliente le dicta al repartidor en la puerta (Task 1, rebanada 3 — `orders.delivery_code`, generado por la base). */
  deliveryCode: string;
  /** Historial de transiciones de estado, del más viejo al más nuevo. Nunca expone quién lo movió (`changed_by_user_id`): eso es un detalle interno, no algo que el cliente necesite ver. */
  statusHistory: Array<{ status: OrderStatus; at: string }>;
  /** Calificación del pedido (Task 13), null si todavía no se calificó. `order_ratings.order_id` es `UNIQUE`, así que nunca hay más de una. */
  rating: { stars: number; comment: string | null; createdAt: string } | null;
}

/**
 * Filtro de `findHistory` (Task 1 del plan de fundaciones del dashboard):
 * `statuses` ausente o vacío no filtra por estado (a diferencia de
 * `findForKitchen`, que siempre acota a `KITCHEN_STATUSES`, acá "todos" es
 * un resultado válido e intencional — es un historial, no una cola).
 * `from`/`to` son días comerciales (`YYYY-MM-DD`), nunca fechas de
 * calendario puras — ver el comentario de `findHistory`. `limit`/`offset`
 * ya vienen resueltos (defaults aplicados, formato validado) del
 * controller; `findHistory` todavía les aplica el techo de `limit`
 * (defensa en profundidad, por si algún otro caller futuro no pasara por
 * ese controller).
 */
export interface OrderHistoryFilter {
  statuses?: OrderStatus[];
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}

export interface OrderHistoryPage {
  orders: OrderDto[];
  total: number;
}

/** Input de `quoteOrder` (Task 4): la misma forma de carrito que va a aceptar `createOrder`, sin los campos exclusivos del pago. */
export interface QuoteOrderInput {
  addressId: string;
  items: PriceItemInput[];
  comboIds?: string[];
  couponCode?: string;
  loyaltyRewardId?: string;
  /** Lo que el cliente vio en un paso previo del checkout. */
  quotedDeliveryFeeCents?: number;
}

export interface AppliedDiscountDto {
  origin: DiscountOrigin;
  labelSnapshot: string;
  amountCents: number;
}

export interface OrderQuoteDto {
  subtotalCents: number;
  deliveryFeeCents: number;
  discounts: AppliedDiscountDto[];
  discountTotalCents: number;
  totalCents: number;
  couponRejectionReason: CouponRejectionReason | null;
  quoteToken: string;
  quoteExpiresAt: string; // ISO
}

/**
 * Resultado compartido de cotizar un carrito: combos ya expandidos y a
 * precio fijo, línea del premio (si vino `loyaltyRewardId`) ya sumada,
 * envío ya resuelto por la regla de siempre, y el descuento competitivo
 * (promo/cupón) ya evaluado. Lo devuelve `resolvePricing` (privado) y lo
 * consume `quoteOrder` (Task 4); `createOrder` (Tasks 5/6) lo va a reusar
 * para no reimplementar esta misma orquestación al crear el pedido de
 * verdad.
 */
interface PricingResolution {
  items: PricedItem[]; // con el precio de combo ya aplicado
  comboNames: Array<string | null>; // alineado con items
  /**
   * Task 2: `input.comboIds` tal cual (con repetidos — un id repetido es
   * más de una unidad del mismo combo), junto con el precio fijo y el
   * nombre de CADA posición, alineados entre sí y con `comboIds` — los
   * tres salen de la MISMA llamada a `CombosService.expandCombos` que ya
   * hizo `resolvePricing` para cotizar, para que lo que se graba en
   * `order_combos` sea exactamente lo que se cobró (nunca una segunda
   * lectura de `combos`, que podría ver un precio distinto si cambió entre
   * medio). Vacíos si el pedido no llevó combos.
   */
  comboIds: string[];
  fixedPriceByCombo: number[];
  nameByCombo: string[];
  rewardLineIndex: number | null;
  /** `name` del premio, para el `labelSnapshot` del descuento `loyalty_reward`; null si no hay premio. */
  rewardLabelSnapshot: string | null;
  subtotalCents: number;
  nonComboSubtotalCents: number;
  deliveryFeeCents: number;
  competitive: EvaluatedDiscount | null;
  /**
   * Monto exacto de la línea del premio (su `lineTotalCents` a precio de
   * lista) — el diseño (sección "Los sellos") es explícito: el premio entra
   * como una línea normal a precio de lista y el orquestador registra un
   * descuento de ESE monto con origen `loyalty_reward`, para que el ítem
   * termine neto $0 sin que `PricingService` necesite saber que la
   * fidelidad existe. 0 si no hay premio. El canje de verdad (chequear
   * saldo, descontar sellos, registrar el redemption) sigue siendo Task 6;
   * esto es sólo plata, no escritura.
   */
  rewardDiscountCents: number;
  couponRejectionReason: CouponRejectionReason | null;
  /**
   * Fila validada del premio (Task 6, vía `LoyaltyService.findRedeemableReward`)
   * — null si no vino `loyaltyRewardId`. `createOrder` la reusa para el canje
   * real (`LoyaltyService.redeem`), después de `insertItems`, sin volver a
   * leer `loyalty_rewards` una segunda vez.
   */
  reward: RewardLineRow | null;
}

/** Fila de `orders` que lee `loadOrderDtos` (columnas snake_case). */
interface OrderSnapshotRow {
  id: string;
  order_number: number;
  user_id: string;
  status: OrderStatus;
  payment_method: PaymentMethod;
  subtotal_cents: number;
  delivery_fee_cents: number;
  discount_total_cents: number;
  total_cents: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  address_formatted_snapshot: string;
  address_reference_snapshot: string | null;
  created_at: Date;
  rider_id: string | null;
  delivery_code: string;
}

/**
 * Estados que ve el kanban de cocina (final review, Important 4): sólo los
 * pedidos ACTIVOS — ya pagos (o en efectivo) y todavía no terminados.
 * Quedan afuera `pending_payment` (todavía no es trabajo de cocina) y los
 * cuatro terminales (`delivered`/`cancelled`/`rejected`/`expired`), que
 * antes se devolvían todos, para siempre, en cada carga del kanban.
 */
const KITCHEN_STATUSES: OrderStatus[] = [
  OrderStatus.PENDING_ACCEPTANCE,
  OrderStatus.ACCEPTED,
  OrderStatus.READY,
  OrderStatus.ON_THE_WAY,
];

/**
 * Estados que ve la cola del repartidor (Task 2): sólo los que tiene algo
 * para hacer. `ACCEPTED` queda afuera a propósito (todavía se está
 * cocinando: no hay nada que el repartidor pueda hacer) y los cuatro
 * terminales también, igual criterio que `KITCHEN_STATUSES` arriba.
 */
const RIDER_STATUSES: OrderStatus[] = [OrderStatus.READY, OrderStatus.ON_THE_WAY];

/** Techo de `findHistory` (Task 1 del plan de fundaciones del dashboard): ver su comentario. */
const MAX_HISTORY_LIMIT = 200;

interface AddressForOrderRow {
  id: string;
  formatted_address: string;
  reference_note: string | null;
  lat: number;
  lng: number;
  delivery_zone_id: string;
  delivery_fee_cents: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
}

/**
 * Creación y lectura de pedidos. `createOrder` resuelve la dirección del
 * usuario, valida que el local esté abierto y tomando pedidos, cotiza vía
 * `resolvePricing` (combos + premio + `PricingService`, nunca confía en un
 * precio mandado por el cliente), valida el mínimo de compra, decide el
 * descuento competitivo (fresco u honrado de una cotización previa, Task 5
 * — ver `resolveCompetitiveDiscount`) y, si todo pasa, inserta el pedido
 * completo (pedido + descuentos + ítems + mitades + modificadores +
 * consumo de insumos + primera fila de historial + pago) en una sola
 * transacción.
 *
 * Camino de Mercado Pago (Task 8): el pedido queda en `pending_payment` con
 * `expires_at` a 30 minutos, y la preferencia de Checkout Pro
 * (`MercadoPagoClient.createPreference`) se pide DENTRO de esa misma
 * transacción — si Mercado Pago falla, se revierte todo lo insertado (no
 * queda ningún pedido a medio crear) y se responde `BadGatewayException`
 * (502). `cashChangeForCents` no aplica a este camino (400 si se manda).
 *
 * Idempotencia: `orders.idempotency_key` tiene un `UNIQUE`. Una segunda
 * llamada con la misma clave hace que el `insert into orders` viole esa
 * constraint (código `23505`, mismo patrón que `CatalogService`); como
 * Postgres aborta la transacción completa ante ese error, el pedido repetido
 * nunca llega a insertar nada (ítems, pago, etc.) — se detecta afuera de la
 * transacción ya revertida y se devuelve el pedido original con 201, sin
 * tocar nada.
 *
 * Nota sobre `PricingService.priceOrder`, `ZoneResolverService` (final
 * review, Important 5) y `storeHours.isOpenAt`/
 * `storeSettingsRepo`: corren en su propia conexión del pool, fuera del
 * cliente transaccional que usa el resto de este método (`PricingService`
 * usa su propio `DataSource.query()` — no un `EntityManager` de
 * transacción, y no se modifica acá por ser de Task 2; `storeHours`/
 * `storeSettingsRepo` son servicios/repositorios inyectados, no el
 * `manager` de la transacción). Son lecturas puras (catálogo y
 * configuración del local), sin escrituras, así que no comprometen la
 * atomicidad de las escrituras (pedido + ítems + pago), que sí corren
 * todas dentro de la misma transacción y se revierten juntas ante
 * cualquier error. Leerlas vía servicios/repositorios inyectados (en vez
 * de SQL crudo contra el `manager`) además permite reemplazarlas por un
 * stub en tests (`overrideProvider`, ver `orders-create.e2e-spec.ts`) sin
 * depender de las filas reales de `business_hours`/`store_settings`, que
 * otros specs e2e mutan concurrentemente en sus propios tests.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pricingService: PricingService,
    private readonly storeHours: StoreHoursService,
    @InjectRepository(StoreSettings)
    private readonly storeSettingsRepo: Repository<StoreSettings>,
    @Inject(MERCADO_PAGO_CLIENT)
    private readonly mercadoPago: MercadoPagoClient,
    private readonly zoneResolver: ZoneResolverService,
    private readonly orderEvents: OrderEventsService,
    private readonly gateway: OrdersGateway,
    private readonly inventoryService: InventoryService,
    private readonly combosService: CombosService,
    private readonly discountEvaluator: DiscountEvaluatorService,
    private readonly quoteTokenService: QuoteTokenService,
    private readonly orderDiscountsService: OrderDiscountsService,
    private readonly loyaltyService: LoyaltyService,
    private readonly financeService: FinanceService,
  ) {}

  async createOrder(userId: string, input: CreateOrderInput): Promise<OrderDto> {
    const isMercadoPago = input.paymentMethod === PaymentMethod.MERCADOPAGO;

    if (isMercadoPago && input.cashChangeForCents !== undefined) {
      // `cashChangeForCents` sólo tiene sentido si hay plata física de por
      // medio: un pedido de Mercado Pago se cobra online, nunca con vuelto.
      throw new BadRequestException(
        'cashChangeForCents sólo aplica a pedidos en efectivo',
      );
    }

    try {
      const dto = await this.dataSource.transaction(async (manager) => {
        const address = await this.resolveAddress(
          manager,
          input.addressId,
          userId,
        );

        const isOpen = await this.storeHours.isOpenAt(new Date());
        if (!isOpen) {
          throw new ConflictException('El local está cerrado en este momento');
        }

        // Vía el repositorio inyectado (no `manager.query`), igual que
        // `storeHours.isOpenAt` arriba: así los tests pueden reemplazar
        // este repositorio por un stub (`overrideProvider`, ver
        // `orders-create.e2e-spec.ts`) sin depender de la fila real de
        // `store_settings`, que otros specs e2e (`store.e2e-spec.ts`)
        // mutan concurrentemente en sus propios tests.
        const settings = await this.storeSettingsRepo.findOneBy({
          id: STORE_SETTINGS_ID,
        });
        if (!settings?.acceptingOrders) {
          throw new ConflictException(
            'No estamos aceptando pedidos en este momento',
          );
        }

        // Task 5: el candado de `coupons` SIEMPRE antes de `resolvePricing`
        // (que internamente evalúa el cupón sin lockearlo) cuando vino un
        // `couponCode` — regla de orden de locks fijada por el plan: entre
        // `coupons` y `users` (el lock de `users` es de Task 6, para los
        // sellos), `coupons` va siempre primero. Si el código no matchea
        // ninguna fila no hay nada que lockear ni que bloquee: el evaluador,
        // más abajo, va a devolver `couponRejectionReason: 'not_found'`.
        if (input.couponCode) {
          await manager.query(
            `select id from coupons where lower(code) = lower($1) for update`,
            [input.couponCode],
          );
        }

        // Final review, Important 1: el candado de `users` para el canje de
        // fidelidad (`lockUserForStamps`) se toma ACÁ, inmediatamente después
        // del de `coupons` y ANTES de cualquier insert (`orders`,
        // `coupon_redemptions`, `order_items`, etc.). No se puede retrasarlo
        // hasta justo antes de `redeem` (como estaba antes): el insert en
        // `orders` ya toma, vía la FK a `users`, un lock implícito `FOR KEY
        // SHARE` sobre esa misma fila; si dos pedidos concurrentes del MISMO
        // usuario canjean un premio, cada uno inserta su `orders` primero
        // (tomando `FOR KEY SHARE`) y después pide `FOR UPDATE` — un
        // deadlock clásico (Postgres aborta uno con `40P01`), no una mera
        // espera. Tomarlo acá, antes de cualquier insert, es lo que evita
        // que el `FOR UPDATE` de abajo choque con un `FOR KEY SHARE` que esta
        // misma transacción ya haya tomado. El costo es sostener el lock un
        // poco más de tiempo (incluye `resolvePricing`, los inserts, etc.) —
        // ese costo es aceptado a propósito: la alternativa es el deadlock.
        // Sólo se toma si vino `loyaltyRewardId` (si no, no hay canje y nada
        // que proteger).
        if (input.loyaltyRewardId) {
          await this.loyaltyService.lockUserForStamps(manager, userId);
        }

        // Task 5: `resolvePricing` reemplaza el llamado directo a
        // `pricingService.priceOrder` que este método tenía antes — ya
        // incluye los combos expandidos a precio fijo, la línea del premio
        // (si vino `loyaltyRewardId`) y el descuento competitivo (promo/
        // cupón) evaluado, todo dentro de esta misma transacción (`manager`).
        const when = new Date();
        const resolution = await this.resolvePricing(
          userId,
          input,
          when,
          manager,
        );
        const deliveryFeeCents = resolution.deliveryFeeCents;

        if (resolution.subtotalCents < Number(settings.minOrderAmountCents)) {
          throw new BadRequestException(
            'El pedido no alcanza el mínimo de compra',
          );
        }

        // Task 5: decide si el descuento competitivo fresco (promo/cupón) o
        // el honrado de una cotización previa (`quote_honor`) es el que se
        // aplica — ver el comentario de `resolveCompetitiveDiscount`.
        const competitiveResolution = await this.resolveCompetitiveDiscount(
          input,
          userId,
          resolution,
          manager,
        );

        const discountsToApply: AppliedDiscount[] = [];
        if (
          competitiveResolution.discount &&
          competitiveResolution.discount.amountCents > 0
        ) {
          discountsToApply.push(competitiveResolution.discount);
        }
        // El premio SIEMPRE se registra si se canjeó, sin importar si el
        // competitivo salió del fresco o de un honrado de cotización (el
        // premio nunca viaja en el token de cotización, ver el comentario de
        // `QuoteTokenService`): se SUMA, nunca compite por el mismo cupo.
        if (resolution.rewardLineIndex !== null) {
          discountsToApply.push({
            origin: DiscountOrigin.LOYALTY_REWARD,
            sourceId: input.loyaltyRewardId ?? null,
            labelSnapshot: resolution.rewardLabelSnapshot ?? '',
            amountCents: resolution.rewardDiscountCents,
          });
        }

        const discountTotalCents = discountsToApply.reduce(
          (sum, discount) => sum + discount.amountCents,
          0,
        );
        const totalCents =
          resolution.subtotalCents + deliveryFeeCents - discountTotalCents;
        // Defensa en profundidad (el tope de cada descuento contra
        // `nonComboSubtotalCents`/`deliveryFeeCents`, en
        // `DiscountEvaluatorService`/acá mismo para el honrado, ya garantiza
        // matemáticamente que esto nunca pasa): `PricingService.priceOrder`
        // ya no corre una segunda vez sobre el total final (ver el
        // comentario de `resolvePricing`), así que este método es quien
        // tiene que seguir validando el mismo invariante que antes protegía
        // su propio llamado a `priceOrder`.
        if (totalCents < 0) {
          throw new BadRequestException(
            'El total del pedido no puede ser negativo',
          );
        }

        let cashChangeForCents: number | null = null;
        if (!isMercadoPago && input.cashChangeForCents !== undefined) {
          if (input.cashChangeForCents < totalCents) {
            throw new BadRequestException(
              'El vuelto debe ser mayor o igual al total del pedido',
            );
          }
          cashChangeForCents = input.cashChangeForCents;
        }

        const status = isMercadoPago
          ? OrderStatus.PENDING_PAYMENT
          : OrderStatus.PENDING_ACCEPTANCE;

        // `expires_at` sólo aplica al camino de Mercado Pago (esperando el
        // webhook, Task 9/11): un pedido en efectivo nunca expira. La
        // expresión SQL va embebida en el texto del query (no como
        // parámetro): es uno de dos literales fijos, nunca interpolación de
        // un valor externo. Usa `now()` (no un timestamp calculado en JS)
        // para que quede sobre la MISMA marca de tiempo que el default de
        // `created_at` — dentro de una transacción, `now()` es estable
        // (devuelve el inicio de la transacción) así que ambas columnas
        // terminan separadas por EXACTAMENTE 30 minutos, sin el drift de
        // microsegundos que tendría comparar dos relojes JS/SQL distintos.
        const expiresAtSql = isMercadoPago
          ? `now() + interval '30 minutes'`
          : 'null';

        const [orderRow]: Array<{
          id: string;
          order_number: number;
          created_at: Date;
          expires_at: Date | null;
          delivery_code: string;
        }> =
          await manager.query(
            `insert into orders (
               user_id, address_id, address_formatted_snapshot, address_reference_snapshot,
               address_lat, address_lng, delivery_zone_id, eta_min_minutes, eta_max_minutes,
               status, subtotal_cents, delivery_fee_cents, discount_total_cents, total_cents,
               payment_method, idempotency_key, quote_jti, expires_at
             ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,${expiresAtSql})
             returning id, order_number, created_at, expires_at, delivery_code`,
            [
              userId,
              address.id,
              address.formatted_address,
              address.reference_note,
              address.lat,
              address.lng,
              address.delivery_zone_id,
              address.eta_min_minutes,
              address.eta_max_minutes,
              status,
              resolution.subtotalCents,
              deliveryFeeCents,
              discountTotalCents,
              totalCents,
              input.paymentMethod,
              input.idempotencyKey,
              competitiveResolution.quoteJti,
            ],
          );

        // Task 5: registra lo que efectivamente se aplicó. Sólo cuando el
        // ganador real (no el honrado) tiene `origin = 'coupon'` se consume
        // el uso — un honrado nunca consume, porque ni la promo ni el cupón
        // estuvieron realmente vigentes en este pedido (ver el comentario de
        // `resolveCompetitiveDiscount`).
        await this.orderDiscountsService.insertForOrder(
          manager,
          orderRow.id,
          discountsToApply,
        );
        if (competitiveResolution.consumeCoupon) {
          await manager.query(
            `insert into coupon_redemptions (coupon_id, user_id, order_id)
             values ($1, $2, $3)`,
            [competitiveResolution.discount!.sourceId, userId, orderRow.id],
          );
        }

        await this.insertItems(
          manager,
          orderRow.id,
          resolution.items,
          resolution.comboNames,
        );

        // Task 2 (dashboard de marketing): una fila por combo DISTINTO
        // pedido — `order_items` sólo guarda las líneas ya expandidas, sin
        // nada que diga "esto fue 1 unidad del combo X" (ver el comentario
        // de `insertOrderCombos`).
        await this.insertOrderCombos(
          manager,
          orderRow.id,
          resolution.comboIds,
          resolution.fixedPriceByCombo,
          resolution.nameByCombo,
        );

        // Task 6: el canje del premio de fidelidad, sólo si se pidió uno
        // (`resolution.rewardLineIndex !== null` ⇔ vino `loyaltyRewardId` y
        // `resolvePricing` ya lo validó vía `LoyaltyService.findRedeemableReward`).
        // Va DESPUÉS de `insertItems` porque `redeem` necesita `orderRow.id`
        // para `loyalty_redemptions.order_id` — nunca antes. El candado de
        // `users` (`lockUserForStamps`) ya se tomó mucho más arriba, justo
        // después del de `coupons` y antes de cualquier insert (ver el
        // comentario ahí — Final review, Important 1): acá sólo falta el
        // chequeo de saldo y el canje en sí, protegidos por ese lock que ya
        // está en pie.
        if (resolution.rewardLineIndex !== null) {
          await this.loyaltyService.redeem(
            manager,
            userId,
            orderRow.id,
            resolution.reward!,
          );
        }

        // Task 2 (stock por receta): se congela el consumo de insumos AHORA,
        // dentro de la misma transacción, con los ids que `resolution.items`
        // todavía tiene — `order_items`/`order_item_halves` (recién
        // insertados arriba) sólo guardan nombres, nunca ids de catálogo, así
        // que ésta es la única oportunidad de resolver la receta de este
        // pedido. Si el pedido no se crea (rollback), este insert tampoco.
        await this.inventoryService.freezeConsumption(
          manager,
          orderRow.id,
          resolution.items,
        );

        const [historyRow]: Array<{ created_at: Date }> = await manager.query(
          `insert into order_status_history (order_id, status, changed_by_user_id)
           values ($1, $2, null)
           returning created_at`,
          [orderRow.id, status],
        );

        await manager.query(
          `insert into payments (order_id, provider, status, amount_cents, cash_change_for_cents, idempotency_key)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            orderRow.id,
            input.paymentMethod,
            PaymentStatus.PENDING,
            totalCents,
            cashChangeForCents,
            input.idempotencyKey,
          ],
        );

        // La preferencia se pide DENTRO de la transacción: si Mercado Pago
        // falla, lanzar acá revierte todo lo insertado arriba (pedido,
        // ítems, historial, pago) en vez de dejar un pedido a medio crear.
        let checkoutUrl: string | undefined;
        if (isMercadoPago) {
          let preference;
          try {
            preference = await this.mercadoPago.createPreference({
              orderId: orderRow.id,
              totalCents,
              description: `Pedido ${orderRow.id}`,
              // Final review, Critical 2: el link de pago vence en el MISMO
              // instante que el pedido (el `expires_at` que Postgres acaba
              // de calcular, no un segundo reloj en JS).
              expiresAt: orderRow.expires_at!,
            });
          } catch {
            throw new MercadoPagoPreferenceError();
          }
          checkoutUrl = preference.initPoint;

          // Final review, Important 3: se persiste en la MISMA transacción
          // lo que devolvió Mercado Pago, para que un reintento idempotente
          // (respuesta perdida en la red) o un `GET /orders/:id` devuelvan
          // el mismo `checkoutUrl` (ver `loadOrderDto`).
          await manager.query(
            `update payments set mp_preference_id = $1, checkout_url = $2 where order_id = $3`,
            [preference.id, preference.initPoint, orderRow.id],
          );
        }

        return {
          id: orderRow.id,
          orderNumber: orderRow.order_number,
          status,
          paymentMethod: input.paymentMethod,
          paymentStatus: PaymentStatus.PENDING,
          subtotalCents: resolution.subtotalCents,
          deliveryFeeCents,
          discountTotalCents,
          totalCents,
          etaMinMinutes: address.eta_min_minutes,
          etaMaxMinutes: address.eta_max_minutes,
          address: {
            formattedAddress: address.formatted_address,
            referenceNote: address.reference_note,
          },
          items: resolution.items,
          deliveryCode: orderRow.delivery_code,
          statusHistory: [{ status, at: historyRow.created_at.toISOString() }],
          rating: null,
          discounts: discountsToApply.map((discount) => ({
            origin: discount.origin,
            labelSnapshot: discount.labelSnapshot,
            amountCents: discount.amountCents,
          })),
          createdAt: orderRow.created_at.toISOString(),
          ...(checkoutUrl !== undefined ? { checkoutUrl } : {}),
        };
      });

      // Fuera de la transacción (ya confirmada): el camino en efectivo nace
      // directo en `pending_acceptance` sin pasar por `transition()` (Task
      // 3), así que es este método el que tiene que avisarle a cocina. El
      // camino de Mercado Pago nace en `pending_payment` — todavía no es
      // trabajo de cocina, y pasa a serlo recién cuando el webhook lo mueva
      // a `pending_acceptance` vía `transition()` (ese llamado ya está
      // cubierto ahí, no acá).
      //
      // Final review, Important 2: `sendPush = false` acá (y sólo acá). Un
      // pedido en efectivo todavía no cobró nada, y el copy de
      // `pending_acceptance` ("Recibimos tu pago") es el de la aprobación
      // del webhook de Mercado Pago — un push falso de "ya pagaste" en este
      // call site. El evento de cocina (`kitchen:order-new`) no se toca: va
      // siempre, incondicional, dentro de `emitStatusChanged`.
      if (!isMercadoPago) {
        await this.orderEvents.emitStatusChanged(dto, userId, false);
      }

      return dto;
    } catch (error) {
      if (error instanceof MercadoPagoPreferenceError) {
        throw new BadGatewayException(
          'No se pudo generar la preferencia de pago en Mercado Pago',
        );
      }
      if (this.isUniqueViolation(error)) {
        const existing = await this.findOrderDtoByIdempotencyKey(
          input.idempotencyKey,
          userId,
        );
        if (existing) {
          return existing;
        }
      }
      throw error;
    }
  }

  /**
   * Cotización firmada (Task 4): el mismo motor de precios que `createOrder`
   * usaría, pero de sólo lectura — nunca abre transacción, nunca escribe
   * nada (ni `coupon_redemptions`, ni `loyalty_stamp_events`, ni
   * `order_discounts`). Devuelve el desglose completo del carrito más un
   * token HMAC (`QuoteTokenService.sign`) que lleva el descuento competitivo
   * (promo/cupón) vigente en este instante junto con la huella del carrito,
   * para que `createOrder` (Tasks 5/6) pueda honrarlo si el cliente vuelve a
   * pedir con el mismo carrito antes de que venza (decisión 7, "nunca peor
   * que lo cotizado") — el premio de fidelidad NUNCA viaja en ese token (ver
   * el comentario de `QuoteTokenService`).
   */
  async quoteOrder(
    userId: string,
    input: QuoteOrderInput,
  ): Promise<OrderQuoteDto> {
    const when = new Date();
    const resolution = await this.resolvePricing(userId, input, when);

    const discounts: AppliedDiscountDto[] = [];
    if (resolution.competitive) {
      discounts.push({
        origin: resolution.competitive.origin,
        labelSnapshot: resolution.competitive.labelSnapshot,
        amountCents: resolution.competitive.amountCents,
      });
    }
    // El premio no compite por el cupo único de descuento (ese cupo es
    // entre promo y cupón, ver el comentario de la clase): se SUMA, nunca
    // reemplaza al competitivo.
    if (resolution.rewardLineIndex !== null) {
      discounts.push({
        origin: DiscountOrigin.LOYALTY_REWARD,
        labelSnapshot: resolution.rewardLabelSnapshot ?? '',
        amountCents: resolution.rewardDiscountCents,
      });
    }

    const discountTotalCents =
      (resolution.competitive?.amountCents ?? 0) +
      resolution.rewardDiscountCents;
    const totalCents =
      resolution.subtotalCents + resolution.deliveryFeeCents - discountTotalCents;

    const fingerprint = this.quoteTokenService.fingerprint({
      addressId: input.addressId,
      items: input.items,
      comboIds: input.comboIds ?? [],
      couponCode: input.couponCode ?? null,
      loyaltyRewardId: input.loyaltyRewardId ?? null,
    });
    const { token, expiresAt } = this.quoteTokenService.sign({
      userId,
      fingerprint,
      competitiveDiscountCents: resolution.competitive?.amountCents ?? 0,
    });

    return {
      subtotalCents: resolution.subtotalCents,
      deliveryFeeCents: resolution.deliveryFeeCents,
      discounts,
      discountTotalCents,
      totalCents,
      couponRejectionReason: resolution.couponRejectionReason,
      quoteToken: token,
      quoteExpiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * Orquesta la cotización de un carrito, en este orden (fijado por el
   * diseño de Task 4): (1) resuelve dirección + envío con la MISMA regla que
   * `createOrder` (`Math.min(quotedDeliveryFeeCents, zoneFeeCents)`, ver
   * `resolveAddress` arriba); (2) expande combos a líneas reales
   * (`CombosService.expandCombos`); (3) si vino `loyaltyRewardId`, lee la
   * fila de `loyalty_rewards` inline (el canje — descontar sellos, registrar
   * el redemption — es Task 6; acá sólo se arma la línea de precio) y la
   * agrega a los ítems; (4) cotiza TODO junto
   * (`[...items del cliente, ...líneas de combo, línea del premio]`) con
   * `PricingService.priceOrder`, usando el envío ya resuelto; (5) aplica
   * `CombosService.applyFixedPrice` por combo, sólo sobre el tramo de
   * `priced.items` que le corresponde a ESE combo (nunca sobre las líneas
   * propias del cliente ni sobre la del premio); (6) recalcula
   * `subtotalCents`/`nonComboSubtotalCents` — este último excluye tanto las
   * líneas de combo COMO la línea del premio, no sólo las de combo; (7) le
   * pide el descuento competitivo a `DiscountEvaluatorService`.
   *
   * `manager` es opcional a propósito: `quoteOrder` (Task 4) no abre
   * transacción y lo deja `undefined` (las lecturas caen en
   * `this.dataSource.manager`, no transaccional); `createOrder` (Tasks 5/6)
   * va a pasar el `manager` de su propia transacción para que estas mismas
   * lecturas (dirección, zona, premio) corran dentro de ella.
   */
  private async resolvePricing(
    userId: string,
    input: QuoteOrderInput,
    when: Date,
    manager?: EntityManager,
  ): Promise<PricingResolution> {
    const runner = manager ?? this.dataSource.manager;

    const address = await this.resolveAddress(runner, input.addressId, userId);
    const zoneFeeCents = Number(address.delivery_fee_cents);
    const deliveryFeeCents =
      input.quotedDeliveryFeeCents === undefined
        ? zoneFeeCents
        : Math.min(input.quotedDeliveryFeeCents, zoneFeeCents);

    const comboIds = input.comboIds ?? [];
    const expanded = await this.combosService.expandCombos(comboIds);

    let rewardLine: PriceItemInput | null = null;
    let rewardLabelSnapshot: string | null = null;
    let reward: RewardLineRow | null = null;
    if (input.loyaltyRewardId) {
      // Task 6: la validación (activo, producto/tamaño/masa completos) vive
      // ahora sólo en `LoyaltyService.findRedeemableReward` — ya no hay una
      // segunda copia inline acá.
      reward = await this.loyaltyService.findRedeemableReward(
        input.loyaltyRewardId,
        manager,
      );
      rewardLine = {
        sizeId: reward.sizeId,
        crustId: reward.crustId,
        quantity: 1,
        halves: [{ productId: reward.productId }],
      };
      rewardLabelSnapshot = reward.name;
    }

    const clientItemCount = input.items.length;
    const priced = await this.pricingService.priceOrder({
      items: [
        ...input.items,
        ...expanded.items,
        ...(rewardLine ? [rewardLine] : []),
      ],
      deliveryFeeCents,
    });

    // Tramo propio del cliente: se copia tal cual, `applyFixedPrice` nunca
    // se aplica sobre estas líneas.
    const items: PricedItem[] = priced.items.slice(0, clientItemCount);
    const comboNames: Array<string | null> = new Array(clientItemCount).fill(
      null,
    );

    let offset = clientItemCount;
    for (let i = 0; i < comboIds.length; i++) {
      const lineCount = expanded.lineCountByCombo[i];
      const comboLineStart = offset - clientItemCount;
      const slice = priced.items.slice(offset, offset + lineCount);
      const adjusted = this.combosService.applyFixedPrice(
        slice,
        expanded.fixedPriceByCombo[i],
      );
      items.push(...adjusted);
      for (const line of expanded.items.slice(
        comboLineStart,
        comboLineStart + lineCount,
      )) {
        comboNames.push(line.comboNameSnapshot);
      }
      offset += lineCount;
    }

    let rewardLineIndex: number | null = null;
    if (rewardLine) {
      rewardLineIndex = items.length;
      items.push(priced.items[offset]);
      comboNames.push(null);
    }

    const subtotalCents = items.reduce(
      (sum, item) => sum + item.lineTotalCents,
      0,
    );
    const nonComboSubtotalCents = items
      .slice(0, clientItemCount)
      .reduce((sum, item) => sum + item.lineTotalCents, 0);

    // El premio entra como una línea normal a precio de lista (arriba) y
    // ACÁ se registra el descuento de exactamente ese monto (ver el
    // comentario de `PricingResolution.rewardDiscountCents`): nunca más,
    // nunca menos, para que el ítem termine neto $0. El canje de VERDAD
    // (chequear saldo, descontar sellos, registrar el redemption) sigue
    // siendo Task 6 — esto es sólo la plata de la cotización.
    const rewardDiscountCents =
      rewardLineIndex !== null ? items[rewardLineIndex].lineTotalCents : 0;

    const evaluation = await this.discountEvaluator.evaluate({
      userId,
      subtotalCents,
      nonComboSubtotalCents,
      deliveryFeeCents,
      when,
      couponCode: input.couponCode,
      manager,
    });

    return {
      items,
      comboNames,
      comboIds,
      fixedPriceByCombo: expanded.fixedPriceByCombo,
      nameByCombo: expanded.nameByCombo,
      rewardLineIndex,
      rewardLabelSnapshot,
      subtotalCents,
      nonComboSubtotalCents,
      deliveryFeeCents,
      competitive: evaluation.winner,
      rewardDiscountCents,
      couponRejectionReason: evaluation.couponRejectionReason,
      reward,
    };
  }

  /**
   * Decide, para el descuento competitivo (promo/cupón — el premio nunca
   * pasa por acá, ver `createOrder`), si se aplica el fresco (lo que
   * `resolvePricing` acaba de evaluar) o el honrado de una cotización
   * previa (`origin: quote_honor`, "nunca peor que lo cotizado", decisión 7
   * del design doc de marketing).
   *
   * Un `quoteToken` sólo se honra si TODO lo siguiente se cumple:
   * - Vino en el request.
   * - `QuoteTokenService.verify` lo acepta (firma íntegra, no vencido).
   * - `payload.userId` es el mismo usuario autenticado (nunca el de otro).
   * - `payload.fingerprint` matchea la huella del carrito REAL de este
   *   request (mismos campos que `quoteOrder` usa para firmar) — un token
   *   de otro carrito (otra cantidad, otro cupón, etc.) se ignora.
   * - `payload.competitiveDiscountCents` (lo cotizado) es ESTRICTAMENTE
   *   mayor que `resolution.competitive?.amountCents ?? 0` (lo fresco):
   *   con empate o fresco mejor, gana el fresco.
   *
   * Cualquier otro caso (sin token, firma rota, vencido, de otro usuario,
   * de otro carrito, o fresco mayor o igual) cae exactamente en el mismo
   * camino que "nunca hubo token": se aplica el fresco tal cual. Nunca
   * tira: un token inválido nunca rompe la creación del pedido.
   *
   * El monto honrado se tapa con `nonComboSubtotalCents + deliveryFeeCents`
   * del carrito FRESCO (no con lo que valía al cotizar): si el carrito
   * cambió entre cotizar y pedir, el honrado no puede superar lo que ese
   * carrito nuevo admite, mismo criterio de tope que
   * `DiscountEvaluatorService` aplica al fresco.
   *
   * `consumeCoupon` sale en `true` únicamente cuando el ganador real (no un
   * honrado) tiene `origin = coupon`: ni la promo ni el cupón estuvieron
   * realmente vigentes en un honrado, así que no corresponde consumir nada.
   *
   * Final review, Important (producto ya aprobó la decisión, y luego pidió
   * explícitamente cerrar el residual por completo — ver abajo): el `jti`
   * del token se marca "gastado" (`quote_jti` del pedido que se está
   * creando) apenas `matchesCart` es `true` Y ese `jti` todavía no es el
   * `quote_jti` de ningún pedido existente — ANTES de comparar montos, sin
   * importar si después gana el fresco o el honrado. La semántica no es
   * "este descuento ya se honró", es "esta cotización ya se presentó en un
   * pedido real" — eso es lo que de verdad hace al token single-use: si no
   * se marcara también cuando gana el fresco (p. ej. la primera vez que se
   * usa un cupón `usage_limit_per_user = 1`, donde el fresco empata y gana
   * por la regla de arriba), ese mismo `jti` quedaría libre para ganar un
   * honrado legítimo una vez más en un pedido posterior — exactamente el
   * residual de un solo replay extra que la primera versión de este fix
   * dejaba pasar, y que el producto pidió cerrar del todo.
   *
   * Si `matchesCart` es `false` (sin token, firma rota, vencido, de otro
   * usuario o de otro carrito) no se marca nada: no hay cotización real que
   * gastar. Si `matchesCart` es `true` pero el `jti` ya es el `quote_jti` de
   * otro pedido, tampoco se vuelve a marcar (ya está gastado) y el honrado
   * cae al fresco, exactamente como "nunca hubo token" — nunca tira, nunca
   * rompe el checkout. El chequeo corre DENTRO de la misma transacción que
   * el insert de `orders` (mismo `manager`), igual que el resto de las
   * validaciones de esta transacción (coupons, stock, etc.) — el índice
   * único parcial `UQ_orders_quote_jti` es el respaldo a nivel base para
   * esta misma regla, por si algún camino futuro llega a decidir honrar sin
   * pasar por este chequeo.
   */
  private async resolveCompetitiveDiscount(
    input: CreateOrderInput,
    userId: string,
    resolution: PricingResolution,
    manager: EntityManager,
  ): Promise<{
    discount: AppliedDiscount | null;
    consumeCoupon: boolean;
    quoteJti: string | null;
  }> {
    const freshAmount = resolution.competitive?.amountCents ?? 0;
    // `jti` a persistir en `orders.quote_jti` de ESTE pedido — null salvo
    // que la cotización presentada matchee el carrito y todavía no se haya
    // gastado (ver el comentario de arriba: se marca apenas se usa, no sólo
    // cuando gana el honrado).
    let usedQuoteJti: string | null = null;

    if (input.quoteToken) {
      const payload = this.quoteTokenService.verify(input.quoteToken);
      const matchesCart =
        payload !== null &&
        payload.userId === userId &&
        payload.fingerprint ===
          this.quoteTokenService.fingerprint({
            addressId: input.addressId,
            items: input.items,
            comboIds: input.comboIds ?? [],
            couponCode: input.couponCode ?? null,
            loyaltyRewardId: input.loyaltyRewardId ?? null,
          });

      if (matchesCart) {
        const alreadyUsedRows: Array<{ exists: boolean }> =
          await manager.query(
            `select exists(select 1 from orders where quote_jti = $1) as exists`,
            [payload!.jti],
          );
        const alreadyUsed = alreadyUsedRows[0]?.exists === true;

        if (!alreadyUsed) {
          usedQuoteJti = payload!.jti;

          if (payload!.competitiveDiscountCents > freshAmount) {
            const amountCents = Math.min(
              payload!.competitiveDiscountCents,
              resolution.nonComboSubtotalCents + resolution.deliveryFeeCents,
            );
            return {
              discount: {
                origin: DiscountOrigin.QUOTE_HONOR,
                sourceId: null,
                labelSnapshot: 'Cotización respetada',
                amountCents,
              },
              consumeCoupon: false,
              quoteJti: usedQuoteJti,
            };
          }
        }
      }
    }

    if (!resolution.competitive) {
      return { discount: null, consumeCoupon: false, quoteJti: usedQuoteJti };
    }
    return {
      discount: {
        origin: resolution.competitive.origin,
        sourceId: resolution.competitive.sourceId,
        labelSnapshot: resolution.competitive.labelSnapshot,
        amountCents: resolution.competitive.amountCents,
      },
      consumeCoupon: resolution.competitive.origin === DiscountOrigin.COUPON,
      quoteJti: usedQuoteJti,
    };
  }

  /**
   * Lectura para seguimiento (Task 5). `requester` es el payload completo del
   * JWT (no sólo el `userId`) porque la regla de acceso depende del rol: un
   * `customer` sólo puede ver SUS pedidos, y un `rider` sólo el pedido que
   * tiene asignado (`orders.rider_id`) — cualquier otro caso en ambas
   * ramas ⇒ `NotFoundException`, nunca `ForbiddenException` — no se le
   * confirma a un cliente ni a un repartidor que el id de un pedido ajeno
   * existe. `staff`/`admin` (ya autenticados y revalidados contra la lista
   * blanca por `RolesGuard`) pueden ver cualquier pedido, para atender al
   * cliente o hacer seguimiento del reparto. Task 9 reusa este método para
   * devolver el pedido ya reconciliado.
   */
  async findByIdFor(
    orderId: string,
    requester: AccessTokenPayload,
  ): Promise<OrderDto> {
    const order = await this.loadOrderDto(orderId);
    if (!order) {
      throw new NotFoundException(`Pedido ${orderId} no encontrado`);
    }
    if (requester.role === UserRole.CUSTOMER && order.userId !== requester.sub) {
      throw new NotFoundException(`Pedido ${orderId} no encontrado`);
    }
    if (requester.role === UserRole.RIDER && order.riderId !== requester.sub) {
      throw new NotFoundException(`Pedido ${orderId} no encontrado`);
    }
    const { userId: _userId, riderId: _riderId, ...dto } = order;
    return dto;
  }

  /**
   * Todos los pedidos del usuario, más nuevo primero. No hay chequeo de rol
   * acá: `userId` siempre sale de `request.user.sub` (ver el controller),
   * así que un `customer` nunca puede pedir la lista de otro.
   */
  async findForUser(userId: string): Promise<OrderDto[]> {
    const idRows: Array<{ id: string }> = await this.dataSource.query(
      `select id from orders where user_id = $1 order by created_at desc`,
      [userId],
    );
    return this.loadOrderDtoList(idRows.map((row) => row.id));
  }

  /**
   * Cola de cocina para el kanban admin/staff (Task 6): sólo los pedidos
   * ACTIVOS (`KITCHEN_STATUSES`, final review Important 4 — antes eran
   * todos salvo `pending_payment`, incluidos los terminados para siempre),
   * del más viejo al más nuevo (una cola, no un feed).
   */
  async findForKitchen(): Promise<OrderDto[]> {
    const idRows: Array<{ id: string }> = await this.dataSource.query(
      `select id from orders where status = any($1) order by created_at asc`,
      [KITCHEN_STATUSES],
    );
    return this.loadOrderDtoList(idRows.map((row) => row.id));
  }

  /**
   * Cola del repartidor (Task 2): sólo SUS pedidos (`rider_id = riderUserId`)
   * en `RIDER_STATUSES`, del más viejo al más nuevo — mismo criterio que
   * `findForKitchen` (una cola, no un feed). Un pedido ya entregado deja de
   * aparecer acá pero sigue siendo legible por `findByIdFor` (Task 1).
   * `riderUserId` siempre sale de `request.user.sub` (ver el controller),
   * así que un repartidor nunca puede pedir la cola de otro.
   */
  async findForRider(riderUserId: string): Promise<OrderDto[]> {
    const idRows: Array<{ id: string }> = await this.dataSource.query(
      `select id from orders where rider_id = $1 and status = any($2) order by created_at asc`,
      [riderUserId, RIDER_STATUSES],
    );
    return this.loadOrderDtoList(idRows.map((row) => row.id));
  }

  /**
   * Historial completo de pedidos para el dashboard admin/staff (Task 1 del
   * plan de fundaciones): a diferencia de `findForKitchen` (sólo los
   * ACTIVOS, `KITCHEN_STATUSES`) y `findForRider` (sólo los del repartidor
   * en `RIDER_STATUSES`), este método devuelve CUALQUIER pedido en
   * CUALQUIER estado — incluidos los cuatro terminales
   * (`delivered`/`rejected`/`cancelled`/`expired`) que esas dos colas dejan
   * afuera a propósito. Es la vista de "todo lo que pasó", no una cola de
   * trabajo: por eso ordena `created_at desc` (más nuevo primero), al revés
   * que `findForKitchen`/`findForRider` (`asc`, del más viejo al más
   * nuevo).
   *
   * Filtros, todos opcionales salvo paginación:
   * - `statuses`: ausente o vacío no filtra — a diferencia de
   *   `findForKitchen`, acá "todos los estados" es el resultado por
   *   defecto, no un caso a excluir.
   * - `from`/`to`: días comerciales (`YYYY-MM-DD`, no días de calendario),
   *   traducidos a un rango de instantes `[start, end)` con
   *   `FinanceService.resolveBusinessDayWindowUtc` — el mismo helper de día
   *   comercial que usan los reportes financieros (Task 4/6 de ese plan),
   *   nunca reimplementado acá: así un pedido de la madrugada (antes de la
   *   hora de corte, `store_settings.report_day_cutoff_hour`) cae en el día
   *   comercial anterior, exactamente igual que en esos reportes. Si sólo
   *   vino uno de los dos, el otro extremo se completa con el mismo día
   *   (un solo día comercial de ventana).
   *
   * SQL parametrizado: `status = any($n)` + rango de `created_at` son los
   * mismos filtros index-friendly que `findForKitchen`/`findForRider` (un
   * índice compuesto `(status, created_at)` o `(created_at)` cubre esto sin
   * scan secuencial), nunca una condición que fuerce a Postgres a recorrer
   * toda la tabla. `limit` se acota a `MAX_HISTORY_LIMIT` acá (defensa en
   * profundidad: el controller ya lo valida, pero este método es la fuente
   * de verdad de la regla de negocio) y `offset` nunca baja de `0`. `total`
   * sale de un `count(*)` con los MISMOS filtros de estado/fecha pero SIN
   * paginar, para que el front arme la paginación sin pedir todo de una.
   */
  async findHistory(filter: OrderHistoryFilter): Promise<OrderHistoryPage> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.statuses && filter.statuses.length > 0) {
      params.push(filter.statuses);
      conditions.push(`status = any($${params.length})`);
    }

    if (filter.from !== undefined || filter.to !== undefined) {
      const from = filter.from ?? filter.to!;
      const to = filter.to ?? filter.from!;
      const { start, end } = await this.financeService.resolveBusinessDayWindowUtc(
        from,
        to,
      );
      params.push(start);
      conditions.push(`created_at >= $${params.length}`);
      params.push(end);
      conditions.push(`created_at < $${params.length}`);
    }

    const whereSql =
      conditions.length > 0 ? `where ${conditions.join(' and ')}` : '';

    const [{ count }]: Array<{ count: number }> = await this.dataSource.query(
      `select count(*)::int as count from orders ${whereSql}`,
      params,
    );

    const limit = Math.min(Math.max(filter.limit, 0), MAX_HISTORY_LIMIT);
    const offset = Math.max(filter.offset, 0);

    const idRows: Array<{ id: string }> = await this.dataSource.query(
      `select id from orders ${whereSql}
       order by created_at desc
       limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, limit, offset],
    );

    const orders = await this.loadOrderDtoList(idRows.map((row) => row.id));
    return { orders, total: count };
  }

  /**
   * Chequeo de pertenencia que Task 3 reusa en los tres endpoints de acción
   * del repartidor (`RiderOrdersController`: marcar en camino, entregado, y
   * cobro en efectivo — aceptar/rechazar/cancelar siguen siendo
   * exclusivos de admin/staff, vía `OrdersAdminController`, nunca del
   * repartidor). Mismo mensaje y mismo criterio "no existe o no es tuyo ⇒
   * 404, nunca 403" que `findByIdFor` (ver su comentario): un repartidor
   * nunca se entera de que un pedido ajeno existe.
   */
  async assertRiderAssigned(orderId: string, riderUserId: string): Promise<void> {
    const [row]: Array<{ rider_id: string | null }> = await this.dataSource.query(
      `select rider_id from orders where id = $1`,
      [orderId],
    );
    if (!row || row.rider_id !== riderUserId) {
      throw new NotFoundException(`Pedido ${orderId} no encontrado`);
    }
  }

  /**
   * Chequeo del código de entrega (Task 3, rebanada 3 de seguimiento), que
   * `RiderOrdersController.delivered` llama DESPUÉS de
   * `assertRiderAssigned` — nunca antes: un repartidor sin el pedido
   * asignado tiene que recibir 404 sin enterarse de si el código que mandó
   * era el correcto. El equivalente del dashboard
   * (`OrdersAdminController.delivered`) no llama a este método: sigue
   * entregando sin pedir nada, como salida para cuando el cliente no tiene
   * el código a mano (sin batería, etc.) — ver el design doc de la
   * rebanada 3.
   *
   * `code` es `unknown` porque viaja crudo desde el body del request (Task
   * 3, `RiderOrdersController.delivered` lo tipa `{ code?: unknown }`): un
   * valor que no sea string (ausente, número, objeto) tira 400 con el mismo
   * mensaje que un código que sí es string pero no matchea, para no filtrar
   * por qué falló. Comparación en mayúsculas y recortando espacios en
   * ambos lados (`orders.delivery_code` ya sale en mayúsculas de la base,
   * ver la migración de Task 1, pero igual se normaliza acá para no asumir
   * ese detalle) — el cliente se lo dicta de palabra al repartidor en la
   * puerta, así que minúsculas y espacios de más son el caso normal, no el
   * de excepción.
   */
  async assertDeliveryCode(orderId: string, code: unknown): Promise<void> {
    // Minor de la revisión final: §7.2 del spec pide un mensaje que diga que
    // el código no coincide, no que sea genéricamente "inválido" — ausente,
    // mal formado o distinto comparten el mismo mensaje a propósito, para no
    // filtrar por qué falló (ver el comentario de arriba).
    const MENSAJE = 'El código de entrega no coincide.';

    if (typeof code !== 'string') {
      throw new BadRequestException(MENSAJE);
    }
    const normalized = code.trim().toUpperCase();
    if (normalized.length !== 4) {
      throw new BadRequestException(MENSAJE);
    }

    const [row]: Array<{ delivery_code: string }> = await this.dataSource.query(
      `select delivery_code from orders where id = $1`,
      [orderId],
    );
    if (!row || row.delivery_code.toUpperCase() !== normalized) {
      throw new BadRequestException(MENSAJE);
    }
  }

  /**
   * Carga por lotes (`loadOrderDtos`) y devuelve los DTOs en el MISMO orden
   * que `orderIds`, sin `userId`. Un id que dejó de existir entre el select
   * de ids y esta carga (borrado concurrente — en la práctica, la limpieza
   * de otro spec e2e corriendo en paralelo) se descarta en silencio en vez
   * de romper la lista entera con un non-null assertion (final review,
   * Important 4: ésa era la causa del "flake de findForKitchen").
   */
  private async loadOrderDtoList(orderIds: string[]): Promise<OrderDto[]> {
    const byId = await this.loadOrderDtos(orderIds);
    const dtos: OrderDto[] = [];
    for (const id of orderIds) {
      const order = byId.get(id);
      if (!order) {
        continue;
      }
      const { userId: _userId, riderId: _riderId, ...dto } = order;
      dtos.push(dto);
    }
    return dtos;
  }

  /**
   * Único camino por el que cambia `orders.status` en todo el código (Task
   * 6: Task 9/10/11 llaman a este método en vez de tocar la columna). Corre
   * en una transacción que:
   *
   * 1. Toma un row lock (`select ... for update`) sobre el pedido ANTES de
   *    mirar su estado actual — necesario porque Task 11 va a tener una
   *    corrida de un job de expiración contra el webhook de Mercado Pago
   *    intentando mover el mismo pedido al mismo tiempo; sin este lock,
   *    ambos podrían leer el mismo estado viejo y los dos pasar la
   *    validación de `canTransition`, pisándose la escritura uno al otro.
   * 2. Valida la transición con la máquina de estados pura
   *    (`canTransition`); si no es válida, tira `ConflictException` (409)
   *    ANTES de escribir nada — la fila vuelve exactamente como estaba
   *    (ni `orders.status` ni `order_status_history` cambian) porque
   *    lanzar dentro de `dataSource.transaction` hace rollback de todo,
   *    incluido el lock tomado arriba.
   * 3. Si es válida, actualiza `orders.status` e inserta la fila de
   *    `order_status_history` en la misma transacción.
   *
   * `changedBy` es `null` cuando el cambio lo dispara el sistema (webhook
   * de Mercado Pago o el job de expiración, Task 9/11) en vez de un
   * admin/staff humano (Task 6, `OrdersAdminController`).
   *
   * El lock+validación (paso 1-2) y la escritura (paso 3) están separados en
   * dos métodos propios (`lockForTransition`/`writeTransition`, ver sus
   * comentarios) para que `PaymentsService.refundOrder` (Task 10, fix round
   * 1, Critical 1) pueda reusarlos DENTRO de su propia transacción de
   * reembolso — mismo `manager`, mismo lock de `orders` sostenido de punta a
   * punta — en vez de que el reembolso y la transición sean dos
   * transacciones separadas (el bug original: la plata podía volver en una
   * transacción y la transición fallar en la siguiente, dejando un pedido
   * reembolsado pero todavía activo). Este método sigue siendo el ÚNICO
   * lugar que ABRE una transacción nueva para transicionar: `applyTransition`
   * nunca se llama desde acá fuera de esta `dataSource.transaction`.
   */
  async transition(
    orderId: string,
    to: OrderStatus,
    changedBy: string | null,
  ): Promise<OrderDto> {
    await this.dataSource.transaction(async (manager) => {
      await this.lockForTransition(manager, orderId, to);
      await this.writeTransition(manager, orderId, to, changedBy);
    });

    // Fuera de la transacción (ya confirmada): `loadOrderDto` corre en su
    // propia conexión del pool, mismo patrón que `findByIdFor`/`findForUser`.
    const order = await this.loadOrderDto(orderId);
    const { userId, riderId: _riderId, ...dto } = order!;

    // Task 3: el único emisor de eventos de tiempo real, enganchado acá
    // porque `transition` es el único código que escribe `orders.status` —
    // cubre, de yapa, al job de expiración y al webhook de Mercado Pago, que
    // llaman a este método en vez de tocar la columna directo.
    await this.orderEvents.emitStatusChanged(dto, userId);

    return dto;
  }

  /**
   * Paso 1-2 de `transition()`, extraído para que `PaymentsService.refundOrder`
   * pueda validar la transición DENTRO de su propia transacción de
   * reembolso, ANTES de llamar a `MercadoPagoClient.refund` — nunca después
   * (Task 10, fix round 1, Critical 1). Toma el row lock (`select ... for
   * update`) sobre `orders` y valida con la máquina de estados pura
   * (`canTransition`); si la fila no existe o la transición no es válida,
   * tira sin escribir nada. El caller es responsable de mantener el mismo
   * `manager` (y por lo tanto el mismo lock, sostenido hasta el commit/
   * rollback de SU transacción) hasta que corresponda escribir — llamar a
   * este método no alcanza por sí solo para la atomicidad si el caller
   * suelta la transacción antes de escribir.
   */
  async lockForTransition(
    manager: EntityManager,
    orderId: string,
    to: OrderStatus,
  ): Promise<void> {
    const [row]: Array<{ status: OrderStatus }> = await manager.query(
      `select status from orders where id = $1 for update`,
      [orderId],
    );
    if (!row) {
      throw new NotFoundException(`Pedido ${orderId} no encontrado`);
    }
    if (!canTransition(row.status, to)) {
      throw new ConflictException(
        `No se puede pasar de "${row.status}" a "${to}"`,
      );
    }
  }

  /**
   * Paso 3 de `transition()`: la escritura en sí (`orders.status` +
   * `order_status_history`), separada de `lockForTransition` para que
   * `PaymentsService.refundOrder` pueda intercalar sus propios pasos (lock
   * de `payments`, inserción de `refunds`, llamada a Mercado Pago, update de
   * `payments.status`) ENTRE la validación y esta escritura, todo dentro de
   * la misma transacción. Asume que el caller ya corrió `lockForTransition`
   * con el mismo `manager` — no vuelve a lockear ni a validar.
   */
  async writeTransition(
    manager: EntityManager,
    orderId: string,
    to: OrderStatus,
    changedBy: string | null,
  ): Promise<void> {
    // Task 7: devuelve el cupón y los sellos de un pedido que muere SIN
    // completar la venta — los tres estados terminales que no son
    // `delivered` (ver `ORDER_STATUS_TRANSITIONS`: ninguno tiene salida).
    // Corre ANTES de escribir el nuevo estado, en el mismo `manager`, así
    // que si cualquiera de las dos liberaciones tira, hace rollback de la
    // transición entera también — nunca un pedido que queda `cancelled`
    // con el cupón o los sellos todavía "gastados". `order_discounts` no
    // se toca acá a propósito (ver el comentario de
    // `OrderDiscountsService.releaseCouponForOrder`): un pedido muerto no
    // es una venta.
    if (
      to === OrderStatus.CANCELLED ||
      to === OrderStatus.REJECTED ||
      to === OrderStatus.EXPIRED
    ) {
      await this.orderDiscountsService.releaseCouponForOrder(manager, orderId);
      await this.loyaltyService.releaseForOrder(manager, orderId);
    }

    await manager.query(`update orders set status = $1 where id = $2`, [
      to,
      orderId,
    ]);
    await manager.query(
      `insert into order_status_history (order_id, status, changed_by_user_id)
       values ($1, $2, $3)`,
      [orderId, to, changedBy],
    );

    // Task 6: otorga el sello (+1) cuando el pedido llega a `delivered`, en
    // la MISMA transacción, con la fila de `orders` ya lockeada por
    // `lockForTransition` — `delivered` no tiene transiciones de salida (ver
    // `ORDER_STATUS_TRANSITIONS`), así que un pedido nunca vuelve a pasar
    // por acá y no puede duplicar el sello. `user_id` no es parámetro de
    // este método: se lee acá con un `select` propio dentro del mismo
    // `manager`.
    if (to === OrderStatus.DELIVERED) {
      const [row]: Array<{ user_id: string }> = await manager.query(
        `select user_id from orders where id = $1`,
        [orderId],
      );
      await this.loyaltyService.grantForDelivered(manager, orderId, row.user_id);
    }
  }

  /**
   * "en camino" (Task 7): además de mover el estado vía `transition` (el
   * único código que escribe `orders.status`, ver el comentario de ese
   * método), sella `deliveries.picked_up_at` si el pedido tiene repartidor
   * asignado. Sin fila en `deliveries` (nadie asignado todavía) no pasa
   * nada acá — el pedido igual queda `on_the_way`, lo retira el propio
   * dueño del local.
   */
  async markOnTheWay(orderId: string, changedBy: string | null): Promise<OrderDto> {
    const dto = await this.transition(orderId, OrderStatus.ON_THE_WAY, changedBy);
    await this.dataSource.query(
      `update deliveries set picked_up_at = now() where order_id = $1`,
      [orderId],
    );
    return dto;
  }

  /** "entregado" (Task 7): mismo patrón que `markOnTheWay`, para `delivered_at`. */
  async markDelivered(orderId: string, changedBy: string | null): Promise<OrderDto> {
    const dto = await this.transition(orderId, OrderStatus.DELIVERED, changedBy);
    await this.dataSource.query(
      `update deliveries set delivered_at = now() where order_id = $1`,
      [orderId],
    );
    return dto;
  }

  /**
   * Asigna un repartidor al pedido (Task 7). Valida primero que
   * `riderUserId` tenga fila en `riders` (no cualquier `user_id` sirve,
   * tiene que ser específicamente un repartidor dado de alta) — esta
   * validación corre ANTES de tocar el pedido, así que un `riderUserId`
   * inválido tira 400 sin importar el estado del pedido.
   *
   * Hace upsert en `deliveries` por `order_id` (a lo sumo un reparto por
   * pedido, `deliveries.order_id` es `UNIQUE`): reasignar repartidor
   * actualiza `rider_id`/`assigned_at` de la misma fila en vez de crear una
   * segunda. También setea `orders.rider_id` (columna propia del pedido,
   * Task 3) para que el resto del sistema no necesite un join a
   * `deliveries` sólo para saber quién lo tiene asignado.
   *
   * No pasa por `transition`: asignar repartidor no es un cambio de
   * `orders.status`, es ortogonal a la máquina de estados (se puede asignar
   * en cualquier estado no terminal, y de hecho el pedido de Mercado Pago
   * de los tests queda en `accepted` sin que esto lo bloquee).
   *
   * Final review (Important, finding 1): una REASIGNACIÓN (el pedido ya
   * tenía otro repartidor asignado) tiene que sacar a ESE repartidor
   * anterior de la sala de Socket.IO del pedido (`order:<id>`, ver
   * `OrdersGateway.leaveOrderRoom`) — si no, se queda escuchando
   * `order:status` de un pedido que ya no es suyo para siempre (hasta que
   * su socket se desconecte solo), aunque el lado HTTP
   * (`assertRiderAssigned`) ya lo rechace en el acto. El `rider_id`
   * ANTERIOR se lee dentro de la MISMA transacción que hace el update
   * (`select ... for update`, mismo patrón de row lock que
   * `lockForTransition`), para que no haya ventana entre leer el valor
   * viejo y escribir el nuevo. El `leaveOrderRoom` en sí corre DESPUÉS de
   * que la transacción ya hizo commit (mismo principio que
   * `transition`/`OrderEventsService.emitStatusChanged`: un efecto de
   * tiempo real nunca es parte de la atomicidad de la escritura), envuelto
   * en try/catch que loguea y nunca propaga — mismo criterio que
   * `OrderEventsService.emitStatusChanged`: un socket que no se puede sacar
   * de la sala no tiene nada que ver con si `assignRider` en sí tuvo éxito,
   * que ya está commiteado en la base.
   */
  async assignRider(orderId: string, riderUserId: string): Promise<void> {
    // Revisión final (Important, finding 4): el `exists` suma la misma
    // condición que `RidersService.create`/`list()` ya exigen (email activo
    // en `staff_allowed_emails`, rol exactamente `rider`) — un repartidor
    // dado de baja (whitelist desactivada) ya no puede loguearse, así que
    // asignarle un pedido lo dejaría `ready`/asignado a alguien que nunca
    // más puede tocarlo: el mismo riesgo de pedido perdido que Review Focus
    // 4 ya cubre para "no disponible", acá por la causa de revocación en vez
    // de disponibilidad.
    const [rider]: Array<{ user_id: string; available: boolean; whitelisted: boolean }> =
      await this.dataSource.query(
        `select r.user_id, r.available,
           exists (
             select 1 from users u
             join staff_allowed_emails w on w.email = u.email
             where u.id = r.user_id and w.active = true and w.role = $2
           ) as whitelisted
         from riders r
         where r.user_id = $1`,
        [riderUserId, UserRole.RIDER],
      );
    if (!rider) {
      throw new BadRequestException(
        `El usuario ${riderUserId} no es un repartidor`,
      );
    }
    // Task 2 del plan de fundaciones del dashboard: existir en `riders` no
    // alcanza, además tiene que estar `available` — si no, 409 (conflicto
    // de estado del repartidor: existe, pero no en condiciones de que se
    // le asigne un pedido), distinto del 400 de arriba (que es "esto ni
    // siquiera es un repartidor"). Antes de este fix no había ninguna
    // validación de `available` acá: un repartidor no disponible se
    // asignaba igual, sin aviso.
    if (!rider.available) {
      throw new ConflictException(
        `El repartidor ${riderUserId} no está disponible`,
      );
    }
    if (!rider.whitelisted) {
      throw new ConflictException(
        `El repartidor ${riderUserId} ya no está habilitado como personal — fue dado de baja`,
      );
    }

    let previousRiderId: string | null = null;

    await this.dataSource.transaction(async (manager) => {
      const [existing]: Array<{ rider_id: string | null }> = await manager.query(
        `select rider_id from orders where id = $1 for update`,
        [orderId],
      );
      if (!existing) {
        throw new NotFoundException(`Pedido ${orderId} no encontrado`);
      }
      previousRiderId = existing.rider_id;

      await manager.query(`update orders set rider_id = $1 where id = $2`, [
        riderUserId,
        orderId,
      ]);

      await manager.query(
        `insert into deliveries (order_id, rider_id, assigned_at)
         values ($1, $2, now())
         on conflict (order_id) do update
           set rider_id = excluded.rider_id, assigned_at = excluded.assigned_at`,
        [orderId, riderUserId],
      );
    });

    if (previousRiderId !== null && previousRiderId !== riderUserId) {
      try {
        await this.gateway.leaveOrderRoom(orderId, previousRiderId);
      } catch (error) {
        this.logger.warn(
          `No se pudo sacar al repartidor anterior (${previousRiderId}) de la ` +
            `sala del pedido ${orderId} tras reasignarlo a ${riderUserId}: ` +
            `${(error as Error).message}. La reasignación ya está commiteada en ` +
            `la base; un socket que no se pudo sacar de la sala no la revierte.`,
        );
      }
    }
  }

  /**
   * Cobro en efectivo (Task 7): exige que el pago del pedido sea
   * `provider = 'cash'` (⇒ 400 para un pedido de Mercado Pago, que se cobra
   * solo vía webhook, Task 8/9) y lo pasa a `approved`. No toca
   * `orders.status` — cobrar el efectivo es independiente de en qué estado
   * esté el pedido (de hecho en los tests se cobra un pedido ya
   * `delivered`).
   */
  async markCashCollected(orderId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const [payment]: Array<{ id: string; provider: PaymentMethod }> =
        await manager.query(
          `select id, provider from payments where order_id = $1`,
          [orderId],
        );
      if (!payment) {
        throw new NotFoundException(`Pedido ${orderId} no encontrado`);
      }
      if (payment.provider !== PaymentMethod.CASH) {
        throw new BadRequestException(
          'Este pedido no se paga en efectivo',
        );
      }

      // Efectivo: la comisión es un hecho conocido (cero), no una incógnita
      // —`fee_cents = 0` acá es correcto, a diferencia de un `0` por
      // default en el camino de Mercado Pago (ver el comentario en
      // `MercadoPagoHttpClient.toMercadoPagoPayment`).
      await manager.query(
        `update payments set status = $1, fee_cents = 0, net_received_cents = amount_cents where id = $2`,
        [PaymentStatus.APPROVED, payment.id],
      );
    });
  }

  /**
   * Calificación rápida del pedido entregado (Task 13, último paso del
   * flujo del cliente). Resuelve el pedido con la MISMA regla de
   * visibilidad que `findByIdFor` (Task 5): un pedido ajeno (de otro
   * usuario) nunca revela que existe, así que tira `NotFoundException` en
   * vez de `ForbiddenException` — acá no hace falta ramificar por rol
   * porque esta ruta es exclusivamente del cliente dueño (no hay variante
   * staff que necesite ver cualquier pedido, a diferencia de
   * `findByIdFor`).
   *
   * Exige `status = delivered` (⇒ `BadRequestException`): calificar antes
   * de que el pedido llegue no tiene sentido, y una vez entregado el
   * estado queda fijo para siempre (`ORDER_STATUS_TRANSITIONS`), así que
   * esta ventana nunca se vuelve a cerrar para un pedido ya calificable.
   *
   * La segunda calificación del mismo pedido choca contra el `UNIQUE` de
   * `order_ratings.order_id` (constraint real en la base, no un chequeo
   * "ya existe" a nivel aplicación que podría perder una carrera) y se
   * traduce a `ConflictException` capturando el código `23505`, mismo
   * patrón que la idempotencia de `createOrder`.
   */
  async rateOrder(
    orderId: string,
    userId: string,
    stars: number,
    comment: string | null,
  ): Promise<void> {
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      throw new BadRequestException(
        'stars debe ser un entero entre 1 y 5',
      );
    }

    const [row]: Array<{ status: OrderStatus; user_id: string }> =
      await this.dataSource.query(
        `select status, user_id from orders where id = $1`,
        [orderId],
      );
    if (!row || row.user_id !== userId) {
      throw new NotFoundException(`Pedido ${orderId} no encontrado`);
    }
    if (row.status !== OrderStatus.DELIVERED) {
      throw new BadRequestException(
        'Sólo se puede calificar un pedido ya entregado',
      );
    }

    try {
      await this.dataSource.query(
        `insert into order_ratings (order_id, user_id, stars, comment)
         values ($1, $2, $3, $4)`,
        [orderId, userId, stars, comment],
      );
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          `El pedido ${orderId} ya fue calificado`,
        );
      }
      throw error;
    }
  }

  /**
   * Resuelve la dirección DEL USUARIO (nunca de otro) y la zona que la
   * cubre HOY.
   *
   * Final review, Important 5: la zona se vuelve a resolver por punto
   * (`ZoneResolverService.resolveZoneForPoint` con el lat/lng guardado de
   * la dirección — el mismo resolver que usó `AddressesController` al
   * guardarla), en vez de confiar en `addresses.delivery_zone_id`, que se
   * fijó una sola vez al crear la dirección. Si el admin redibujó o achicó
   * el polígono desde entonces, una dirección que hoy queda afuera de toda
   * zona activa se rechaza igual que una cuya zona se desactivó; y si ahora
   * cae en OTRA zona, se usan el id, el fee y la ETA de esa zona. El
   * `addresses.delivery_zone_id` guardado no se toca (sigue siendo lo que
   * se resolvió al crear la dirección); el pedido registra la zona real en
   * su propio `orders.delivery_zone_id`.
   */
  private async resolveAddress(
    manager: EntityManager,
    addressId: string,
    userId: string,
  ): Promise<AddressForOrderRow> {
    const [row]: Array<{
      id: string;
      formatted_address: string;
      reference_note: string | null;
      lat: number;
      lng: number;
    }> = await manager.query(
      `select a.id, a.formatted_address, a.reference_note, a.lat, a.lng
       from addresses a
       where a.id = $1 and a.user_id = $2`,
      [addressId, userId],
    );
    if (!row) {
      throw new NotFoundException(`Dirección ${addressId} no encontrada`);
    }

    const zone = await this.zoneResolver.resolveZoneForPoint(
      Number(row.lat),
      Number(row.lng),
    );
    if (!zone) {
      throw new BadRequestException(
        'La dirección quedó fuera del área de reparto',
      );
    }

    return {
      ...row,
      delivery_zone_id: zone.id,
      delivery_fee_cents: Number(zone.deliveryFeeCents),
      eta_min_minutes: zone.etaMinMinutes,
      eta_max_minutes: zone.etaMaxMinutes,
    };
  }

  /**
   * Inserta `order_items` + `order_item_halves` + `order_item_modifiers`
   * desde el output de `PricingService`/`resolvePricing`. `comboNames`
   * (Task 5) viene alineado posición a posición con `items` — `null` para
   * un ítem propio del cliente, el nombre congelado del combo para una
   * línea que vino de `CombosService.expandCombos` — y se escribe tal cual
   * en `order_items.combo_name_snapshot`.
   */
  private async insertItems(
    manager: EntityManager,
    orderId: string,
    items: PricedItem[],
    comboNames: Array<string | null>,
  ): Promise<void> {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const [itemRow]: Array<{ id: string }> = await manager.query(
        `insert into order_items (order_id, size_name_snapshot, crust_name_snapshot, unit_price_snapshot_cents, quantity, combo_name_snapshot)
         values ($1, $2, $3, $4, $5, $6)
         returning id`,
        [
          orderId,
          item.sizeNameSnapshot,
          item.crustNameSnapshot,
          item.unitPriceCents,
          item.quantity,
          comboNames[i] ?? null,
        ],
      );

      for (const half of item.halves) {
        const [halfRow]: Array<{ id: string }> = await manager.query(
          `insert into order_item_halves (order_item_id, half, product_name_snapshot, price_snapshot_cents)
           values ($1, $2, $3, $4)
           returning id`,
          [itemRow.id, half.half, half.productNameSnapshot, half.priceCents],
        );

        for (const modifier of half.modifiers) {
          await manager.query(
            `insert into order_item_modifiers
               (order_item_half_id, kind, ingredient_id_snapshot, option_id_snapshot, name_snapshot, price_snapshot_cents)
             values ($1, $2, $3, $4, $5, $6)`,
            [
              halfRow.id,
              modifier.kind,
              modifier.ingredientId,
              modifier.optionId,
              modifier.nameSnapshot,
              modifier.priceCents,
            ],
          );
        }
      }
    }
  }

  /**
   * Task 2 (dashboard de marketing): agrupa `comboIds` (con repetidos — un
   * id repetido es más de una unidad del mismo combo) por id distinto y
   * escribe una fila en `order_combos` por cada uno, con `quantity` igual
   * a cuántas veces apareció. `fixedPriceByCombo`/`nameByCombo` vienen
   * alineados con `comboIds` (misma llamada a
   * `CombosService.expandCombos` que `resolvePricing` ya hizo para
   * cotizar — nunca una segunda lectura de `combos`), así que el precio
   * grabado es siempre el mismo que se cobró. Sin combos, no escribe nada.
   */
  private async insertOrderCombos(
    manager: EntityManager,
    orderId: string,
    comboIds: string[],
    fixedPriceByCombo: number[],
    nameByCombo: string[],
  ): Promise<void> {
    const quantityByComboId = new Map<string, number>();
    const priceByComboId = new Map<string, number>();
    const nameByComboId = new Map<string, string>();

    for (let i = 0; i < comboIds.length; i++) {
      const comboId = comboIds[i];
      quantityByComboId.set(comboId, (quantityByComboId.get(comboId) ?? 0) + 1);
      priceByComboId.set(comboId, fixedPriceByCombo[i]);
      nameByComboId.set(comboId, nameByCombo[i]);
    }

    for (const [comboId, quantity] of quantityByComboId) {
      await manager.query(
        `insert into order_combos (order_id, combo_id, combo_name_snapshot, unit_price_snapshot_cents, quantity)
         values ($1, $2, $3, $4, $5)`,
        [
          orderId,
          comboId,
          nameByComboId.get(comboId),
          priceByComboId.get(comboId),
          quantity,
        ],
      );
    }
  }

  private async findOrderDtoByIdempotencyKey(
    idempotencyKey: string,
    userId: string,
  ): Promise<OrderDto | null> {
    // El `where ... and user_id = $2` ya scopea el id al usuario que repite
    // la llamada: `loadOrderDto` no necesita (ni debe) volver a filtrar por
    // usuario, porque también la usan `findByIdFor`/`findForUser` (Task 5)
    // para pedidos ajenos (staff) o para la lista completa de un usuario.
    const [row]: Array<{ id: string }> = await this.dataSource.query(
      `select id from orders where idempotency_key = $1 and user_id = $2`,
      [idempotencyKey, userId],
    );
    if (!row) {
      return null;
    }
    const order = await this.loadOrderDto(row.id);
    if (!order) {
      return null;
    }
    const { userId: _userId, riderId: _riderId, ...dto } = order;
    return dto;
  }

  /**
   * Reconstruye un `OrderDto` enteramente desde el snapshot guardado
   * (`orders`/`order_items`/`order_item_halves`/`order_item_modifiers`), sin
   * ningún join a tablas de catálogo vivo — así un pedido ya hecho no
   * cambia aunque el producto/tamaño/precio original se edite o borre
   * después.
   *
   * `sizeId`/`crustId`/`productId` quedan en `''` (no `null`: `PricedItem`
   * los tipa `string`, no `string | null`): a diferencia de
   * `order_item_modifiers` (que sí guarda `ingredient_id_snapshot`/
   * `option_id_snapshot`), `order_items`/`order_item_halves` sólo guardan
   * nombre y precio (ver comentario de esas entidades), nunca el id del
   * catálogo — ese id real no sobrevive al snapshot y no se puede
   * reconstruir sin inventar uno.
   *
   * No filtra por usuario ni por repartidor: la autorización (dueño vs.
   * staff vs. repartidor asignado) es responsabilidad de quien llama
   * (`findByIdFor`, Task 1) — por eso devuelve también `userId` y
   * `riderId`, que esos llamadores sacan del DTO antes de responderlo
   * (ninguno de los dos es parte de `OrderDto`, que no los declara).
   * `etaMinMinutes`/`etaMaxMinutes` salen de las columnas propias del
   * pedido (snapshot al momento de la compra), nunca de `delivery_zones`:
   * la zona pudo cambiar su ETA después y el pedido ya hecho no se altera.
   *
   * No es `private` (Task 3): `PaymentsService.refundOrder` también lo
   * necesita, DESPUÉS de su propia transacción, para armar el mismo par
   * `(OrderDto, userId)` que `transition()` le pasa a
   * `OrderEventsService.emitStatusChanged` — mismo patrón de
   * desestructuración (`const { userId, ...dto } = ...`), reusando este
   * método en vez de duplicar la reconstrucción del DTO.
   */
  async loadOrderDto(
    orderId: string,
  ): Promise<(OrderDto & { userId: string; riderId: string | null }) | null> {
    const byId = await this.loadOrderDtos([orderId]);
    return byId.get(orderId) ?? null;
  }

  /**
   * Versión por lotes de `loadOrderDto` (final review, Important 4): la
   * misma reconstrucción desde el snapshot, pero para N pedidos con una
   * cantidad FIJA de queries (`= any($1)` por tabla, armado en memoria —
   * mismo patrón que `CatalogService.getPublicCatalog`), en vez de 5 queries
   * por pedido. La usan las listas (`findForKitchen`/`findForUser`).
   *
   * Un id que no resuelve a ninguna fila de `orders` (p. ej. borrado entre
   * el select de ids del caller y esta carga) simplemente no aparece en el
   * `Map` devuelto — nunca tira; el caller decide si eso es un 404 o si se
   * descarta en silencio de una lista.
   */
  private async loadOrderDtos(
    orderIds: string[],
  ): Promise<Map<string, OrderDto & { userId: string; riderId: string | null }>> {
    const result = new Map<
      string,
      OrderDto & { userId: string; riderId: string | null }
    >();
    if (orderIds.length === 0) {
      return result;
    }

    const orderRows: OrderSnapshotRow[] = await this.dataSource.query(
      `select id, order_number, user_id, status, payment_method, subtotal_cents, delivery_fee_cents,
              discount_total_cents, total_cents, eta_min_minutes, eta_max_minutes,
              address_formatted_snapshot, address_reference_snapshot, created_at, rider_id, delivery_code
       from orders
       where id = any($1)`,
      [orderIds],
    );
    if (orderRows.length === 0) {
      return result;
    }
    const foundOrderIds = orderRows.map((row) => row.id);

    const paymentRows: Array<{
      order_id: string;
      status: PaymentStatus;
      checkout_url: string | null;
    }> = await this.dataSource.query(
      `select order_id, status, checkout_url from payments where order_id = any($1)`,
      [foundOrderIds],
    );
    const paymentByOrder = new Map(paymentRows.map((row) => [row.order_id, row]));

    const itemRows: Array<{
      id: string;
      order_id: string;
      size_name_snapshot: string;
      crust_name_snapshot: string;
      unit_price_snapshot_cents: number;
      quantity: number;
    }> = await this.dataSource.query(
      `select id, order_id, size_name_snapshot, crust_name_snapshot, unit_price_snapshot_cents, quantity
       from order_items where order_id = any($1) order by id asc`,
      [foundOrderIds],
    );
    const itemIds = itemRows.map((row) => row.id);

    const halfRows: Array<{
      id: string;
      order_item_id: string;
      half: 'full' | 'left' | 'right';
      product_name_snapshot: string;
      price_snapshot_cents: number;
    }> =
      itemIds.length === 0
        ? []
        : await this.dataSource.query(
            `select id, order_item_id, half, product_name_snapshot, price_snapshot_cents
             from order_item_halves where order_item_id = any($1) order by id asc`,
            [itemIds],
          );
    const halfIds = halfRows.map((row) => row.id);

    const modifierRows: Array<{
      order_item_half_id: string;
      kind: 'add' | 'remove';
      ingredient_id_snapshot: string | null;
      option_id_snapshot: string | null;
      name_snapshot: string;
      price_snapshot_cents: number;
    }> =
      halfIds.length === 0
        ? []
        : await this.dataSource.query(
            `select order_item_half_id, kind, ingredient_id_snapshot, option_id_snapshot,
                    name_snapshot, price_snapshot_cents
             from order_item_modifiers where order_item_half_id = any($1) order by id asc`,
            [halfIds],
          );

    const modifiersByHalf = new Map<string, PricedModifier[]>();
    for (const row of modifierRows) {
      const list = modifiersByHalf.get(row.order_item_half_id) ?? [];
      list.push({
        kind: row.kind,
        optionId: row.option_id_snapshot,
        ingredientId: row.ingredient_id_snapshot,
        nameSnapshot: row.name_snapshot,
        priceCents: Number(row.price_snapshot_cents),
      });
      modifiersByHalf.set(row.order_item_half_id, list);
    }

    const halvesByItem = new Map<string, PricedHalf[]>();
    for (const row of halfRows) {
      const list = halvesByItem.get(row.order_item_id) ?? [];
      list.push({
        half: row.half,
        productId: '',
        productNameSnapshot: row.product_name_snapshot,
        priceCents: Number(row.price_snapshot_cents),
        modifiers: modifiersByHalf.get(row.id) ?? [],
      });
      halvesByItem.set(row.order_item_id, list);
    }

    const itemsByOrder = new Map<string, PricedItem[]>();
    for (const row of itemRows) {
      const list = itemsByOrder.get(row.order_id) ?? [];
      list.push({
        sizeId: '',
        sizeNameSnapshot: row.size_name_snapshot,
        crustId: '',
        crustNameSnapshot: row.crust_name_snapshot,
        quantity: row.quantity,
        unitPriceCents: Number(row.unit_price_snapshot_cents),
        lineTotalCents: Number(row.unit_price_snapshot_cents) * row.quantity,
        halves: halvesByItem.get(row.id) ?? [],
      });
      itemsByOrder.set(row.order_id, list);
    }

    // Task 5: `discounts` (aditivo a `OrderDto`) sale de `order_discounts`,
    // nunca se reconstruye desde `discount_total_cents` — distintos
    // orígenes (promo/cupón/honrado + premio) pueden sumar ese mismo total
    // de más de una forma, así que hace falta la fila real de cada uno.
    const discountRows: Array<{
      order_id: string;
      origin: DiscountOrigin;
      label_snapshot: string;
      amount_cents: number;
    }> = await this.dataSource.query(
      `select order_id, origin, label_snapshot, amount_cents
       from order_discounts where order_id = any($1) order by created_at asc`,
      [foundOrderIds],
    );
    const discountsByOrder = new Map<string, AppliedDiscountDto[]>();
    for (const row of discountRows) {
      const list = discountsByOrder.get(row.order_id) ?? [];
      list.push({
        origin: row.origin,
        labelSnapshot: row.label_snapshot,
        amountCents: Number(row.amount_cents),
      });
      discountsByOrder.set(row.order_id, list);
    }

    // Task 2 (rebanada 3, seguimiento): historial de transiciones, del más
    // viejo al más nuevo (`order by created_at asc`, igual orden que el
    // array que espera el cliente) — mismo patrón de lote que
    // `order_discounts` arriba, nunca una query por pedido.
    const historyRows: Array<{
      order_id: string;
      status: OrderStatus;
      created_at: Date;
    }> = await this.dataSource.query(
      `select order_id, status, created_at from order_status_history
       where order_id = any($1) order by created_at asc`,
      [foundOrderIds],
    );
    const historyByOrder = new Map<string, Array<{ status: OrderStatus; at: string }>>();
    for (const row of historyRows) {
      const list = historyByOrder.get(row.order_id) ?? [];
      list.push({ status: row.status, at: row.created_at.toISOString() });
      historyByOrder.set(row.order_id, list);
    }

    // `order_ratings.order_id` es `UNIQUE` (Task 13): a lo sumo una fila por
    // pedido, así que el `Map` guarda la fila directamente, no un array.
    const ratingRows: Array<{
      order_id: string;
      stars: number;
      comment: string | null;
      created_at: Date;
    }> = await this.dataSource.query(
      `select order_id, stars, comment, created_at from order_ratings
       where order_id = any($1)`,
      [foundOrderIds],
    );
    const ratingByOrder = new Map(
      ratingRows.map((row) => [
        row.order_id,
        { stars: row.stars, comment: row.comment, createdAt: row.created_at.toISOString() },
      ]),
    );

    for (const orderRow of orderRows) {
      result.set(
        orderRow.id,
        this.toOrderDto(
          orderRow,
          paymentByOrder.get(orderRow.id),
          itemsByOrder.get(orderRow.id) ?? [],
          discountsByOrder.get(orderRow.id) ?? [],
          historyByOrder.get(orderRow.id) ?? [],
          ratingByOrder.get(orderRow.id) ?? null,
        ),
      );
    }
    return result;
  }

  private toOrderDto(
    orderRow: OrderSnapshotRow,
    paymentRow: { status: PaymentStatus; checkout_url: string | null } | undefined,
    items: PricedItem[],
    discounts: AppliedDiscountDto[],
    statusHistory: Array<{ status: OrderStatus; at: string }>,
    rating: { stars: number; comment: string | null; createdAt: string } | null,
  ): OrderDto & { userId: string; riderId: string | null } {
    return {
      id: orderRow.id,
      orderNumber: orderRow.order_number,
      userId: orderRow.user_id,
      riderId: orderRow.rider_id,
      status: orderRow.status,
      paymentMethod: orderRow.payment_method,
      paymentStatus: paymentRow?.status ?? PaymentStatus.PENDING,
      subtotalCents: Number(orderRow.subtotal_cents),
      deliveryFeeCents: Number(orderRow.delivery_fee_cents),
      discountTotalCents: Number(orderRow.discount_total_cents),
      totalCents: Number(orderRow.total_cents),
      etaMinMinutes: orderRow.eta_min_minutes,
      etaMaxMinutes: orderRow.eta_max_minutes,
      address: {
        formattedAddress: orderRow.address_formatted_snapshot,
        referenceNote: orderRow.address_reference_snapshot,
      },
      items,
      discounts,
      createdAt: orderRow.created_at.toISOString(),
      deliveryCode: orderRow.delivery_code,
      statusHistory,
      rating,
      // Final review, Important 3: el link guardado al crear el pedido,
      // sólo mientras todavía hay algo que pagar (`pending_payment`). Una
      // vez pagado, expirado o cancelado, el link ya no le sirve al cliente
      // y no se expone.
      ...(orderRow.status === OrderStatus.PENDING_PAYMENT && paymentRow?.checkout_url
        ? { checkoutUrl: paymentRow.checkout_url }
        : {}),
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    const code =
      (error as { code?: string; driverError?: { code?: string } })
        ?.driverError?.code ?? (error as { code?: string })?.code;
    return code === UNIQUE_VIOLATION;
  }
}
