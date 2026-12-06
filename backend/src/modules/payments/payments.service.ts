import {
  BadGatewayException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OrderStatus, PaymentMethod } from '../orders/entities/order.entity';
import { OrdersService } from '../orders/orders.service';
import { OrderEventsService } from '../realtime/order-events.service';
import {
  MERCADO_PAGO_CLIENT,
  MercadoPagoClient,
  MercadoPagoNotFoundError,
  MercadoPagoPayment,
  MercadoPagoRefund,
} from './mercado-pago.client';
import { PaymentStatus } from './entities/payment.entity';

interface PaymentRow {
  id: string;
  status: PaymentStatus;
  amountCents: number;
  provider: PaymentMethod;
}

interface ReconcileResult {
  /** Estado autoritativo de `payments` DESPUÉS de esta llamada a `reconcile` (haya escrito o no). */
  paymentStatus: PaymentStatus;
}

/**
 * Señal interna para distinguir, en el `catch` de `refundOrder`, un fallo
 * real de `MercadoPagoClient.refund` (red, 500, o un reembolso que Mercado
 * Pago no aprueba) de `ConflictException`/`NotFoundException`, que deben
 * seguir propagando tal cual. Mismo patrón que `MercadoPagoPreferenceError`
 * en `orders.service.ts`: no se exporta, es un detalle de implementación de
 * este archivo.
 */
class MercadoPagoRefundError extends Error {}

/** Código de error de Postgres para violación de unique constraint. */
const UNIQUE_VIOLATION = '23505';

interface PaymentForRefundRow {
  id: string;
  status: PaymentStatus;
  amountCents: number;
  mpPaymentId: string | null;
  provider: PaymentMethod;
}

/**
 * Confirmación de pago contra Mercado Pago (Task 9, fix round 1 sobre
 * hallazgos Critical 1/2 e Important 3/5/6 del review). El principio de todo
 * este archivo: el webhook (y el sync del cliente) sólo le dicen a este
 * servicio QUÉ pago volver a mirar — nunca QUÉ ESTADO tiene. El estado real
 * siempre se re-pide a la API de Mercado Pago (`getPayment`/
 * `findPaymentByExternalReference`, el "estado autoritativo") antes de
 * decidir nada.
 *
 * Fix round 1 agrega dos invariantes nuevos sobre esa base:
 *
 * 1. **Monotonicidad** (Critical 1): una vez que `payments.status` es
 *    `approved`, `reconcile` nunca lo vuelve a escribir, sin importar qué
 *    diga la notificación que llega después (otro `data.id` con un estado
 *    distinto, o el mismo `data.id` con un estado "downstream" real como
 *    `refunded`/`charged_back` — ese caso es responsabilidad explícita de
 *    Task 10, no de este reconcile genérico). Un pago ya aprobado es plata
 *    ya cobrada; ninguna entrega tardía o fuera de orden lo puede deshacer
 *    desde este método.
 * 2. **Reintento idempotente de la transición** (Critical 2): a diferencia
 *    de la versión original, el llamador NO decide si intentar
 *    `transition()` mirando si el estado "cambió en esta llamada" — lo
 *    intenta siempre que el estado autoritativo (ya sea porque acaba de
 *    cambiar o porque ya estaba así de una entrega anterior) sea `approved`.
 *    `transition()` ya tiene su propio lock y su propia máquina de estados;
 *    si el pedido ya avanzó, tira `ConflictException`, que `attemptTransition`
 *    atrapa y loguea sin romper el webhook. Esto hace que un pedido que quedó
 *    "pagado pero nunca pasó a cocina" (por una caída entre el commit de
 *    `payments` y el llamado a `transition` en una entrega anterior) se
 *    autocorrija en la próxima entrega/sync, en vez de quedar atascado para
 *    siempre.
 *
 * `OrdersService` se inyecta con `forwardRef` porque `PaymentsModule`
 * importa `OrdersModule` (para poder llamar `transition`/`findByIdFor`) y,
 * desde Task 10, `OrdersModule` va a importar `PaymentsModule` de vuelta
 * (reembolsos al cancelar/rechazar) — un ciclo real entre ambos módulos.
 * Ver la "Decisión de wiring" en `payments.module.ts`.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(MERCADO_PAGO_CLIENT) private readonly mercadoPago: MercadoPagoClient,
    @Inject(forwardRef(() => OrdersService))
    private readonly orders: OrdersService,
    private readonly orderEvents: OrderEventsService,
  ) {}

  /**
   * Camino del webhook (`POST /payments/mercadopago/webhook`): `dataId` es
   * el `data.id` del body (el id de pago de Mercado Pago), que NUNCA se usa
   * para decidir nada por sí mismo — sólo como clave para pedirle a
   * `getPayment` el estado autoritativo. `rawPayload` es el body completo
   * de la entrega, que se guarda en `payment_events` tal cual llegó, sin
   * importar qué diga (ver el comentario de `reconcile`: ese registro es lo
   * que permite auditar después qué mandó Mercado Pago en cada entrega,
   * incluida una que mienta).
   *
   * Fix round 1, Important 5: si `getPayment` tira porque `dataId` no
   * resuelve a ningún pago real de Mercado Pago (ids ajenos, de prueba, o
   * simplemente un 404 de su API), esto se atrapa específicamente acá y se
   * loguea en vez de dejar que la excepción burbujee como 500 — un 500 hace
   * que Mercado Pago reintente ESE `data.id` para siempre, y un id que no
   * existe nunca va a dejar de no existir. No se inserta fila en
   * `payment_events` para este caso (ver la nota de esquema en
   * `payments.module.ts`/el reporte de este fix round): no hay `payment_id`
   * que ponerle a la fila, porque no hay ningún pago nuestro al que
   * asociarla.
   *
   * Fix round 2 (regresión del fix round 1, señalada en el re-review): el
   * catch de acá SÓLO atrapa `MercadoPagoNotFoundError` (404 real de la API
   * de Mercado Pago contra ESE `data.id`) — cualquier otro error
   * (`MercadoPagoHttpClient.request` tirando por un 500/429/lo que sea, o
   * `fetch` rechazando por timeout/falla de red) se re-lanza sin atraparlo,
   * así el controller deja que burbujee como 500 y Mercado Pago reintenda la
   * entrega, exactamente como antes del fix round 1. La versión anterior
   * atrapaba CUALQUIER error acá (un catch-all alrededor de `getPayment`),
   * lo que silenciaba con 200 una entrega real de un pago aprobado si la API
   * de Mercado Pago fallaba transitoriamente justo en esa consulta — el
   * pedido se quedaba `pending_payment` para siempre (sin que Mercado Pago
   * supiera que debía reintentar), exactamente la clase de falla que este
   * módulo entero existe para evitar.
   *
   * Un `data.id` que SÍ resuelve contra la API pero cuyo `externalReference`
   * no corresponde a ningún pedido nuestro (`reconcile` devuelve `null`
   * porque no hay fila en `payments` para ese `externalReference`) no hace
   * nada más: el caller (`PaymentsController`) igual responde 200, porque
   * no hay nada que reintentar.
   */
  async handleWebhookNotification(
    dataId: string,
    rawPayload: Record<string, unknown>,
  ): Promise<void> {
    let providerPayment: MercadoPagoPayment;
    try {
      providerPayment = await this.mercadoPago.getPayment(dataId);
    } catch (error) {
      if (!(error instanceof MercadoPagoNotFoundError)) {
        // Falla real de la API de Mercado Pago (500, timeout, rate-limit,
        // error de red) — no es "este id no existe". Se re-lanza para que
        // el controller devuelva 500 y Mercado Pago reintente la entrega.
        throw error;
      }
      this.logger.warn(
        `No se pudo resolver el pago "${dataId}" contra la API de Mercado Pago ` +
          `(${error.message}). Se ignora esta notificación: no hay ` +
          `payment_id propio para registrar un evento, y reintentar un id que no ` +
          `existe no lo va a resolver.`,
      );
      return;
    }

    const result = await this.reconcile(
      providerPayment.externalReference,
      providerPayment,
      rawPayload,
    );
    if (result?.paymentStatus === PaymentStatus.APPROVED) {
      await this.attemptTransition(providerPayment.externalReference);
    }
  }

  /**
   * Reembolso al cancelar/rechazar un pedido ya pago (Task 10). Lo llama
   * `OrdersAdminController` (`cancel`/`reject`) en vez de cada uno llamar
   * por separado a `refundOrder` y después a `OrdersService.transition`:
   * desde el fix round 1 (Critical 1), ESTE método hace las dos cosas —
   * reembolso Y transición — dentro de UNA SOLA transacción, usando
   * `OrdersService.lockForTransition`/`writeTransition` sobre el mismo
   * `manager`. Antes, el controller llamaba a `refundOrder` y recién
   * DESPUÉS, en una transacción nueva, a `transition`: si la transición
   * resultaba ilegal (por ejemplo, `reject` sobre un pedido que ya está
   * `accepted`, donde la máquina de estados sólo permite rechazar desde
   * `pending_acceptance`), la plata ya había vuelto al cliente para
   * entonces, y el pedido quedaba "reembolsado pero todavía activo" para
   * siempre (un reintento ve `payments.status = 'refunded'` y tira 409 de
   * nuevo, sin que nada vuelva a tocar Mercado Pago). Fusionar ambos pasos
   * en una transacción con el lock de `orders` sostenido de punta a punta
   * es lo que lo vuelve imposible: o la transición es válida y el
   * reembolso Y la transición se confirman juntos, o no se confirma nada
   * (ni la plata se mueve, ni el pedido cambia de estado) — nunca a mitad
   * de camino.
   *
   * El controller decide SI corresponde llamar a este método (pedido de
   * Mercado Pago con pago `approved`); ese chequeo (`isRefundableMercadoPagoOrder`)
   * sigue siendo sólo una optimización para no tocar Mercado Pago en un
   * pedido en efectivo o sin pago aprobado — la validación que realmente
   * importa (si la transición a `targetStatus` es legal) la hace este
   * método, no el controller.
   *
   * Corre en una sola transacción:
   *
   * 1. `OrdersService.lockForTransition(manager, orderId, targetStatus)` —
   *    toma el row lock sobre `orders` y valida la transición ANTES de
   *    tocar `payments` o llamar a Mercado Pago (Critical 1): si no es
   *    legal, tira `ConflictException` (409) acá mismo, sin insertar nada
   *    en `refunds` ni llamar a `MercadoPagoClient.refund` una sola vez.
   * 2. `select ... for update` sobre la fila de `payments` del pedido —
   *    mismo patrón de lock que `reconcile`/`OrdersService.transition`:
   *    serializa dos llamadas concurrentes sobre el mismo pedido (dos
   *    cancelaciones, o una cancelación y un rechazo corriendo a la vez)
   *    una detrás de la otra, nunca en paralelo.
   * 3. Si la fila ya está `refunded`, tira `ConflictException` (409) sin
   *    tocar nada más — éste es el camino normal de "cancelar/rechazar dos
   *    veces", porque la primera llamada ya deja `payments.status =
   *    'refunded'`. Este chequeo es independiente del paso 1: corre aunque
   *    la transición en sí todavía sería legal (por eso hace falta, ver
   *    Important 3 del review).
   * 4. Inserta la fila de `refunds` con la clave determinística
   *    `'refund:' + orderId` ANTES de llamar a Mercado Pago. Si por algún
   *    motivo el lock de arriba no alcanzara a serializar dos intentos (dos
   *    transacciones corriendo en conexiones distintas sobre una fila que
   *    todavía no existe en la primera pasada), el `UNIQUE` de
   *    `refunds.idempotency_key` (Task 3) es la segunda barrera: un `23505`
   *    acá se trata como "ya se reembolsó" ⇒ 409, nunca un 500 — mismo
   *    patrón que `orders.idempotency_key` en `OrdersService.createOrder`.
   * 5. Llama a `MercadoPagoClient.refund` con ESE MISMO valor como
   *    `X-Idempotency-Key`, así un reintento de Mercado Pago (si lo hubiera)
   *    devuelve el mismo reembolso en vez de crear uno nuevo del lado de
   *    ellos.
   * 6. Mercado Pago puede responder `approved`, `pending`, `rejected` — o
   *    `in_process` u otro estado abierto (final review, Important 2: el
   *    SDK tipa este campo como `string` libre). Regla: SÓLO `rejected`
   *    exacto (o que la llamada tire) es fracaso; todo lo demás se trata
   *    como `pending` abajo, y su valor crudo queda en `refunds.status`.
   *    (Ruling original de fix round 1, Important 2, para `pending`:)
   *    `approved` Y `pending` se tratan IGUAL para la máquina de
   *    estados — ambos pasan `payments.status` a `refunded` y disparan la
   *    transición, porque en los dos casos Mercado Pago ya se comprometió a
   *    devolver la plata, y lo que importa para no cocinar/entregar algo ya
   *    reembolsado es ESE compromiso, no si ya se liquidó. La distinción sí
   *    se preserva en `refunds.status` (columna separada de
   *    `payments.status`): ahí se guarda el valor real que mandó Mercado
   *    Pago (`approved` o `pending`), para que una reconciliación posterior
   *    pueda distinguir un reembolso ya completado de uno todavía en
   *    camino. Sólo `rejected`, o que la llamada tire (red, 500, lo que
   *    sea), hace rollback de TODA la transacción (incluida la fila de
   *    `refunds` recién insertada) y termina en `BadGatewayException`
   *    (502): el pedido no puede quedar cancelado/rechazado con Mercado
   *    Pago habiendo dicho que no.
   * 7. Sólo si el paso 6 no tiró, `OrdersService.writeTransition(manager,
   *    orderId, targetStatus, createdBy)` escribe `orders.status` y
   *    `order_status_history` — en la MISMA transacción que el reembolso,
   *    bajo el MISMO lock de `orders` tomado en el paso 1.
   */
  async refundOrder(
    orderId: string,
    targetStatus: OrderStatus,
    reason: string,
    createdBy: string | null,
  ): Promise<void> {
    const idempotencyKey = `refund:${orderId}`;

    try {
      await this.dataSource.transaction(async (manager) => {
        // Critical 1: validar la transición ANTES de tocar `payments` o
        // llamar a Mercado Pago. Si esto tira, nada de lo que sigue corre.
        await this.orders.lockForTransition(manager, orderId, targetStatus);

        const [payment]: PaymentForRefundRow[] = await manager.query(
          `select id, status, amount_cents as "amountCents", mp_payment_id as "mpPaymentId", provider
           from payments where order_id = $1 for update`,
          [orderId],
        );
        if (!payment) {
          throw new NotFoundException(`Pedido ${orderId} no encontrado`);
        }
        if (payment.provider !== PaymentMethod.MERCADOPAGO) {
          // Defensivo: `OrdersAdminController` ya filtra por
          // `paymentMethod`/`paymentStatus` del pedido antes de llamar acá,
          // pero este método no confía ciegamente en eso — un pedido en
          // efectivo nunca debería llegar hasta acá.
          throw new ConflictException(
            `El pago del pedido ${orderId} no es de Mercado Pago`,
          );
        }
        if (payment.status === PaymentStatus.REFUNDED) {
          throw new ConflictException(
            `El pago del pedido ${orderId} ya fue reembolsado`,
          );
        }

        const [refundRow]: Array<{ id: string }> = await manager.query(
          `insert into refunds (payment_id, amount_cents, reason, status, idempotency_key, created_by)
           values ($1, $2, $3, $4, $5, $6)
           returning id`,
          [
            payment.id,
            payment.amountCents,
            reason,
            PaymentStatus.PENDING,
            idempotencyKey,
            createdBy,
          ],
        );

        let mpResult: MercadoPagoRefund;
        try {
          mpResult = await this.mercadoPago.refund({
            mpPaymentId: payment.mpPaymentId!,
            amountCents: payment.amountCents,
            idempotencyKey,
          });
        } catch {
          throw new MercadoPagoRefundError();
        }

        if (mpResult.status === 'rejected') {
          // La plata no volvió y Mercado Pago no se comprometió a que
          // vuelva. Tratarlo igual que una falla de red: rollback completo,
          // el pedido se queda exactamente como estaba.
          throw new MercadoPagoRefundError();
        }

        // Final review, Important 2 (generaliza el ruling de Task 10 sobre
        // `pending`): CUALQUIER estado que no sea exactamente `rejected` —
        // `approved`, `pending`, `in_process` o uno que Mercado Pago agregue
        // mañana — cuenta como "Mercado Pago aceptó el reembolso". Acá la
        // asimetría es la inversa que en el estado de un PAGO: tratar un
        // estado desconocido como falla haría rollback de nuestro lado
        // mientras la plata ya está saliendo del suyo (pedido activo con
        // reembolso en curso, irrecuperable). `refunds.status` (varchar)
        // guarda el valor CRUDO para la reconciliación humana posterior.
        await manager.query(
          `update refunds set mp_refund_id = $1, status = $2 where id = $3`,
          [mpResult.id, mpResult.status, refundRow.id],
        );
        await manager.query(`update payments set status = $1 where id = $2`, [
          PaymentStatus.REFUNDED,
          payment.id,
        ]);

        // Recién acá, con el reembolso ya confirmado (o en camino) dentro
        // de esta misma transacción: la transición en sí, bajo el mismo
        // lock de `orders` tomado arriba por `lockForTransition`.
        await this.orders.writeTransition(manager, orderId, targetStatus, createdBy);
      });

      // Task 3: fuera de la transacción (ya confirmada), mismo patrón que
      // `OrdersService.transition` — `loadOrderDto` corre en su propia
      // conexión del pool, y se desestructura `userId` del resultado en vez
      // de descartarlo, porque `emitStatusChanged` lo necesita.
      const result = await this.orders.loadOrderDto(orderId);
      const { userId, riderId: _riderId, ...dto } = result!;
      await this.orderEvents.emitStatusChanged(dto, userId);
    } catch (error) {
      if (error instanceof MercadoPagoRefundError) {
        throw new BadGatewayException(
          `No se pudo reembolsar el pago del pedido ${orderId} en Mercado Pago`,
        );
      }
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          `El pago del pedido ${orderId} ya fue reembolsado`,
        );
      }
      throw error;
    }
  }

  /**
   * Camino del sync (`POST /orders/:id/payment/sync`, Task 9): el cliente
   * volvió del checkout de Mercado Pago sin que el webhook haya llegado
   * (o haya llegado) todavía, y quiere forzar una re-consulta.
   *
   * Fix round 1, Critical 2: si el pago YA está `approved` (por ejemplo,
   * una entrega de webhook anterior lo aprobó pero se cayó antes de llamar a
   * `transition`), no hace falta volver a consultar a Mercado Pago — alcanza
   * con reintentar `transition` directamente. Esto es lo que vuelve
   * autocurable el escenario "pago aprobado pero pedido nunca pasó a
   * cocina".
   *
   * Fix round 1, Important 6: si el pago TODAVÍA no está `approved`, este
   * método ya NO usa `getPayment(mp_payment_id)` con el id guardado — ese id
   * puede ser el de un intento RECHAZADO anterior (el cliente reintentó y
   * Mercado Pago le asignó un id de pago distinto al segundo intento). Usar
   * siempre `findPaymentByExternalReference(orderId)` en este caso es lo que
   * permite encontrar un intento posterior aprobado aunque el primero haya
   * quedado guardado. (La lógica de qué resultado de esa búsqueda se usa —
   * `results[0]` en el cliente de Task 8 — es una limitación conocida y
   * deliberadamente fuera de este fix round; ver el reporte.)
   */
  async confirmFromProvider(orderId: string): Promise<PaymentStatus> {
    const [row]: Array<{ status: PaymentStatus }> = await this.dataSource.query(
      `select status from payments where order_id = $1`,
      [orderId],
    );
    if (!row) {
      // No debería pasar: todo pedido de Mercado Pago nace con su fila de
      // `payments` en la misma transacción (`OrdersService.createOrder`,
      // Task 8). Si pasa, no hay nada para reconciliar.
      return PaymentStatus.PENDING;
    }

    if (row.status === PaymentStatus.APPROVED) {
      await this.attemptTransition(orderId);
      return PaymentStatus.APPROVED;
    }

    if (row.status === PaymentStatus.REFUNDED) {
      // Final review, Important 1: un pago ya reembolsado es terminal — ni
      // se vuelve a consultar a Mercado Pago ni se intenta mover el pedido
      // (que ya quedó cancelado/rechazado en la misma transacción del
      // reembolso). `reconcile` tiene el mismo guard, por si se llegara
      // por otro camino.
      return PaymentStatus.REFUNDED;
    }

    const providerPayment = await this.mercadoPago.findPaymentByExternalReference(orderId);

    const result = await this.reconcile(orderId, providerPayment, null);
    if (!result) {
      return row.status;
    }
    if (result.paymentStatus === PaymentStatus.APPROVED) {
      await this.attemptTransition(orderId);
    }
    return result.paymentStatus;
  }

  /**
   * Intenta mover el pedido a `pending_acceptance` y traga el
   * `ConflictException` si ya no es una transición válida (el pedido ya
   * avanzó por otra vía, por ejemplo el job de expiración de Task 11
   * llegando primero). Fix round 1, Critical 2: se llama en TODA entrega
   * cuyo estado autoritativo sea `approved`, no sólo cuando `payments`
   * cambió de estado en esa llamada puntual — así una entrega posterior
   * repite el intento y el pedido se autocorrige si una vez anterior se
   * cayó justo entre el commit de `payments` y este llamado.
   */
  private async attemptTransition(orderId: string): Promise<void> {
    try {
      await this.orders.transition(orderId, OrderStatus.PENDING_ACCEPTANCE, null);
    } catch (error) {
      if (error instanceof ConflictException) {
        this.logger.warn(
          `Pago de ${orderId} está aprobado pero el pedido ya no acepta pasar a ` +
            `"pending_acceptance" (probablemente ya avanzó, por ejemplo por Task 11): ` +
            `${error.message}. No se reintenta en esta llamada; una entrega/sync` +
            ` posterior lo va a volver a intentar si todavía hiciera falta.`,
        );
        return;
      }
      throw error;
    }
  }

  /**
   * Núcleo de la idempotencia (Review Focus 2 del brief original) y, desde
   * el fix round 1, también el núcleo de la monotonicidad (Critical 1) y de
   * las dos validaciones de Important 3. Corre en una transacción con
   * `select ... for update` sobre la fila de `payments` del pedido: eso
   * serializa dos entregas del mismo pago (o una entrega y un sync corriendo
   * al mismo tiempo) una detrás de la otra, nunca en paralelo.
   *
   * Si `rawPayload` viene (sólo en el camino del webhook), inserta una fila
   * NUEVA en `payment_events` por CADA llamada — nunca dedup por `data.id`
   * (ver el comentario de la entidad `PaymentEvent`: Mercado Pago puede
   * reentregar la misma notificación, y el diseño de idempotencia de este
   * módulo es "cada entrega se registra, se vuelve a chequear contra la
   * API, y recién ahí se decide si cambia algo" — nunca "si ya vi este
   * `data.id`, lo ignoro"). Esto pasa SIEMPRE, incluso en los casos de
   * abajo donde no se termina escribiendo `payments`: el registro de
   * auditoría de "qué llegó" es independiente de "qué se hizo con eso".
   *
   * Orden de los chequeos, cada uno "no autoritativo => no tocar `payments`,
   * marcar el evento procesado y devolver el estado actual sin cambios":
   *
   * 1. **Pedido en efectivo** (Important 3b): si `payments.provider` no es
   *    `mercadopago`, esta fila nunca debería pasar por este flujo — se
   *    ignora. (`payments.provider` es la misma fuente de verdad que
   *    `orders.payment_method`: Task 8 los fija juntos al crear el pedido, y
   *    son mutuamente consistentes por diseño; no hace falta un join a
   *    `orders` para chequear esto.)
   * 2. **Monotonicidad** (Critical 1; `refunded` sumado en el final review,
   *    Important 1): si la fila YA está `approved` o `refunded`, no se
   *    vuelve a escribir sin importar qué diga la notificación — ni para un
   *    `data.id` distinto (un intento previo abandonado entregando tarde),
   *    ni para el mismo `data.id` reportando un estado "downstream" real
   *    (`refunded`/`charged_back`, que es responsabilidad explícita de
   *    Task 10, no de este método).
   * 3. **Mismatch de monto** (Important 3a): si la API dice `approved` pero
   *    `amountCents` no coincide con `payments.amount_cents` (la misma
   *    fuente que se usó para fijar ese campo al crear el pedido, Task 8),
   *    no se aprueba — se trata como un estado no resuelto. Esto NO tira
   *    500; es una discrepancia a investigar, no un error de sistema.
   * 4. **Sin cambio real** (idempotencia original): si el estado mapeado es
   *    igual al ya guardado, no hay nada que escribir.
   *
   * Sólo si pasa los cuatro chequeos se escribe `payments.status`/
   * `mp_payment_id`.
   */
  private async reconcile(
    orderId: string,
    providerPayment: MercadoPagoPayment | null,
    rawPayload: Record<string, unknown> | null,
  ): Promise<ReconcileResult | null> {
    return this.dataSource.transaction(async (manager) => {
      const [row]: PaymentRow[] = await manager.query(
        `select id, status, amount_cents as "amountCents", provider
         from payments where order_id = $1 for update`,
        [orderId],
      );
      if (!row) {
        return null;
      }

      let eventId: string | undefined;
      if (rawPayload) {
        const [event]: Array<{ id: string }> = await manager.query(
          `insert into payment_events (payment_id, raw_payload, processed)
           values ($1, $2, false)
           returning id`,
          [row.id, rawPayload],
        );
        eventId = event.id;
      }

      const markEventProcessed = async (): Promise<void> => {
        if (eventId) {
          await manager.query(`update payment_events set processed = true where id = $1`, [
            eventId,
          ]);
        }
      };

      // 1. Pedido en efectivo: este flujo nunca lo debe tocar.
      if (row.provider !== PaymentMethod.MERCADOPAGO) {
        this.logger.warn(
          `Notificación/sync de Mercado Pago para el pedido ${orderId}, cuyo pago es ` +
            `"${row.provider}", no "mercadopago". Se ignora sin tocar \`payments\`.`,
        );
        await markEventProcessed();
        return { paymentStatus: row.status };
      }

      if (!providerPayment) {
        await markEventProcessed();
        return { paymentStatus: row.status };
      }

      // 2. Monotonicidad: una fila ya `approved` o `refunded` nunca se
      // vuelve a escribir desde este método, sin importar el `data.id` o el
      // estado entrantes. `refunded` (final review, Important 1) es tan
      // terminal como `approved`: lo escribe sólo `refundOrder` (Task 10),
      // y sin este chequeo una reentrega tardía del webhook (o un sync del
      // cliente) que viera el pago todavía `approved` en la API de Mercado
      // Pago lo pisaba de vuelta a `approved`/`rejected`.
      if (this.isTerminalPaymentStatus(row.status)) {
        await markEventProcessed();
        return { paymentStatus: row.status };
      }

      const newStatus = this.mapProviderStatus(providerPayment.status);

      // 3. Mismatch de monto: no se aprueba un pago cuyo monto no coincide
      // con lo que el pedido dice que cuesta.
      if (newStatus === PaymentStatus.APPROVED && providerPayment.amountCents !== row.amountCents) {
        this.logger.warn(
          `Mismatch de monto para el pedido ${orderId}: Mercado Pago reporta ` +
            `${providerPayment.amountCents} centavos, \`payments.amount_cents\` tiene ` +
            `${row.amountCents}. No se aprueba; queda como estado no resuelto.`,
        );
        await markEventProcessed();
        return { paymentStatus: row.status };
      }

      // 4. Idempotencia: sin cambio real, no hay nada que escribir.
      if (newStatus === row.status) {
        await markEventProcessed();
        return { paymentStatus: row.status };
      }

      await manager.query(
        `update payments set status = $1, mp_payment_id = $2, fee_cents = $3, net_received_cents = $4 where id = $5`,
        [
          newStatus,
          providerPayment.id,
          providerPayment.feeCents,
          providerPayment.netReceivedCents,
          row.id,
        ],
      );
      await markEventProcessed();

      return { paymentStatus: newStatus };
    });
  }

  /**
   * Mapeo explícito de TODOS los estados de pago que Mercado Pago documenta
   * a `PaymentStatus` propio (fix round 1, Critical 1 segunda instancia): ya
   * no hay un `default` silencioso que pueda mapear un estado desconocido o
   * intermedio a `PENDING` y, de rebote, downgradear una fila `approved` —
   * ese downgrade ya es imposible de todos modos porque `reconcile` corta
   * ANTES de llegar a este método si `row.status` ya es `approved` (ver el
   * punto 2 de ese método). Este mapeo sólo importa para una fila que
   * TODAVÍA no está `approved`.
   */
  private mapProviderStatus(status: MercadoPagoPayment['status']): PaymentStatus {
    switch (status) {
      case 'approved':
        return PaymentStatus.APPROVED;
      case 'pending':
      case 'in_process':
      case 'authorized':
      case 'in_mediation':
        // Ninguno de estos cuatro es una decisión definitiva de Mercado
        // Pago todavía (`in_mediation` normalmente ocurre DESPUÉS de un
        // `approved`, cuando el titular de la tarjeta disputa el cargo —
        // pero si se llega hasta acá es porque la fila todavía NO estaba
        // `approved`, así que no hay nada que downgradear).
        return PaymentStatus.PENDING;
      case 'rejected':
      case 'cancelled':
        return PaymentStatus.REJECTED;
      case 'refunded':
      case 'charged_back':
        // Un chargeback forzado por el banco del titular no es lo mismo que
        // un reembolso que inicia el local, pero `PaymentStatus` no
        // distingue los dos casos y ambos terminan en "la plata vuelve".
        // Task 10 es quien implementa el flujo de reembolso en sí (sobre
        // una fila que, en la práctica, el guard de monotonicidad de
        // `reconcile` ya va a tener marcada `approved` para entonces).
        return PaymentStatus.REFUNDED;
      default: {
        // Exhaustividad: si Mercado Pago agrega un estado que no está en el
        // union de `MercadoPagoPayment['status']`, este chequeo hace que
        // TypeScript marque este branch como inalcanzable en compilación. Si
        // de todos modos llega un string no tipado en runtime (una
        // respuesta real que no matchea lo documentado), se trata como "no
        // definitivo" en vez de aprobarlo a ciegas.
        const unknownStatus: never = status;
        this.logger.warn(
          `Estado de pago desconocido de Mercado Pago: "${String(unknownStatus)}". Se trata como pending.`,
        );
        return PaymentStatus.PENDING;
      }
    }
  }

  /**
   * Estados de `payments.status` que el webhook/sync nunca vuelve a
   * escribir (guard de monotonicidad de `reconcile`): `approved` (plata ya
   * cobrada, Task 9) y `refunded` (plata ya devuelta, Task 10; final
   * review, Important 1).
   */
  private isTerminalPaymentStatus(status: PaymentStatus): boolean {
    return status === PaymentStatus.APPROVED || status === PaymentStatus.REFUNDED;
  }

  /** Mismo patrón que `OrdersService.isUniqueViolation`/`CatalogService`. */
  private isUniqueViolation(error: unknown): boolean {
    const code =
      (error as { code?: string; driverError?: { code?: string } })
        ?.driverError?.code ?? (error as { code?: string })?.code;
    return code === UNIQUE_VIOLATION;
  }
}
