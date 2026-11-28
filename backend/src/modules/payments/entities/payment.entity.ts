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
