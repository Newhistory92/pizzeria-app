import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OrderStatus } from '../orders/entities/order.entity';
import { OrdersService } from '../orders/orders.service';
import {
  MERCADO_PAGO_CLIENT,
  MercadoPagoClient,
  MercadoPagoPayment,
} from './mercado-pago.client';
import { PaymentStatus } from './entities/payment.entity';

interface PaymentRow {
  id: string;
  status: PaymentStatus;
}

interface ReconcileResult {
  paymentStatus: PaymentStatus;
  becameApproved: boolean;
}

/**
 * Confirmación de pago contra Mercado Pago (Task 9). El principio de todo
 * este archivo: el webhook (y el sync del cliente) sólo le dicen a este
 * servicio QUÉ pago volver a mirar — nunca QUÉ ESTADO tiene. El estado real
 * siempre se re-pide a la API de Mercado Pago (`getPayment`/
 * `findPaymentByExternalReference`, el "estado autoritativo") antes de
 * decidir nada.
 *
 * `OrdersService` se inyecta con `forwardRef` porque `PaymentsModule`
 * importa `OrdersModule` (para poder llamar `transition`/`findByIdFor`) y,
 * desde Task 10, `OrdersModule` va a importar `PaymentsModule` de vuelta
 * (reembolsos al cancelar/rechazar) — un ciclo real entre ambos módulos.
 * Ver la "Decisión de wiring" en `payments.module.ts`.
 */
@Injectable()
export class PaymentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(MERCADO_PAGO_CLIENT) private readonly mercadoPago: MercadoPagoClient,
    @Inject(forwardRef(() => OrdersService))
    private readonly orders: OrdersService,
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
   * Un `data.id` que no corresponde a ningún pago nuestro (`reconcile`
   * devuelve `null` porque no hay fila en `payments` para ese
   * `externalReference`) no hace nada más: el caller (`PaymentsController`)
   * igual responde 200, porque no hay nada que reintentar.
   */
  async handleWebhookNotification(
    dataId: string,
    rawPayload: Record<string, unknown>,
  ): Promise<void> {
    const providerPayment = await this.mercadoPago.getPayment(dataId);
    const result = await this.reconcile(
      providerPayment.externalReference,
      providerPayment,
      rawPayload,
    );
    if (result?.becameApproved) {
      await this.orders.transition(
        providerPayment.externalReference,
        OrderStatus.PENDING_ACCEPTANCE,
        null,
      );
    }
  }

  /**
   * Camino del sync (`POST /orders/:id/payment/sync`, Task 9): el cliente
   * volvió del checkout de Mercado Pago sin que el webhook haya llegado
   * (o haya llegado) todavía, y quiere forzar una re-consulta. No inserta
   * fila en `payment_events` (`rawPayload = null` en `reconcile`): esto no
   * es una entrega de webhook, es una reconciliación manual, así que no hay
   * cuerpo de notificación que auditar.
   *
   * Si todavía no se guardó `mp_payment_id` (el webhook nunca llegó), usa
   * `findPaymentByExternalReference` — todavía no hay forma de pedir el
   * pago por su id porque ese id es justo lo que este camino busca
   * averiguar. Si ya se guardó (el webhook sí llegó, o un sync anterior ya
   * lo resolvió), usa `getPayment` con ese id, mismo camino que el webhook.
   */
  async confirmFromProvider(orderId: string): Promise<PaymentStatus> {
    const [row]: Array<{ mp_payment_id: string | null; status: PaymentStatus }> =
      await this.dataSource.query(
        `select mp_payment_id, status from payments where order_id = $1`,
        [orderId],
      );
    if (!row) {
      // No debería pasar: todo pedido de Mercado Pago nace con su fila de
      // `payments` en la misma transacción (`OrdersService.createOrder`,
      // Task 8). Si pasa, no hay nada para reconciliar.
      return PaymentStatus.PENDING;
    }

    const providerPayment = row.mp_payment_id
      ? await this.mercadoPago.getPayment(row.mp_payment_id)
      : await this.mercadoPago.findPaymentByExternalReference(orderId);

    const result = await this.reconcile(orderId, providerPayment, null);
    if (!result) {
      return row.status;
    }
    if (result.becameApproved) {
      await this.orders.transition(orderId, OrderStatus.PENDING_ACCEPTANCE, null);
    }
    return result.paymentStatus;
  }

  /**
   * Núcleo de la idempotencia (Review Focus 2 del brief). Corre en una
   * transacción con `select ... for update` sobre la fila de `payments` del
   * pedido: eso serializa dos entregas del mismo pago (o una entrega y un
   * sync corriendo al mismo tiempo) una detrás de la otra, nunca en
   * paralelo.
   *
   * Si `rawPayload` viene (sólo en el camino del webhook), inserta una fila
   * NUEVA en `payment_events` por CADA llamada — nunca dedup por `data.id`
   * (ver el comentario de la entidad `PaymentEvent`: Mercado Pago puede
   * reentregar la misma notificación, y el diseño de idempotencia de este
   * módulo es "cada entrega se registra, se vuelve a chequear contra la
   * API, y recién ahí se decide si cambia algo" — nunca "si ya vi este
   * `data.id`, lo ignoro").
   *
   * La comparación que de verdad vuelve esto idempotente es
   * `newStatus === row.status` (bajo el lock): si el pago YA está en el
   * estado que dice la API, no se toca `payments` ni se llama a
   * `transition` — sólo se marca el evento como procesado. Eso es lo que
   * hace que la segunda entrega de un webhook ya aplicado deje sólo un
   * cambio de estado (el de la primera), no dos.
   */
  private async reconcile(
    orderId: string,
    providerPayment: MercadoPagoPayment | null,
    rawPayload: Record<string, unknown> | null,
  ): Promise<ReconcileResult | null> {
    return this.dataSource.transaction(async (manager) => {
      const [row]: PaymentRow[] = await manager.query(
        `select id, status from payments where order_id = $1 for update`,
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

      if (!providerPayment) {
        await markEventProcessed();
        return { paymentStatus: row.status, becameApproved: false };
      }

      const newStatus = this.mapProviderStatus(providerPayment.status);

      if (newStatus === row.status) {
        await markEventProcessed();
        return { paymentStatus: row.status, becameApproved: false };
      }

      await manager.query(`update payments set status = $1, mp_payment_id = $2 where id = $3`, [
        newStatus,
        providerPayment.id,
        row.id,
      ]);
      await markEventProcessed();

      return { paymentStatus: newStatus, becameApproved: newStatus === PaymentStatus.APPROVED };
    });
  }

  /** `approved`/`rejected`/`cancelled`/`refunded`/`pending` de MP -> `PaymentStatus` propio. */
  private mapProviderStatus(status: MercadoPagoPayment['status']): PaymentStatus {
    switch (status) {
      case 'approved':
        return PaymentStatus.APPROVED;
      case 'rejected':
      case 'cancelled':
        return PaymentStatus.REJECTED;
      case 'refunded':
        return PaymentStatus.REFUNDED;
      case 'pending':
      default:
        return PaymentStatus.PENDING;
    }
  }
}
