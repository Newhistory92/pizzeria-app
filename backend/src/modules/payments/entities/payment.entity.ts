import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Order, PaymentMethod, PAYMENT_METHOD_ENUM_NAME } from '../../orders/entities/order.entity';

/** Estado de un pago (o de un reembolso, que reutiliza el mismo tipo). */
export enum PaymentStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  REFUNDED = 'refunded',
}

/** Nombre del tipo enum de Postgres, compartido con `Refund.status`. */
export const PAYMENT_STATUS_ENUM_NAME = 'payment_status';

/**
 * Intento/registro de pago de un pedido. `provider` reutiliza el mismo tipo
 * Postgres que `orders.payment_method` (`PaymentMethod`): el método elegido
 * por el cliente y el proveedor que terminó procesando el pago son el mismo
 * dato. `mpPaymentId` y `cashChangeForCents` son mutuamente excluyentes
 * según `provider` (uno u otro queda `null`, nunca ambos a la vez).
 */
@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => Order)
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({
    type: 'enum',
    enum: PaymentMethod,
    enumName: PAYMENT_METHOD_ENUM_NAME,
  })
  provider: PaymentMethod;

  @Column({ name: 'mp_payment_id', type: 'varchar', nullable: true })
  mpPaymentId: string | null;

  /**
   * Lo que devolvió `MercadoPagoClient.createPreference` al crear el pedido
   * (final review, Important 3): el id de la preferencia de Checkout Pro y
   * su `init_point`. Se persisten para que un reintento idempotente de
   * `POST /orders` (o un `GET /orders/:id`) de un pedido todavía
   * `pending_payment` devuelva el MISMO `checkoutUrl` — antes sólo vivía en
   * la respuesta de la primera llamada, y si esa respuesta se perdía el
   * cliente quedaba con un pedido sin forma de pagarlo. `null` en efectivo.
   */
  @Column({ name: 'mp_preference_id', type: 'varchar', nullable: true })
  mpPreferenceId: string | null;

  @Column({ name: 'checkout_url', type: 'varchar', nullable: true })
  checkoutUrl: string | null;

  @Column({
    type: 'enum',
    enum: PaymentStatus,
    enumName: PAYMENT_STATUS_ENUM_NAME,
    default: PaymentStatus.PENDING,
  })
  status: PaymentStatus;

  @Column({ name: 'amount_cents', type: 'integer' })
  amountCents: number;

  @Column({ name: 'cash_change_for_cents', type: 'integer', nullable: true })
  cashChangeForCents: number | null;

  @Column({ name: 'idempotency_key', type: 'varchar' })
  idempotencyKey: string;
}
